import type { Collection } from "mongodb";
import type { LeaderboardRow } from "@/shared/types";
import { keys } from "@/server/lib/keys";
import { getDb } from "@/server/lib/mongo";
import { getRedis } from "@/server/lib/redis";

/**
 * Leaderboard scores in the sorted set `lb:<matchId>` (§8 M4) hold points AND who got there
 * first, so a tie needs no second lookup:
 *
 *   score = points × TIE_RANGE + (TIE_RANGE − 1 − seq)
 *
 * `seq` counts scored overs of the match (1, 2, 3 …). Reaching a total in an earlier over means
 * a smaller seq, so a bigger score and a higher rank. Exact while score < 2^53: up to ~900
 * million points and 10 million scored overs per match (decades of a 24/7 demo match).
 */
export const TIE_RANGE = 10_000_000;

export const LEADERBOARD_TOP = 50;
export const BROADCAST_TOP = 10;

/** The tie part for an over scored as the `seq`-th of its match. */
export function tieBreak(seq: number): number {
  return Math.max(0, TIE_RANGE - 1 - seq);
}

export function pointsFromScore(score: number): number {
  return Math.floor(score / TIE_RANGE);
}

/** `scores` (§5): the leaderboard's copy in MongoDB, written in batches after each scored over. */
export interface ScoreDoc {
  matchId: string;
  userId: string;
  name: string;
  points: number;
  correct: number;
  close: number;
  updatedAt: Date;
}

export function scoresCollection(): Collection<ScoreDoc> {
  return getDb().collection<ScoreDoc>("scores");
}

const FALLBACK_NAME = "Fan";

/** Top `count` rows, best first. Ranks are positions: ties are already ordered. */
export async function leaderboardTop(matchId: string, count: number): Promise<LeaderboardRow[]> {
  const flat = await getRedis().zrevrange(keys.leaderboard(matchId), 0, count - 1, "WITHSCORES");
  const ids: string[] = [];
  const scores: number[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    ids.push(flat[i]!);
    scores.push(Number(flat[i + 1]));
  }
  if (ids.length === 0) return [];
  const names = await getRedis().hmget(keys.leaderboardNames(matchId), ...ids);
  return ids.map((userId, i) => ({
    rank: i + 1,
    userId,
    name: names[i] ?? FALLBACK_NAME,
    points: pointsFromScore(scores[i]!),
  }));
}

/** One fan's row, or null if they have not been scored yet. */
export async function leaderboardRow(
  matchId: string,
  userId: string,
): Promise<LeaderboardRow | null> {
  const result = await getRedis()
    .multi()
    .zrevrank(keys.leaderboard(matchId), userId)
    .zscore(keys.leaderboard(matchId), userId)
    .hget(keys.leaderboardNames(matchId), userId)
    .exec();
  const rank = result?.[0]?.[1] as number | null | undefined;
  const score = result?.[1]?.[1] as string | null | undefined;
  if (rank === null || rank === undefined || score === null || score === undefined) return null;
  return {
    rank: rank + 1,
    userId,
    name: (result?.[2]?.[1] as string | null) ?? FALLBACK_NAME,
    points: pointsFromScore(Number(score)),
  };
}
