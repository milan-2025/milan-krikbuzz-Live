import type { Collection, ObjectId } from "mongodb";
import { computeScoreboard, toSnapshot, type Scoreboard } from "@/shared/scoreboard";
import type { BallMessage, Delivery, NewDelivery, ScoreSnapshot } from "@/shared/types";
import { getConfig } from "@/server/lib/config";
import { AppError } from "@/server/lib/errors";
import { keys } from "@/server/lib/keys";
import { logger } from "@/server/lib/logger";
import { getDb, getMongoClient } from "@/server/lib/mongo";
import { getRedis } from "@/server/lib/redis";
import { appendToCache, cacheIsEmpty, readCacheSince, replaceCache } from "./ball-cache";
import { matchesCollection, playerNames, scoreboardContext, type MatchDoc } from "./matches";

/**
 * §5 `balls`, plus the score snapshot after this ball, stored with it so `GET /balls` and
 * catch-up never have to recompute it.
 */
export interface BallDoc extends Omit<Delivery, "createdAt"> {
  _id?: ObjectId;
  createdAt: Date;
  scoreboard: ScoreSnapshot;
}

export function ballsCollection(): Collection<BallDoc> {
  return getDb().collection<BallDoc>("balls");
}

export function toDelivery(doc: BallDoc): Delivery {
  const { _id, scoreboard, createdAt, ...rest } = doc;
  void _id;
  void scoreboard;
  return { ...rest, createdAt: createdAt.toISOString() };
}

/** Ball JSON for REST and WebSocket (§6). */
export function toBallMessage(doc: BallDoc, names: ReadonlyMap<string, string>): BallMessage {
  return {
    type: "ball",
    seq: doc.seq,
    matchId: doc.matchId,
    innings: doc.innings,
    over: doc.over,
    ballInOver: doc.ballInOver,
    legal: doc.legal,
    batter: { id: doc.batterId, name: names.get(doc.batterId) ?? doc.batterId },
    bowler: { id: doc.bowlerId, name: names.get(doc.bowlerId) ?? doc.bowlerId },
    runsBat: doc.runsBat,
    extras: doc.extras,
    totalRuns: doc.totalRuns,
    wicket: doc.wicket,
    isFour: doc.isFour,
    isSix: doc.isSix,
    scoreboard: doc.scoreboard,
    createdAt: doc.createdAt.toISOString(),
  };
}

function assertConsistent(input: NewDelivery): void {
  const problems: string[] = [];
  if (input.totalRuns !== input.runsBat + input.extras.runs) problems.push("totalRuns");
  const legal = input.extras.type !== "wide" && input.extras.type !== "noball";
  if (input.legal !== legal) problems.push("legal");
  if (input.ballInOver < 0 || input.ballInOver > 6) problems.push("ballInOver");
  if (problems.length > 0) throw new Error(`Inconsistent delivery: ${problems.join(", ")}`);
}

export interface RecordedBall {
  message: BallMessage;
  scoreboard: Scoreboard;
}

/**
 * The only way a ball is written (§5 "Seq assignment"). In one transaction: take the next seq,
 * compute the score after this ball, insert it. So a failure can never leave a gap in seq.
 * After commit it updates the Redis cache and scoreboard and publishes to `match:<id>`;
 * Redis trouble is logged but never undoes a stored ball.
 */
export async function recordBall(matchId: string, input: NewDelivery): Promise<RecordedBall> {
  assertConsistent(input);
  let match: MatchDoc | undefined;
  let doc: BallDoc | undefined;
  let scoreboard: Scoreboard | undefined;

  const session = getMongoClient().startSession();
  try {
    await session.withTransaction(async () => {
      const updated = await matchesCollection().findOneAndUpdate(
        { _id: matchId },
        { $inc: { lastSeq: 1 } },
        { returnDocument: "after", session },
      );
      if (!updated) throw new AppError("not_found", "This match does not exist.");

      const cycleBalls = await ballsCollection()
        .find({ matchId, cycle: input.cycle }, { session })
        .toArray();
      const createdAt = new Date();
      const delivery: Delivery = {
        ...input,
        matchId,
        seq: updated.lastSeq,
        createdAt: createdAt.toISOString(),
      };
      const computed = computeScoreboard(
        [...cycleBalls.map(toDelivery), delivery],
        scoreboardContext(updated, input.cycle),
      );
      const ball: BallDoc = {
        ...input,
        matchId,
        seq: updated.lastSeq,
        createdAt,
        scoreboard: toSnapshot(computed),
      };
      await ballsCollection().insertOne(ball, { session });

      match = updated;
      doc = ball;
      scoreboard = computed;
    });
  } finally {
    await session.endSession();
  }
  if (!match || !doc || !scoreboard) throw new Error("recordBall transaction produced no ball");

  const message = toBallMessage(doc, playerNames(match));
  await publishBall(match, message, scoreboard);
  return { message, scoreboard };
}

async function publishBall(
  match: MatchDoc,
  message: BallMessage,
  scoreboard: Scoreboard,
): Promise<void> {
  const json = JSON.stringify(message);
  const redis = getRedis();
  try {
    if (!(await appendToCache(match._id, message.seq, json))) await rebuildCache(match);
    await cacheScoreboard(match, scoreboard);
    await redis.publish(keys.matchChannel(match._id), json);
  } catch (error) {
    // Fans recover via catch-up (`since`), and the cache heals itself on the next ball.
    logger.error({ err: error, matchId: match._id, seq: message.seq }, "failed to publish ball");
  }
}

/** Reloads the recent-balls cache from MongoDB (on boot, or after a missed write). */
export async function rebuildCache(match: MatchDoc): Promise<void> {
  const names = playerNames(match);
  const docs = await ballsCollection()
    .find({ matchId: match._id })
    .sort({ seq: -1 })
    .limit(getConfig().RECENT_BALLS_CACHE_SIZE)
    .toArray();
  await replaceCache(
    match._id,
    docs.reverse().map((doc) => JSON.stringify(toBallMessage(doc, names))),
  );
}

export async function warmCache(match: MatchDoc): Promise<void> {
  if (await cacheIsEmpty(match._id)) await rebuildCache(match);
}

/** §7 catch-up: MongoDB is read in pages of 500 balls. */
export const BALL_PAGE_SIZE = 500;

export type BallSource = "cache" | "mongo";

/**
 * Every ball with seq > since, ascending, as ball-message JSON strings, one page (≤ 500) at a
 * time. From the Redis recent-balls cache when it covers `since` and reaches `match.lastSeq`,
 * otherwise from MongoDB with keyset paging (`seq > last seq of the previous page`).
 * `onSource` says which one answered (for logs and tests).
 */
export async function* ballPagesSince(
  match: MatchDoc,
  since: number,
  onSource?: (source: BallSource) => void,
): AsyncGenerator<string[]> {
  let cached: string[] | null = null;
  try {
    cached = await readCacheSince(match._id, since, match.lastSeq);
  } catch (error) {
    logger.warn(
      { err: error, matchId: match._id },
      "recent-balls cache unavailable, using MongoDB",
    );
  }
  if (cached) {
    onSource?.("cache");
    for (let start = 0; start < cached.length; start += BALL_PAGE_SIZE) {
      yield cached.slice(start, start + BALL_PAGE_SIZE);
    }
    return;
  }

  onSource?.("mongo");
  const names = playerNames(match);
  let after = since;
  for (;;) {
    const docs = await ballsCollection()
      .find({ matchId: match._id, seq: { $gt: after } })
      .sort({ seq: 1 })
      .limit(BALL_PAGE_SIZE)
      .toArray();
    if (docs.length === 0) return;
    yield docs.map((doc) => JSON.stringify(toBallMessage(doc, names)));
    if (docs.length < BALL_PAGE_SIZE) return;
    after = docs.at(-1)!.seq;
  }
}

/** Every ball with seq > since, ascending, as JSON strings (for `GET /balls?since=`). */
export async function getBallJsonsSince(match: MatchDoc, since: number): Promise<string[]> {
  const jsons: string[] = [];
  for await (const page of ballPagesSince(match, since)) jsons.push(...page);
  return jsons;
}

/** Cached with the match state it was computed for, so a stale copy is easy to spot. */
interface CachedScoreboard {
  lastSeq: number;
  cycle: number;
  scoreboard: Scoreboard;
}

async function cacheScoreboard(match: MatchDoc, scoreboard: Scoreboard): Promise<void> {
  const entry: CachedScoreboard = { lastSeq: match.lastSeq, cycle: match.cycle, scoreboard };
  await getRedis().set(keys.scoreboard(match._id), JSON.stringify(entry));
}

/** Computes the scoreboard for the match's current cycle from MongoDB and caches it. */
export async function refreshScoreboard(match: MatchDoc): Promise<Scoreboard> {
  const docs = await ballsCollection().find({ matchId: match._id, cycle: match.cycle }).toArray();
  const scoreboard = computeScoreboard(docs.map(toDelivery), scoreboardContext(match));
  try {
    await cacheScoreboard(match, scoreboard);
  } catch (error) {
    logger.warn({ err: error, matchId: match._id }, "could not cache scoreboard");
  }
  return scoreboard;
}

/**
 * The latest scoreboard: from Redis when it was computed for this cycle and at least this
 * lastSeq, otherwise computed from MongoDB (the computed one always wins, §5).
 */
export async function getScoreboard(match: MatchDoc): Promise<Scoreboard> {
  try {
    const cached = await getRedis().get(keys.scoreboard(match._id));
    if (cached) {
      const entry = JSON.parse(cached) as CachedScoreboard;
      if (entry.cycle === match.cycle && entry.lastSeq >= match.lastSeq) return entry.scoreboard;
    }
  } catch (error) {
    logger.warn({ err: error, matchId: match._id }, "scoreboard cache unavailable");
  }
  return refreshScoreboard(match);
}
