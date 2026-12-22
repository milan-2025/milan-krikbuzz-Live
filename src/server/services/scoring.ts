import type { AnyBulkWriteOperation } from "mongodb";
import { BUCKETS, bucketForRuns, predictionOutcome, POINTS } from "@/shared/scoring";
import type { Bucket, Innings } from "@/shared/types";
import { keys } from "@/server/lib/keys";
import { logger } from "@/server/lib/logger";
import { getRedis } from "@/server/lib/redis";
import { defineScript, runScript } from "@/server/lib/redis-script";
import { withTimeout } from "@/server/lib/timeout";
import { requestLeaderboardBroadcast } from "./leaderboard-broadcast";
import {
  pointsFromScore,
  scoresCollection,
  tieBreak,
  TIE_RANGE,
  type ScoreDoc,
} from "./leaderboard";
import { predictionsCollection } from "./predictions";
import { publishToMatch } from "./publish";

/**
 * Over scoring (§8 M4). Two steps, so it is exactly-once even when retried or run twice:
 * 1. finalizeOver — right after the over's last ball is out, one atomic Redis step stores the
 *    result ("s:<runs>:<seq>") and marks the over as pending. Done once, never changes.
 * 2. scoreOver — gives each fan their points in chunks. A per-over set of fans already scored
 *    (HSETNX) makes every chunk safe to repeat. The over leaves "pending" only when all is done;
 *    the leader retries anything left pending (e.g. after a crash).
 */

export interface OverRef {
  matchId: string;
  cycle: number;
  innings: Innings;
  over: number;
}

export type OverResult = { kind: "scored"; runs: number; seq: number } | { kind: "void" };

const RESULT_TTL_S = 24 * 60 * 60;
const SCORE_CHUNK = 1_000;
const WRITE_TIMEOUT_MS = 5_000;
/** Pending overs older than this are picked up again by the leader. */
export const RETRY_PENDING_AFTER_MS = 15_000;

export function parseOverResult(raw: string | null): OverResult | null {
  if (raw === "void") return { kind: "void" };
  const match = raw ? /^s:(\d+):(\d+)$/.exec(raw) : null;
  return match ? { kind: "scored", runs: Number(match[1]), seq: Number(match[2]) } : null;
}

const pendingMember = ({ cycle, innings, over }: OverRef) => `${cycle}:${innings}:${over}`;

function parsePendingMember(matchId: string, member: string): OverRef | null {
  const match = /^(\d+):([12]):(\d+)$/.exec(member);
  if (!match) return null;
  return {
    matchId,
    cycle: Number(match[1]),
    innings: Number(match[2]) as Innings,
    over: Number(match[3]),
  };
}

const FINALIZE = defineScript(`
if redis.call("EXISTS", KEYS[1]) == 1 then return 0 end
local seq = redis.call("INCR", KEYS[2])
redis.call("SET", KEYS[1], "s:" .. ARGV[1] .. ":" .. seq, "EX", ARGV[4])
redis.call("ZADD", KEYS[3], ARGV[3], ARGV[2])
return 1
`);

/** Step 1: store the over's result once. Returns false if it already had one. */
export async function finalizeOver(ref: OverRef, runs: number, now = Date.now()): Promise<boolean> {
  const created = await runScript(
    getRedis(),
    FINALIZE,
    [
      keys.overResult(ref.matchId, ref.cycle, ref.innings, ref.over),
      keys.scoringSeq(ref.matchId),
      keys.scoringPending(ref.matchId),
    ],
    [runs, pendingMember(ref), now, RESULT_TTL_S],
  );
  return created === 1;
}

/**
 * Overs that will never be bowled (the innings ended early, or the cycle was reset): their
 * predictions are closed without points. Never touches an over that already has a result.
 */
export async function voidOvers(
  matchId: string,
  cycle: number,
  innings: Innings,
  overs: number[],
): Promise<void> {
  if (overs.length === 0) return;
  const pipeline = getRedis().multi();
  for (const over of overs) {
    pipeline.set(keys.overResult(matchId, cycle, innings, over), "void", "EX", RESULT_TTL_S, "NX");
  }
  await pipeline.exec();
  await withTimeout(
    predictionsCollection().updateMany(
      { matchId, cycle, innings, over: { $in: overs }, status: "open" },
      { $set: { status: "locked" } },
    ),
    WRITE_TIMEOUT_MS,
    "void predictions",
  );
}

/**
 * Brings the over's predictions in MongoDB in line with its result. Called by scoring and, for
 * rows written late, by the flushers after each batch (write first, then check: whichever
 * runs second sees the other's work, so no row is left "open").
 */
export async function applyOverResult(ref: OverRef, result: OverResult): Promise<void> {
  const { matchId, cycle, innings, over } = ref;
  const operations: AnyBulkWriteOperation<{ status: string; points: number | null }>[] =
    result.kind === "void"
      ? [
          {
            updateMany: {
              filter: { matchId, cycle, innings, over, status: "open" },
              update: { $set: { status: "locked" } },
            },
          },
        ]
      : BUCKETS.map((bucket) => ({
          updateMany: {
            filter: { matchId, cycle, innings, over, bucket, status: { $ne: "scored" } },
            update: { $set: { status: "scored", points: pointsFor(bucket, result.runs) } },
          },
        }));
  await withTimeout(
    predictionsCollection().bulkWrite(operations as never, { ordered: false }),
    WRITE_TIMEOUT_MS,
    "apply over result",
  );
}

function pointsFor(bucket: Bucket, runs: number): number {
  return POINTS[predictionOutcome(bucket, runs)];
}

const SCORE_FANS = defineScript(`
local tieRange = tonumber(ARGV[1])
local tie = tonumber(ARGV[2])
local out = {}
for i = 4, #ARGV, 3 do
  local fan = ARGV[i]
  local points = tonumber(ARGV[i + 1])
  local outcome = ARGV[i + 2]
  if redis.call("HSETNX", KEYS[2], fan, "1") == 1 then
    if points > 0 then
      local old = redis.call("ZSCORE", KEYS[1], fan)
      local oldTie = 0
      if old then oldTie = math.fmod(tonumber(old), tieRange) end
      redis.call("ZINCRBY", KEYS[1], points * tieRange - oldTie + tie, fan)
    else
      redis.call("ZADD", KEYS[1], "NX", tie, fan)
    end
    if outcome == "correct" then redis.call("HINCRBY", KEYS[3], fan, 1) end
    if outcome == "close" then redis.call("HINCRBY", KEYS[4], fan, 1) end
  end
  out[#out + 1] = fan
  out[#out + 1] = redis.call("ZSCORE", KEYS[1], fan)
  out[#out + 1] = redis.call("HGET", KEYS[3], fan) or "0"
  out[#out + 1] = redis.call("HGET", KEYS[4], fan) or "0"
  out[#out + 1] = redis.call("HGET", KEYS[5], fan) or "Fan"
end
redis.call("EXPIRE", KEYS[2], ARGV[3])
return out
`);

/** Step 2: give every fan who predicted this over their points. Safe to run again. */
export async function scoreOver(ref: OverRef): Promise<{ fans: number }> {
  const { matchId, cycle, innings, over } = ref;
  const redis = getRedis();
  const result = parseOverResult(await redis.get(keys.overResult(matchId, cycle, innings, over)));
  if (!result || result.kind === "void") {
    await redis.zrem(keys.scoringPending(matchId), pendingMember(ref));
    return { fans: 0 };
  }

  const hash = keys.predictions(matchId, cycle, innings, over);
  let cursor = "0";
  let fans = 0;
  do {
    const [next, flat] = await redis.hscan(hash, cursor, "COUNT", SCORE_CHUNK);
    cursor = next;
    if (flat.length > 0) fans += await scoreChunk(ref, result, flat);
  } while (cursor !== "0");

  await applyOverResult(ref, result);
  await redis.zrem(keys.scoringPending(matchId), pendingMember(ref));
  await publishToMatch(matchId, {
    type: "predictions",
    innings,
    over,
    state: "scored",
    result: { runs: result.runs, bucket: bucketForRuns(result.runs) },
  });
  // Nobody guessed this over: the leaderboard did not change, so nothing to send.
  if (fans > 0) requestLeaderboardBroadcast(matchId);
  return { fans };
}

/** One HSCAN page: points in Redis (atomic, idempotent), then totals copied to `scores`. */
async function scoreChunk(
  ref: OverRef,
  result: Extract<OverResult, { kind: "scored" }>,
  flat: string[],
): Promise<number> {
  const { matchId } = ref;
  const args: Array<string | number> = [TIE_RANGE, tieBreak(result.seq), RESULT_TTL_S];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const bucket = flat[i + 1] as Bucket;
    if (!BUCKETS.includes(bucket)) continue;
    const outcome = predictionOutcome(bucket, result.runs);
    args.push(flat[i]!, POINTS[outcome], outcome);
  }
  if (args.length === 3) return 0;

  const totals = (await runScript(
    getRedis(),
    SCORE_FANS,
    [
      keys.leaderboard(matchId),
      keys.overScoredFans(matchId, ref.cycle, ref.innings, ref.over),
      keys.leaderboardCorrect(matchId),
      keys.leaderboardClose(matchId),
      keys.leaderboardNames(matchId),
    ],
    args,
  )) as string[];

  const now = new Date();
  const operations: AnyBulkWriteOperation<ScoreDoc>[] = [];
  for (let i = 0; i + 4 < totals.length; i += 5) {
    operations.push({
      updateOne: {
        filter: { matchId, userId: totals[i]! },
        // Totals only grow: $max keeps a slow, older write from undoing a newer one.
        update: {
          $max: {
            points: pointsFromScore(Number(totals[i + 1])),
            correct: Number(totals[i + 2]),
            close: Number(totals[i + 3]),
          },
          $set: { name: totals[i + 4]!, updatedAt: now },
        },
        upsert: true,
      },
    });
  }
  await withTimeout(
    scoresCollection().bulkWrite(operations, { ordered: false }),
    WRITE_TIMEOUT_MS,
    "persist scores",
  );
  return operations.length;
}

const retrying = new Set<string>();

/**
 * The leader's safety net: scores overs left pending for a while (a crash or a failed write
 * mid-scoring). Claims each by bumping its time, so copies don't pile onto the same over.
 */
export async function retryPendingScoring(matchId: string, now = Date.now()): Promise<void> {
  const redis = getRedis();
  const members = await redis.zrangebyscore(
    keys.scoringPending(matchId),
    "-inf",
    now - RETRY_PENDING_AFTER_MS,
    "LIMIT",
    0,
    3,
  );
  for (const member of members) {
    const ref = parsePendingMember(matchId, member);
    if (!ref) {
      await redis.zrem(keys.scoringPending(matchId), member);
      continue;
    }
    const id = `${matchId}:${member}`;
    if (retrying.has(id)) continue;
    retrying.add(id);
    try {
      await redis.zadd(keys.scoringPending(matchId), "XX", now, member);
      logger.warn({ matchId, member }, "retrying a pending over score");
      await scoreOver(ref);
    } catch (error) {
      logger.error({ err: error, matchId, member }, "retrying an over score failed");
    } finally {
      retrying.delete(id);
    }
  }
}
