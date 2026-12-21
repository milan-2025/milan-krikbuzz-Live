import { getConfig } from "@/server/lib/config";
import { keys } from "@/server/lib/keys";
import { getRedis } from "@/server/lib/redis";

/**
 * The Redis recent-balls cache (architecture.md §11.4 point 4): a list of the latest balls as
 * ready-to-send JSON, oldest first. Catch-up and `GET /balls?since=` read it instead of MongoDB.
 *
 * The list always holds consecutive seqs. Writes check that the new ball follows the tail, and
 * reads check the run is unbroken, so a missed write can never make a fan miss a ball: the
 * caller just falls back to MongoDB.
 */

/** Pulls `"seq":<n>` out of a ball message JSON without parsing all of it. */
export function seqOf(json: string): number {
  const match = /"seq":(\d+)/.exec(json);
  return match ? Number(match[1]) : Number.NaN;
}

/**
 * Appends one ball (JSON) whose seq must follow the cached tail.
 * Returns false when it doesn't, or the cache has a hole (the caller should rebuild it).
 */
export async function appendToCache(matchId: string, seq: number, json: string): Promise<boolean> {
  const redis = getRedis();
  const key = keys.recentBalls(matchId);
  const [head, tail, length] = await Promise.all([
    redis.lindex(key, 0),
    redis.lindex(key, -1),
    redis.llen(key),
  ]);
  if (head !== null && tail !== null) {
    // Consecutive seqs means no hole anywhere: length = tail - head + 1.
    const contiguous = length === seqOf(tail) - seqOf(head) + 1;
    if (!contiguous || seqOf(tail) !== seq - 1) return false;
  }
  await redis.multi().rpush(key, json).ltrim(key, -getConfig().RECENT_BALLS_CACHE_SIZE, -1).exec();
  return true;
}

/** Replaces the cache with these balls (already in ascending seq order). */
export async function replaceCache(matchId: string, jsons: string[]): Promise<void> {
  const key = keys.recentBalls(matchId);
  const pipeline = getRedis().multi().del(key);
  if (jsons.length > 0) pipeline.rpush(key, ...jsons);
  await pipeline.exec();
}

export async function cacheIsEmpty(matchId: string): Promise<boolean> {
  return (await getRedis().llen(keys.recentBalls(matchId))) === 0;
}

/**
 * Cached balls with seq > since, as JSON strings, or null when the cache cannot answer
 * (since is older than the cache, the cache is empty, or it is not contiguous up to lastSeq).
 */
export async function readCacheSince(
  matchId: string,
  since: number,
  lastSeq: number,
): Promise<string[] | null> {
  if (since >= lastSeq) return [];
  const redis = getRedis();
  const key = keys.recentBalls(matchId);
  const head = await redis.lindex(key, 0);
  if (head === null) return null;
  const oldest = seqOf(head);
  if (!(since >= oldest - 1)) return null;

  const jsons = await redis.lrange(key, since + 1 - oldest, -1);
  for (let i = 0; i < jsons.length; i++) {
    if (seqOf(jsons[i] as string) !== since + 1 + i) return null;
  }
  // The cache must reach the latest stored ball (newer ones are fine), or a write was missed.
  if (since + jsons.length < lastSeq) return null;
  return jsons;
}
