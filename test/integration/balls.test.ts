import { describe, expect, it } from "vitest";
import { AWAY, HOME, playScript } from "@/shared/__fixtures__/innings";
import type { BallMessage, Delivery, NewDelivery } from "@/shared/types";
import { keys } from "@/server/lib/keys";
import { getRedis } from "@/server/lib/redis";
import {
  ballPagesSince,
  ballsCollection,
  rebuildCache,
  type BallSource,
  getBallJsonsSince,
  getScoreboard,
  recordBall,
} from "@/server/services/balls";
import { matchesCollection } from "@/server/services/matches";
import {
  createMatch as createSharedMatch,
  currentMatch,
  connectIntegrationServices,
} from "../support/integration-helpers";

connectIntegrationServices();

const createMatch = () => createSharedMatch(HOME, AWAY);
const current = currentMatch;

function deliveries(script: string, cycle = 1): NewDelivery[] {
  // Same rule as the match: team A bats first in odd cycles, team B in even ones.
  const teams =
    cycle % 2 === 1 ? { batting: HOME, bowling: AWAY } : { batting: AWAY, bowling: HOME };
  return playScript(script, { cycle, ...teams }).map((d: Delivery) => {
    const { matchId, seq, createdAt, ...rest } = d;
    void matchId;
    void seq;
    void createdAt;
    return rest;
  });
}

async function record(matchId: string, script: string, cycle = 1): Promise<BallMessage[]> {
  const out: BallMessage[] = [];
  for (const delivery of deliveries(script, cycle))
    out.push((await recordBall(matchId, delivery)).message);
  return out;
}

const seqs = (jsons: string[]) => jsons.map((json) => (JSON.parse(json) as BallMessage).seq);

describe("recordBall", () => {
  it("assigns seq 1, 2, 3 … and returns the §6 ball JSON with a score snapshot", async () => {
    const matchId = await createMatch();
    const balls = await record(matchId, "1 4 W");
    expect(balls.map((b) => b.seq)).toEqual([1, 2, 3]);
    expect(balls[1]).toEqual({
      type: "ball",
      seq: 2,
      matchId,
      innings: 1,
      over: 0,
      ballInOver: 2,
      legal: true,
      batter: { id: "mnk2", name: "M. MNKPlayer2" },
      bowler: { id: "dhk7", name: "D. DHKPlayer7" },
      runsBat: 4,
      extras: { type: null, runs: 0 },
      totalRuns: 4,
      wicket: null,
      isFour: true,
      isSix: false,
      scoreboard: { runs: 5, wickets: 0, overs: "0.2", runRate: 15 },
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
    expect(balls[2]?.scoreboard).toEqual({ runs: 5, wickets: 1, overs: "0.3", runRate: 10 });
    expect((await current(matchId)).lastSeq).toBe(3);
  });

  it("never leaves a gap or a duplicate, even with 20 writes at once", async () => {
    const matchId = await createMatch();
    const many = deliveries(Array(20).fill("1").join(" "));
    await Promise.all(many.map((delivery) => recordBall(matchId, delivery)));
    const stored = await ballsCollection().find({ matchId }).sort({ seq: 1 }).toArray();
    expect(stored.map((b) => b.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("refuses an unknown match and writes nothing", async () => {
    const [delivery] = deliveries("1");
    await expect(recordBall("no-such-match", delivery as NewDelivery)).rejects.toMatchObject({
      code: "not_found",
    });
    expect(await ballsCollection().countDocuments({ matchId: "no-such-match" })).toBe(0);
  });

  it("refuses an inconsistent delivery", async () => {
    const matchId = await createMatch();
    const [delivery] = deliveries("4");
    await expect(
      recordBall(matchId, { ...(delivery as NewDelivery), totalRuns: 6 }),
    ).rejects.toThrow(/Inconsistent delivery/);
    expect((await current(matchId)).lastSeq).toBe(0);
  });

  it("publishes each ball on match:<id>", async () => {
    const matchId = await createMatch();
    const subscriber = getRedis().duplicate();
    const received: string[] = [];
    subscriber.on("message", (_channel, message) => received.push(message));
    await subscriber.subscribe(keys.matchChannel(matchId));
    const [ball] = await record(matchId, "6");
    await expect.poll(() => received.length).toBe(1);
    expect(JSON.parse(received[0] as string)).toEqual(ball);
    await subscriber.quit();
  });
});

describe("getBallJsonsSince (cache size 5 in these tests)", () => {
  it("returns every ball after since, ascending, from cache or MongoDB alike", async () => {
    const matchId = await createMatch();
    await record(matchId, "1 2 3 0 1 2 4 6");
    const match = await current(matchId);
    expect(seqs(await getBallJsonsSince(match, 0))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]); // MongoDB
    expect(seqs(await getBallJsonsSince(match, 5))).toEqual([6, 7, 8]); // cache
    expect(seqs(await getBallJsonsSince(match, 3))).toEqual([4, 5, 6, 7, 8]); // cache edge
    expect(await getBallJsonsSince(match, 8)).toEqual([]);
    expect(await getBallJsonsSince(match, 99)).toEqual([]);
  });

  it("the cache holds the last N balls with consecutive seqs", async () => {
    const matchId = await createMatch();
    await record(matchId, "1 1 1 1 1 1 1");
    expect(seqs(await getRedis().lrange(keys.recentBalls(matchId), 0, -1))).toEqual([
      3, 4, 5, 6, 7,
    ]);
  });

  it("falls back to MongoDB when the cache has a gap, and heals on the next ball", async () => {
    const matchId = await createMatch();
    await record(matchId, "1 1 1 1");
    const key = keys.recentBalls(matchId);
    const third = await getRedis().lindex(key, 2);
    await getRedis().lrem(key, 1, third as string);

    expect(seqs(await getBallJsonsSince(await current(matchId), 1))).toEqual([2, 3, 4]);

    await record(matchId, "1");
    expect(seqs(await getRedis().lrange(key, 0, -1))).toEqual([1, 2, 3, 4, 5]);
  });

  it("works when the cache is gone entirely", async () => {
    const matchId = await createMatch();
    await record(matchId, "1 2");
    await getRedis().del(keys.recentBalls(matchId));
    expect(seqs(await getBallJsonsSince(await current(matchId), 0))).toEqual([1, 2]);
  });
});

describe("ballPagesSince (catch-up backfill)", () => {
  async function pages(matchId: string, since: number) {
    let source: BallSource | undefined;
    const out: number[][] = [];
    for await (const page of ballPagesSince(await current(matchId), since, (s) => (source = s))) {
      out.push(seqs(page));
    }
    return { source, sizes: out.map((page) => page.length), seqs: out.flat() };
  }

  it("pages MongoDB 500 balls at a time when the cache cannot answer", async () => {
    const matchId = await createMatch();
    await record(matchId, "1");
    // 1,199 more stored balls, cloned straight into MongoDB (recordBall would take minutes).
    const { _id, ...first } = (await ballsCollection().findOne({ matchId }))!;
    void _id;
    await ballsCollection().insertMany(
      Array.from({ length: 1199 }, (_, i) => ({ ...first, seq: i + 2 })),
    );
    await matchesCollection().updateOne({ _id: matchId }, { $set: { lastSeq: 1200 } });

    const all = await pages(matchId, 0);
    expect(all.source).toBe("mongo");
    expect(all.sizes).toEqual([500, 500, 200]);
    expect(all.seqs).toEqual(Array.from({ length: 1200 }, (_, i) => i + 1));

    expect(await pages(matchId, 700)).toMatchObject({ source: "mongo", sizes: [500] });
    expect(await pages(matchId, 1200)).toEqual({ source: "cache", sizes: [], seqs: [] });

    await rebuildCache(await current(matchId)); // the last 5 balls
    expect(await pages(matchId, 1197)).toEqual({
      source: "cache",
      sizes: [3],
      seqs: [1198, 1199, 1200],
    });
  });
});

describe("getScoreboard", () => {
  it("matches a fresh computation, and recomputes when the cache is gone", async () => {
    const matchId = await createMatch();
    await record(matchId, "1 4 wd 6");
    const cached = await getScoreboard(await current(matchId));
    expect(cached).toMatchObject({ runs: 12, overs: "0.3", lastSeq: 4 });
    await getRedis().del(keys.scoreboard(matchId));
    expect(await getScoreboard(await current(matchId))).toEqual(cached);
  });

  it("a new cycle starts from an empty scoreboard, never the old cycle's", async () => {
    const matchId = await createMatch();
    await record(matchId, "6 6");
    await matchesCollection().updateOne({ _id: matchId }, { $set: { cycle: 2 } });
    const sb = await getScoreboard(await current(matchId));
    expect(sb).toMatchObject({ cycle: 2, runs: 0, overs: "0.0", battingTeam: "DHK" });

    await record(matchId, "4", 2);
    const after = await getScoreboard(await current(matchId));
    expect(after).toMatchObject({ cycle: 2, runs: 4, lastSeq: 3 });
  });
});
