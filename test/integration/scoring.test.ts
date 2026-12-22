import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { Bucket, Innings, ServerMessage } from "@/shared/types";
import { keys } from "@/server/lib/keys";
import { createRedisConnection, getRedis } from "@/server/lib/redis";
import { leaderboardRow, leaderboardTop, scoresCollection } from "@/server/services/leaderboard";
import { PredictionFlusher } from "@/server/services/prediction-flusher";
import { placePrediction, predictionsCollection } from "@/server/services/predictions";
import {
  finalizeOver,
  RETRY_PENDING_AFTER_MS,
  retryPendingScoring,
  scoreOver,
  voidOvers,
  type OverRef,
} from "@/server/services/scoring";
import { DESERT_HAWKS, MONSOON_KINGS } from "@/server/sim/rosters";
import { bowlNext } from "@/server/sim/writer";
import { connectIntegrationServices, createMatch } from "../support/integration-helpers";

connectIntegrationServices();

const newMatchId = () => `it-${randomUUID().slice(0, 8)}`;
const over = (matchId: string, n: number, innings: Innings = 1): OverRef => ({
  matchId,
  cycle: 1,
  innings,
  over: n,
});
const guess = (ref: OverRef, userId: string, bucket: Bucket, name = userId) =>
  placePrediction({ ...ref, userId, bucket, name });
const flusher = () => new PredictionFlusher({ redis: getRedis(), consumer: "scoring-test" });
const pointsOf = async (matchId: string) =>
  Object.fromEntries((await leaderboardTop(matchId, 50)).map((r) => [r.userId, r.points]));

async function until<T>(read: () => Promise<T>, ok: (value: T) => boolean, ms = 5_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out; last value ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

beforeEach(async () => {
  await getRedis().del(keys.predictionStream());
});

describe("scoreOver: 10 correct, 3 one range away, 0 otherwise (§8 M4)", () => {
  it("gives points, fills the leaderboard and copies totals to `scores`", async () => {
    const matchId = newMatchId();
    const ref = over(matchId, 0);
    await guess(ref, "right", "0-5", "Asha");
    await guess(ref, "near", "6-10", "Ben");
    await guess(ref, "far", "11+", "Chen");
    await flusher().flush();

    expect(await finalizeOver(ref, 4)).toBe(true);
    expect(await scoreOver(ref)).toEqual({ fans: 3 });

    expect(await leaderboardTop(matchId, 50)).toEqual([
      { rank: 1, userId: "right", name: "Asha", points: 10 },
      { rank: 2, userId: "near", name: "Ben", points: 3 },
      { rank: 3, userId: "far", name: "Chen", points: 0 },
    ]);
    const rows = await scoresCollection().find({ matchId }).sort({ points: -1 }).toArray();
    expect(
      rows.map(({ userId, name, points, correct, close }) => ({
        userId,
        name,
        points,
        correct,
        close,
      })),
    ).toEqual([
      { userId: "right", name: "Asha", points: 10, correct: 1, close: 0 },
      { userId: "near", name: "Ben", points: 3, correct: 0, close: 1 },
      { userId: "far", name: "Chen", points: 0, correct: 0, close: 0 },
    ]);
    const predictions = await predictionsCollection().find({ matchId }).toArray();
    expect(Object.fromEntries(predictions.map((p) => [p.userId, [p.status, p.points]]))).toEqual({
      right: ["scored", 10],
      near: ["scored", 3],
      far: ["scored", 0],
    });
    expect(await getRedis().zscore(keys.scoringPending(matchId), "1:1:0")).toBeNull();
  });

  it("is exactly once: a second finalize changes nothing, re-runs give no extra points", async () => {
    const matchId = newMatchId();
    const ref = over(matchId, 0);
    await guess(ref, "fan", "6-10");
    expect(await finalizeOver(ref, 8)).toBe(true);
    expect(await finalizeOver(ref, 20)).toBe(false); // the result never changes
    await Promise.all([scoreOver(ref), scoreOver(ref), scoreOver(ref)]);
    await scoreOver(ref);
    expect(await pointsOf(matchId)).toEqual({ fan: 10 });
    expect((await scoresCollection().findOne({ matchId, userId: "fan" }))?.correct).toBe(1);
  });

  it("2,500 fans in one over: chunked, and every fan scored once", async () => {
    const matchId = newMatchId();
    const ref = over(matchId, 0);
    const buckets: Bucket[] = ["0-5", "6-10", "11+"];
    await Promise.all(
      Array.from({ length: 2_500 }, (_, i) => guess(ref, `fan-${i}`, buckets[i % 3]!)),
    );
    await finalizeOver(ref, 12);
    expect((await scoreOver(ref)).fans).toBeGreaterThanOrEqual(2_500); // HSCAN may repeat some
    expect(await getRedis().zcard(keys.leaderboard(matchId))).toBe(2_500);
    expect(await scoresCollection().countDocuments({ matchId })).toBe(2_500);
    expect(await scoresCollection().countDocuments({ matchId, points: 10 })).toBe(833);
  });
});

describe("leaderboard order and rows", () => {
  it("ties: the fan who reached the score in an earlier over ranks first", async () => {
    const matchId = newMatchId();
    // "zed" gets 10 in over 0; "amy" gets 10 only in over 1. "amy" would win on name order.
    await guess(over(matchId, 0), "zed", "0-5");
    await guess(over(matchId, 0), "amy", "11+");
    await guess(over(matchId, 1), "amy", "0-5");
    await guess(over(matchId, 1), "zed", "11+");
    await finalizeOver(over(matchId, 0), 3);
    await scoreOver(over(matchId, 0));
    await finalizeOver(over(matchId, 1), 2);
    await scoreOver(over(matchId, 1));

    const top = await leaderboardTop(matchId, 50);
    expect(top.map((r) => [r.userId, r.points])).toEqual([
      ["zed", 10],
      ["amy", 10],
    ]);
    expect(await leaderboardRow(matchId, "amy")).toMatchObject({ rank: 2, points: 10 });
    expect(await leaderboardRow(matchId, "nobody")).toBeNull();
  });

  it("is cumulative across cycles of the same match", async () => {
    const matchId = newMatchId();
    const cycle1 = over(matchId, 0);
    const cycle2 = { ...cycle1, cycle: 2 };
    await guess(cycle1, "fan", "0-5");
    await guess(cycle2, "fan", "6-10");
    await finalizeOver(cycle1, 1);
    await scoreOver(cycle1);
    await finalizeOver(cycle2, 7);
    await scoreOver(cycle2);
    expect(await pointsOf(matchId)).toEqual({ fan: 20 });
  });
});

describe("rows that reach MongoDB after scoring, and overs never bowled", () => {
  it("a prediction flushed after its over was scored is still marked scored", async () => {
    const matchId = newMatchId();
    const ref = over(matchId, 0);
    await guess(ref, "slow", "6-10");
    await finalizeOver(ref, 6);
    await scoreOver(ref); // MongoDB has no row yet
    await flusher().flush(); // the row lands late
    expect(await predictionsCollection().findOne({ matchId, userId: "slow" })).toMatchObject({
      status: "scored",
      points: 10,
    });
  });

  it("void overs close their predictions without points and can't be scored later", async () => {
    const matchId = newMatchId();
    const ref = over(matchId, 7);
    await guess(ref, "hopeful", "11+");
    await voidOvers(matchId, 1, 1, [7, 8]);
    expect(await finalizeOver(ref, 14)).toBe(false);
    await scoreOver(ref);
    await flusher().flush();
    expect(await predictionsCollection().findOne({ matchId, userId: "hopeful" })).toMatchObject({
      status: "locked",
      points: null,
    });
    expect(await getRedis().zcard(keys.leaderboard(matchId))).toBe(0);
  });

  it("the leader retries an over left pending (e.g. the copy died mid-scoring)", async () => {
    const matchId = newMatchId();
    const ref = over(matchId, 0);
    await guess(ref, "fan", "0-5");
    await finalizeOver(ref, 0); // ... and then the copy died before scoreOver
    await retryPendingScoring(matchId); // too soon: not touched
    expect(await pointsOf(matchId)).toEqual({});
    await retryPendingScoring(matchId, Date.now() + RETRY_PENDING_AFTER_MS + 1);
    expect(await pointsOf(matchId)).toEqual({ fan: 10 });
    expect(await getRedis().zcard(keys.scoringPending(matchId))).toBe(0);
  });
});

describe("the simulator scores overs as they finish", () => {
  it("scores each over after its 6th legal ball and sends 'scored' and the leaderboard", async () => {
    const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 2);
    const subscriber = createRedisConnection("scoring-sub");
    const messages: ServerMessage[] = [];
    subscriber.on("message", (_channel, raw: string) => messages.push(JSON.parse(raw)));
    await subscriber.subscribe(keys.matchChannel(matchId));
    try {
      for (const bucket of ["0-5", "6-10", "11+"] as const) {
        await guess(over(matchId, 0), `fan-${bucket}`, bucket);
      }
      let ball = await bowlNext(matchId);
      while (ball.message.over === 0) ball = await bowlNext(matchId);

      const scored = await until(
        async () => messages.find((m) => m.type === "predictions" && m.state === "scored"),
        Boolean,
      );
      const runs = (scored as Extract<ServerMessage, { type: "predictions" }>).result!.runs;
      const top = await until(
        () => leaderboardTop(matchId, 50),
        (rows) => rows.length === 3,
      );
      expect(top[0]!.points).toBe(10);
      expect(top.map((r) => r.points).sort((a, b) => b - a)).toEqual(
        runs <= 5 ? [10, 3, 0] : runs <= 10 ? [10, 3, 3] : [10, 3, 0],
      );
      await until(async () => messages.find((m) => m.type === "leaderboard"), Boolean, 3_000);
    } finally {
      subscriber.disconnect();
    }
  });

  it("all out early: the over in progress is scored with runs so far, later overs are void", async () => {
    const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 3);
    await guess(over(matchId, 1), "mid", "0-5");
    await guess(over(matchId, 2), "never", "0-5");
    const out = {
      runsBat: 0,
      extras: { type: null, runs: 0 },
      wicket: { kind: "bowled" as const },
    };
    let ball = await bowlNext(matchId, out);
    while (ball.message.innings === 1 && !ball.scoreboard.inningsComplete) {
      ball = await bowlNext(matchId, out);
    }
    expect(ball.message.over).toBe(1); // 10 wickets: 6 in over 0, 4 in over 1

    await until(
      () => pointsOf(matchId),
      (points) => points.mid === 10,
    );
    expect(await getRedis().get(keys.overResult(matchId, 1, 1, 1))).toMatch(/^s:0:/);
    expect(await getRedis().get(keys.overResult(matchId, 1, 1, 2))).toBe("void");
    await flusher().flush();
    expect(await predictionsCollection().findOne({ matchId, userId: "never" })).toMatchObject({
      status: "locked",
    });
  });
});
