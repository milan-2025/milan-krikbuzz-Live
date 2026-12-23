import { describe, expect, it } from "vitest";
import { AWAY, HOME, playScript } from "@/shared/__fixtures__/innings";
import { commentaryCollection } from "@/server/ai/commentary";
import { archiveOldCycles, BATCH_SIZE, runRetentionIfDue } from "@/server/jobs/retention";
import { ARCHIVE_KEPT_SECONDS } from "@/server/lib/indexes";
import { keys } from "@/server/lib/keys";
import { getDb } from "@/server/lib/mongo";
import { getRedis } from "@/server/lib/redis";
import { ballsCollection, getBallJsonsSince, type BallDoc } from "@/server/services/balls";
import { matchesCollection } from "@/server/services/matches";
import { predictionsCollection } from "@/server/services/predictions";
import {
  connectIntegrationServices,
  createMatch,
  currentMatch,
} from "../support/integration-helpers";

/** §11.3 "Data retention": the current and previous 2 cycles stay, older ones are archived. */

connectIntegrationServices();

/** A match with `perCycle` balls (a commentary line each, and one prediction per cycle) in cycles 1…cycles. */
async function playedMatch(cycles: number, perCycle = 6): Promise<string> {
  const matchId = await createMatch(HOME, AWAY);
  const [template] = playScript("1", { cycle: 1, batting: HOME, bowling: AWAY });
  const balls: BallDoc[] = [];
  for (let seq = 1; seq <= cycles * perCycle; seq++) {
    balls.push({
      ...template!,
      matchId,
      seq,
      cycle: Math.ceil(seq / perCycle),
      createdAt: new Date(),
      scoreboard: { runs: 0, wickets: 0, overs: "0.1" } as BallDoc["scoreboard"],
    });
  }
  await ballsCollection().insertMany(balls);
  await commentaryCollection().insertMany(
    balls.map((b) => ({
      matchId,
      ballSeq: b.seq,
      text: `line ${b.seq}`,
      source: "template" as const,
      createdAt: new Date(),
    })),
  );
  await predictionsCollection().insertMany(
    Array.from({ length: cycles }, (_, i) => ({
      matchId,
      cycle: i + 1,
      innings: 1 as const,
      over: 0,
      userId: "fan",
      bucket: "0-5" as const,
      status: "scored" as const,
      points: 10,
      createdAt: new Date(),
    })),
  );
  await matchesCollection().updateOne(
    { _id: matchId },
    { $set: { cycle: cycles, lastSeq: balls.length } },
  );
  return matchId;
}

const count = (name: string, matchId: string) =>
  getDb().collection(name).countDocuments({ matchId });
async function counts(matchId: string) {
  const names = ["balls", "ballsArchive", "commentary", "commentaryArchive"];
  return Promise.all(names.map((name) => count(name, matchId)));
}

describe("archiveOldCycles", () => {
  it("moves balls and commentary older than the previous 2 cycles, unchanged", async () => {
    const matchId = await playedMatch(5);
    const original = await ballsCollection().findOne({ matchId, seq: 12 });
    const other = await playedMatch(5);

    expect(await archiveOldCycles(matchId)).toEqual({
      balls: 12,
      commentary: 12,
      predictions: 2,
      complete: true,
    });
    expect(await counts(matchId)).toEqual([18, 12, 18, 12]);
    expect(await ballsCollection().distinct("cycle", { matchId })).toEqual([3, 4, 5]);
    const kept = await commentaryCollection().find({ matchId }).sort({ ballSeq: 1 }).toArray();
    expect(kept[0]!.ballSeq).toBe(13);

    expect(await predictionsCollection().distinct("cycle", { matchId })).toEqual([3, 4, 5]);
    expect(await count("predictionsArchive", matchId)).toBe(2);

    const archived = await getDb().collection("ballsArchive").findOne({ matchId, seq: 12 });
    expect(archived).toEqual({ ...original, archivedAt: expect.any(Date) });
    // Another match is not touched, and a second run has nothing to do.
    expect(await counts(other)).toEqual([30, 0, 30, 0]);
    expect(await archiveOldCycles(matchId)).toEqual({
      balls: 0,
      commentary: 0,
      predictions: 0,
      complete: true,
    });
  });

  it("does nothing while there are only 3 cycles", async () => {
    const matchId = await playedMatch(3);
    await archiveOldCycles(matchId);
    expect(await counts(matchId)).toEqual([18, 0, 18, 0]);
  });

  it("catch-up from the very start still works: it sends the balls that are kept", async () => {
    const matchId = await playedMatch(4);
    await archiveOldCycles(matchId);
    const balls = await getBallJsonsSince(await currentMatch(matchId), 0);
    expect(balls.map((json) => (JSON.parse(json) as { seq: number }).seq)).toEqual(
      Array.from({ length: 18 }, (_, i) => i + 7),
    );
  });

  it("carries on after a crash between copying and deleting, without duplicates", async () => {
    const matchId = await playedMatch(4);
    const copied = await ballsCollection()
      .find({ matchId, seq: { $lte: 4 } })
      .toArray();
    await getDb()
      .collection("ballsArchive")
      .insertMany(copied.map((b) => ({ ...b, archivedAt: new Date() })));
    await archiveOldCycles(matchId);
    expect(await counts(matchId)).toEqual([18, 6, 18, 6]);
  });

  it("moves a backlog bigger than one batch, and stops when told to", async () => {
    const matchId = await playedMatch(4, BATCH_SIZE + 20);
    const stopped = await archiveOldCycles(matchId, AbortSignal.abort());
    expect(stopped).toEqual({ balls: 0, commentary: 0, predictions: 0, complete: false });
    expect((await archiveOldCycles(matchId)).balls).toBe(BATCH_SIZE + 20);
  });

  it("archived rows are deleted after 30 days", async () => {
    for (const name of ["ballsArchive", "commentaryArchive", "predictionsArchive"]) {
      const indexes = await getDb().collection(name).indexes();
      expect(indexes.find((i) => i.name === "ttl_30_days")).toMatchObject({
        key: { archivedAt: 1 },
        expireAfterSeconds: ARCHIVE_KEPT_SECONDS,
      });
    }
    expect(ARCHIVE_KEPT_SECONDS).toBe(2_592_000);
  });
});

describe("runRetentionIfDue", () => {
  it("runs once a day, on one copy only", async () => {
    const matchId = await playedMatch(4);
    const runs = await Promise.all([1, 2, 3].map(() => runRetentionIfDue(matchId)));
    expect(runs.filter((r) => r !== null)).toEqual([
      { balls: 6, commentary: 6, predictions: 1, complete: true },
    ]);
    expect(await runRetentionIfDue(matchId)).toBeNull();
    const ttl = await getRedis().ttl(keys.retentionDone(matchId));
    expect(ttl).toBeGreaterThan(86_000);
    expect(ttl).toBeLessThanOrEqual(86_400);
  });

  it("an interrupted run stays due", async () => {
    const matchId = await playedMatch(4);
    await runRetentionIfDue(matchId, AbortSignal.abort());
    expect((await runRetentionIfDue(matchId))?.balls).toBe(6);
  });
});
