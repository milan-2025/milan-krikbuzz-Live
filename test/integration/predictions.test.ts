import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import type { Bucket, ServerMessage } from "@/shared/types";
import { keys } from "@/server/lib/keys";
import { createRedisConnection, getRedis } from "@/server/lib/redis";
import { FLUSH_GROUP, PredictionFlusher } from "@/server/services/prediction-flusher";
import {
  placePrediction,
  predictionsCollection,
  type PredictionRequest,
} from "@/server/services/predictions";
import { DESERT_HAWKS, MONSOON_KINGS } from "@/server/sim/rosters";
import { bowlNext, resetCycle } from "@/server/sim/writer";
import { connectIntegrationServices, createMatch } from "../support/integration-helpers";

connectIntegrationServices();

const STREAM = keys.predictionStream();

function request(over: Partial<PredictionRequest> = {}): PredictionRequest {
  return {
    matchId: `it-${randomUUID().slice(0, 8)}`,
    cycle: 1,
    innings: 1,
    over: 3,
    userId: `user-${randomUUID().slice(0, 8)}`,
    bucket: "6-10",
    name: "Test Fan",
    ...over,
  };
}

const markStarted = (r: PredictionRequest, over = r.over) =>
  getRedis().set(keys.overStarted(r.matchId, r.cycle, r.innings, over), "1");
const closeInnings = (r: PredictionRequest, innings: 1 | 2) =>
  getRedis().set(keys.inningsClosed(r.matchId, r.cycle, innings), "1");

describe("placePrediction (one Lua script: lock check + HSETNX)", () => {
  beforeEach(async () => {
    await getRedis().del(STREAM);
  });

  it("stores the bucket in the over's hash and queues it for MongoDB", async () => {
    const r = request();
    const now = new Date("2026-12-22T10:00:00.000Z");
    const result = await placePrediction(r, now);
    expect(result).toEqual({
      outcome: "ok",
      prediction: {
        matchId: r.matchId,
        cycle: r.cycle,
        innings: r.innings,
        over: r.over,
        userId: r.userId,
        bucket: r.bucket,
        status: "open",
        points: null,
        createdAt: now.toISOString(),
      },
    });
    const hash = keys.predictions(r.matchId, r.cycle, r.innings, r.over);
    expect(await getRedis().hget(hash, r.userId)).toBe("6-10");
    expect(await getRedis().ttl(hash)).toBeGreaterThan(0);
    const [[, fields]] = (await getRedis().xrange(STREAM, "-", "+")) as [[string, string[]]];
    expect(fields).toEqual([
      "matchId",
      r.matchId,
      "cycle",
      "1",
      "innings",
      "1",
      "over",
      "3",
      "userId",
      r.userId,
      "bucket",
      "6-10",
      "createdAt",
      String(now.getTime()),
    ]);
  });

  it("a second guess for the same over is a duplicate and changes nothing", async () => {
    const r = request();
    await placePrediction(r);
    expect(await placePrediction({ ...r, bucket: "11+" })).toEqual({ outcome: "duplicate" });
    const hash = keys.predictions(r.matchId, r.cycle, r.innings, r.over);
    expect(await getRedis().hget(hash, r.userId)).toBe("6-10");
    expect(await getRedis().xlen(STREAM)).toBe(1);
    // A different over, or another fan, is fine.
    expect((await placePrediction({ ...r, over: 4 })).outcome).toBe("ok");
    expect((await placePrediction({ ...r, userId: "someone-else" })).outcome).toBe("ok");
  });

  it("200 taps at once from one fan: exactly one is saved", async () => {
    const r = request();
    const buckets: Bucket[] = ["0-5", "6-10", "11+"];
    const results = await Promise.all(
      Array.from({ length: 200 }, (_, i) => placePrediction({ ...r, bucket: buckets[i % 3]! })),
    );
    expect(results.filter((x) => x.outcome === "ok")).toHaveLength(1);
    expect(results.filter((x) => x.outcome === "duplicate")).toHaveLength(199);
    expect(await getRedis().xlen(STREAM)).toBe(1);
  });

  it("an over that has started is locked, before and after the fan's first try", async () => {
    const r = request();
    await markStarted(r);
    expect(await placePrediction(r)).toEqual({ outcome: "locked" });
    expect(await getRedis().exists(keys.predictions(r.matchId, r.cycle, r.innings, r.over))).toBe(
      0,
    );
    expect(await getRedis().xlen(STREAM)).toBe(0);
  });

  it("an innings that is over locks every over in it, even ones never bowled", async () => {
    const r = request({ over: 18 });
    await closeInnings(r, 1);
    expect(await placePrediction(r)).toEqual({ outcome: "locked" });
  });

  it("innings 2 opens only once innings 1 is over", async () => {
    const r = request({ innings: 2, over: 0 });
    expect(await placePrediction(r)).toEqual({ outcome: "not_open" });
    await closeInnings(r, 1);
    expect((await placePrediction(r)).outcome).toBe("ok");
  });

  it("locks are per cycle: a new cycle's overs are open again", async () => {
    const r = request({ over: 0 });
    await markStarted(r);
    expect((await placePrediction(r)).outcome).toBe("locked");
    expect((await placePrediction({ ...r, cycle: 2 })).outcome).toBe("ok");
  });
});

describe("PredictionFlusher (Redis stream → MongoDB bulkWrite)", () => {
  beforeEach(async () => {
    await getRedis().del(STREAM);
  });

  const flusher = (consumer = "copy-a", reclaimIdleMs?: number) =>
    new PredictionFlusher({ redis: getRedis(), consumer, reclaimIdleMs });

  it("writes every accepted prediction once, then empties the stream", async () => {
    const matchId = `it-${randomUUID().slice(0, 8)}`;
    const placed = await Promise.all(
      Array.from({ length: 1_500 }, (_, i) =>
        placePrediction(request({ matchId, userId: `fan-${i}`, over: i % 4 })),
      ),
    );
    expect(placed.every((p) => p.outcome === "ok")).toBe(true);

    const copy = flusher();
    expect(await copy.flush()).toBe(1_500);
    expect(await predictionsCollection().countDocuments({ matchId })).toBe(1_500);
    expect(await getRedis().xlen(STREAM)).toBe(0);
    expect(await copy.flush()).toBe(0);

    const one = await predictionsCollection().findOne({ matchId, userId: "fan-5" });
    expect(one).toMatchObject({ cycle: 1, innings: 1, over: 1, status: "open", points: null });
  });

  it("takes over entries a crashed copy read but never wrote, without duplicates", async () => {
    const matchId = `it-${randomUUID().slice(0, 8)}`;
    await getRedis().xgroup("CREATE", STREAM, FLUSH_GROUP, "0", "MKSTREAM");
    await placePrediction(request({ matchId, userId: "fan-1" }));
    await placePrediction(request({ matchId, userId: "fan-2" }));

    // Copy A reads both, then dies before writing or acknowledging them.
    await getRedis().xreadgroup(
      "GROUP",
      FLUSH_GROUP,
      "copy-a",
      "COUNT",
      10,
      "STREAMS",
      STREAM,
      ">",
    );
    expect(await predictionsCollection().countDocuments({ matchId })).toBe(0);

    // Copy B reclaims idle entries (0 ms here; 30s in production) and writes them.
    expect(await flusher("copy-b", 0).flush()).toBe(2);
    const rows = await predictionsCollection().find({ matchId }).sort({ userId: 1 }).toArray();
    expect(rows.map((p) => p.userId)).toEqual(["fan-1", "fan-2"]);
    const pending = (await getRedis().xpending(STREAM, FLUSH_GROUP)) as [number, ...unknown[]];
    expect(pending[0]).toBe(0);
    expect(await getRedis().xlen(STREAM)).toBe(0);
  });

  it("writing the same entry twice is harmless and never undoes scoring", async () => {
    const r = request();
    await placePrediction(r);
    await predictionsCollection().insertOne({
      matchId: r.matchId,
      cycle: r.cycle,
      innings: r.innings,
      over: r.over,
      userId: r.userId,
      bucket: r.bucket,
      status: "scored",
      points: 10,
      createdAt: new Date(),
    });
    expect(await flusher().flush()).toBe(1);
    const rows = await predictionsCollection().find({ matchId: r.matchId }).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "scored", points: 10 });
  });

  it("stop() drains what is left (graceful shutdown)", async () => {
    const matchId = `it-${randomUUID().slice(0, 8)}`;
    const copy = new PredictionFlusher({
      redis: getRedis(),
      consumer: "copy-a",
      intervalMs: 60_000,
    });
    copy.start();
    await placePrediction(request({ matchId }));
    await copy.stop();
    expect(await predictionsCollection().countDocuments({ matchId })).toBe(1);
  });
});

describe("the simulator moves the prediction window", () => {
  it("locks each over before its first ball, opens the next, and closes the innings", async () => {
    // One over per innings, so a few balls cover every change.
    const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 1);
    const subscriber = createRedisConnection("test-sub");
    const messages: ServerMessage[] = [];
    subscriber.on("message", (_channel, raw: string) => messages.push(JSON.parse(raw)));
    await subscriber.subscribe(keys.matchChannel(matchId));

    try {
      const fan = request({ matchId, over: 0 });
      expect((await placePrediction(fan)).outcome).toBe("ok");
      expect((await placePrediction({ ...fan, innings: 2, userId: "early" })).outcome).toBe(
        "not_open",
      );

      const first = await bowlNext(matchId);
      expect((await placePrediction({ ...fan, userId: "late" })).outcome).toBe("locked");

      let last = first;
      while (last.message.innings === 1 && !last.scoreboard.inningsComplete) {
        last = await bowlNext(matchId);
      }
      expect(await getRedis().exists(keys.inningsClosed(matchId, 1, 1))).toBe(1);
      expect((await placePrediction({ ...fan, innings: 2, userId: "now" })).outcome).toBe("ok");

      await new Promise((resolve) => setTimeout(resolve, 100));
      const window = messages.filter((m) => m.type === "predictions" && m.state !== "scored");
      // "scored" comes from background scoring (phase 17); see scoring.test.ts.
      expect(window).toEqual([
        { type: "predictions", innings: 1, over: 0, state: "locked" },
        { type: "predictions", innings: 2, over: 0, state: "open" },
      ]);
      // The lock message comes after the ball that caused it.
      const lockAt = messages.findIndex((m) => m.type === "predictions");
      expect(messages.findIndex((m) => m.type === "ball")).toBeLessThan(lockAt);
    } finally {
      subscriber.disconnect();
    }
  });
});

describe("a new cycle closes the old one", () => {
  it("a guess routed with the old cycle (stale cache) is locked, the new cycle is open", async () => {
    const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS);
    await bowlNext(matchId); // cycle 1, over 0 under way; overs 1–19 never bowled
    const fresh = await resetCycle(matchId);
    expect(fresh.cycle).toBe(2);

    const old = request({ matchId, cycle: 1, over: 5 });
    expect(await placePrediction(old)).toEqual({ outcome: "locked" });
    expect(await placePrediction({ ...old, innings: 2, over: 0 })).toEqual({ outcome: "locked" });
    expect((await placePrediction({ ...old, cycle: 2 })).outcome).toBe("ok");
  });
});
