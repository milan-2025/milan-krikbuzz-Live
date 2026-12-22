import type { Collection } from "mongodb";
import type { Bucket, Innings, PredictionState, PublicPrediction } from "@/shared/types";
import { keys } from "@/server/lib/keys";
import { getDb } from "@/server/lib/mongo";
import { getRedis } from "@/server/lib/redis";
import { defineScript, runScript } from "@/server/lib/redis-script";

/** `predictions` (§5). Written by the flushers in batches, never on the request path. */
export interface PredictionDoc {
  matchId: string;
  cycle: number;
  innings: Innings;
  over: number;
  userId: string;
  bucket: Bucket;
  status: PredictionState;
  points: number | null;
  createdAt: Date;
}

export function predictionsCollection(): Collection<PredictionDoc> {
  return getDb().collection<PredictionDoc>("predictions");
}

/** Long enough for scoring and for the flushers to catch up after an outage. */
const PREDICTION_HASH_TTL_S = 24 * 60 * 60;

/**
 * The lock check and the insert in one atomic step (§8 M4):
 * - the over has started, or its innings is over → "locked" (423)
 * - innings 2 while innings 1 is still going → "not_open" (400)
 * - HSETNX finds the fan already there → "duplicate" (409)
 * - otherwise stored, queued on the stream for the MongoDB flushers, and the fan's name kept
 *   for the leaderboard → "ok" (201)
 */
const PREDICT = defineScript(`
if redis.call("EXISTS", KEYS[1]) == 1 or redis.call("EXISTS", KEYS[2]) == 1 then
  return "locked"
end
if ARGV[1] == "2" and redis.call("EXISTS", KEYS[3]) == 0 then
  return "not_open"
end
if redis.call("HSETNX", KEYS[4], ARGV[2], ARGV[3]) == 0 then
  return "duplicate"
end
redis.call("EXPIRE", KEYS[4], ARGV[8])
redis.call("HSET", KEYS[6], ARGV[2], ARGV[9])
redis.call("XADD", KEYS[5], "*",
  "matchId", ARGV[4], "cycle", ARGV[5], "innings", ARGV[1], "over", ARGV[6],
  "userId", ARGV[2], "bucket", ARGV[3], "createdAt", ARGV[7])
return "ok"
`);

export interface PredictionRequest {
  matchId: string;
  cycle: number;
  innings: Innings;
  over: number;
  userId: string;
  bucket: Bucket;
  /** Shown on the leaderboard; not part of the prediction itself. */
  name: string;
}

export type PredictionResult =
  | { outcome: "ok"; prediction: PublicPrediction }
  | { outcome: "locked" | "duplicate" | "not_open" };

/** Places one prediction in Redis. Answers in one round trip; MongoDB is written later. */
export async function placePrediction(
  request: PredictionRequest,
  now = new Date(),
): Promise<PredictionResult> {
  const { matchId, cycle, innings, over, userId, bucket, name } = request;
  const outcome = await runScript(
    getRedis(),
    PREDICT,
    [
      keys.overStarted(matchId, cycle, innings, over),
      keys.inningsClosed(matchId, cycle, innings),
      keys.inningsClosed(matchId, cycle, 1),
      keys.predictions(matchId, cycle, innings, over),
      keys.predictionStream(),
      keys.leaderboardNames(matchId),
    ],
    [innings, userId, bucket, matchId, cycle, over, now.getTime(), PREDICTION_HASH_TTL_S, name],
  );
  if (outcome === "ok") {
    return {
      outcome,
      prediction: {
        matchId,
        cycle,
        innings,
        over,
        userId,
        bucket,
        status: "open",
        points: null,
        createdAt: now.toISOString(),
      },
    };
  }
  if (outcome === "locked" || outcome === "duplicate" || outcome === "not_open") {
    return { outcome };
  }
  throw new Error(`unexpected prediction script result: ${String(outcome)}`);
}
