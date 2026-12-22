import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ServerMessage } from "@/shared/types";
import { keys } from "@/server/lib/keys";
import { getRedis } from "@/server/lib/redis";
import { ballsCollection } from "@/server/services/balls";
import { setIntervalMs, setPaused } from "@/server/sim/controls";
import { LeaderElection } from "@/server/sim/leader";
import { DESERT_HAWKS, MONSOON_KINGS } from "@/server/sim/rosters";
import { SimRunner } from "@/server/sim/runner";
import { bowlNext, resetCycle } from "@/server/sim/writer";
import {
  createMatch,
  currentMatch,
  connectIntegrationServices,
} from "../support/integration-helpers";

connectIntegrationServices();

const oneOverMatch = () => createMatch(MONSOON_KINGS, DESERT_HAWKS, 1);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function election(key: string, name: string, log: string[]) {
  return new LeaderElection({
    redis: getRedis(),
    key,
    instanceId: name,
    ttlMs: 600,
    renewMs: 100,
    onElected: () => log.push(`${name} elected`),
    onDemoted: () => log.push(`${name} demoted`),
  });
}

async function storedSeqs(matchId: string): Promise<number[]> {
  return (await ballsCollection().find({ matchId }).sort({ seq: 1 }).toArray()).map((b) => b.seq);
}

describe("LeaderElection", () => {
  it("elects exactly one leader, and another takes over after the leader dies", async () => {
    const key = `test:leader:${randomUUID()}`;
    const log: string[] = [];
    const a = election(key, "a", log);
    const b = election(key, "b", log);
    a.start();
    await expect.poll(() => a.isLeader).toBe(true);
    b.start();
    await sleep(300);
    expect([a.isLeader, b.isLeader]).toEqual([true, false]);

    // Crash: a stops renewing without releasing. b must take over once the lock expires.
    const crashedAt = Date.now();
    await a.stop({ release: false });
    await expect.poll(() => b.isLeader, { timeout: 3_000, interval: 20 }).toBe(true);
    expect(Date.now() - crashedAt).toBeLessThan(600 + 100 + 300);
    await b.stop();
  });

  it("hands over straight away on a graceful stop", async () => {
    const key = `test:leader:${randomUUID()}`;
    const log: string[] = [];
    const a = election(key, "a", log);
    const b = election(key, "b", log);
    a.start();
    await expect.poll(() => a.isLeader).toBe(true);
    b.start();
    await a.stop();
    expect(await getRedis().get(key)).toBeNull();
    await expect.poll(() => b.isLeader, { timeout: 1_000, interval: 20 }).toBe(true);
    await b.stop();
    expect(log).toEqual(["a elected", "a demoted", "b elected", "b demoted"]);
  });
});

describe("bowlNext", () => {
  it("marks the over as started before writing its first ball", async () => {
    const matchId = await oneOverMatch();
    const key = keys.overStarted(matchId, 1, 1, 0);
    expect(await getRedis().exists(key)).toBe(0);
    const { message } = await bowlNext(matchId);
    expect(message.over).toBe(0);
    expect(await getRedis().exists(key)).toBe(1);
  });

  it("uses a forced outcome", async () => {
    const matchId = await oneOverMatch();
    const { message } = await bowlNext(matchId, {
      runsBat: 6,
      extras: { type: null, runs: 0 },
      wicket: null,
    });
    expect(message).toMatchObject({ runsBat: 6, isSix: true, scoreboard: { runs: 6 } });
  });

  it("plays through both innings and straight into the next cycle, seq never resetting", async () => {
    const matchId = await oneOverMatch();
    const statuses: string[] = [];
    const subscriber = getRedis().duplicate();
    subscriber.on("message", (_channel, raw) => {
      const message = JSON.parse(raw) as ServerMessage;
      if (message.type === "status")
        statuses.push(`${message.status}:${message.cycle}:${message.innings}`);
    });
    await subscriber.subscribe(keys.matchChannel(matchId));

    let cycle = 1;
    let guard = 0;
    while (cycle === 1 && guard++ < 60) {
      await bowlNext(matchId);
      cycle = (await currentMatch(matchId)).cycle;
    }
    // The first ball after the match ended opened cycle 2.
    const match = await currentMatch(matchId);
    expect(match).toMatchObject({ cycle: 2, status: "live", currentInnings: 1 });
    const seqs = await storedSeqs(matchId);
    expect(seqs).toEqual(Array.from({ length: seqs.length }, (_, i) => i + 1));
    const lastBall = await ballsCollection().findOne({ matchId }, { sort: { seq: -1 } });
    expect(lastBall).toMatchObject({ cycle: 2, innings: 1, over: 0 });
    expect(lastBall?.battingTeam).toBe("DHK"); // the other team bats first in cycle 2

    // Innings 2 goes "live" after its first ball, unless that ball already won the match
    // (a one-over innings 1 can be very short): then it goes straight to "completed".
    const secondInnings = await ballsCollection().countDocuments({ matchId, cycle: 1, innings: 2 });
    await expect
      .poll(() => statuses)
      .toEqual([
        "innings_break:1:2",
        ...(secondInnings > 1 ? ["live:1:2"] : []),
        "completed:1:2",
        "live:2:1",
      ]);
    await subscriber.quit();
  });

  it("two writers at once never decide the same ball", async () => {
    const matchId = await oneOverMatch();
    await Promise.all(Array.from({ length: 6 }, () => bowlNext(matchId)));
    const balls = await ballsCollection().find({ matchId }).sort({ seq: 1 }).toArray();
    const legal = balls.filter((ball) => ball.legal);
    // Legal balls in the first over are numbered 1, 2, 3… with no repeats.
    expect(legal.filter((b) => b.innings === 1).map((b) => b.ballInOver)).toEqual(
      Array.from({ length: legal.filter((b) => b.innings === 1).length }, (_, i) => i + 1),
    );
  });

  it("reset starts a new cycle and the next ball belongs to it", async () => {
    const matchId = await oneOverMatch();
    await bowlNext(matchId);
    await resetCycle(matchId);
    expect((await currentMatch(matchId)).cycle).toBe(2);
    const { message } = await bowlNext(matchId);
    expect(message).toMatchObject({
      seq: 2,
      innings: 1,
      over: 0,
      scoreboard: { overs: expect.stringMatching(/^0\.[01]$/) },
    });
  });
});

describe("SimRunner", () => {
  it("bowls on its own, honours pause, and two runners still make one writer", async () => {
    const matchId = await oneOverMatch();
    await setIntervalMs(matchId, 250);
    const runners = ["copy-a", "copy-b"].map(
      (instanceId) =>
        new SimRunner({ redis: getRedis(), matchId, instanceId, ttlMs: 600, renewMs: 100 }),
    );
    runners.forEach((runner) => runner.start());

    await expect
      .poll(async () => (await storedSeqs(matchId)).length, { timeout: 5_000 })
      .toBeGreaterThanOrEqual(4);
    expect(runners.filter((runner) => runner.isLeader)).toHaveLength(1);

    await setPaused(matchId, true);
    await sleep(400); // let a ball already in flight finish
    const pausedAt = (await storedSeqs(matchId)).length;
    await sleep(800);
    expect((await storedSeqs(matchId)).length).toBe(pausedAt);

    // Kill the leader without releasing: the other copy takes over and play resumes.
    await setPaused(matchId, false);
    const leader = runners.find((runner) => runner.isLeader) as SimRunner;
    const follower = runners.find((runner) => runner !== leader) as SimRunner;
    await leader.stop({ release: false });
    await expect.poll(() => follower.isLeader, { timeout: 3_000 }).toBe(true);
    const before = (await storedSeqs(matchId)).length;
    await expect
      .poll(async () => (await storedSeqs(matchId)).length, { timeout: 3_000 })
      .toBeGreaterThan(before);
    await follower.stop();

    const seqs = await storedSeqs(matchId);
    expect(seqs).toEqual(Array.from({ length: seqs.length }, (_, i) => i + 1));
  });
});
