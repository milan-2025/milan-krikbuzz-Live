import { getConfig } from "@/server/lib/config";
import { keys } from "@/server/lib/keys";
import { logger } from "@/server/lib/logger";
import { getRedis } from "@/server/lib/redis";
import { withTimeout } from "@/server/lib/timeout";
import { countFans } from "@/server/services/stands";

/**
 * Keeps the AI bill small (decision 12 in docs/PHASES.md). The demo match runs day and night, so
 * its automatic AI work (commentary, innings summaries) is paid for only while somebody watches,
 * and commentary also has a daily limit. When Redis can't answer, the answer is "don't spend":
 * callers then use their template.
 */

const REDIS_TIMEOUT_MS = 1_000;
/** Longer than a day, so the count never disappears before its day is over. */
const COUNT_KEPT_SECONDS = 2 * 24 * 60 * 60;

/** True while at least one fan, on any copy, has the live feed of this match open. */
export async function isAnyoneWatching(matchId: string): Promise<boolean> {
  try {
    const fans = await withTimeout(countFans(getRedis(), matchId), REDIS_TIMEOUT_MS, "fan count");
    return fans > 0;
  } catch (error) {
    logger.warn({ err: error, matchId }, "could not count the fans; using templates");
    return false;
  }
}

/**
 * Counts one commentary call against today's limit (UTC days, all copies and matches together).
 * False when the limit is used up. Counted before the call, because a failed call can cost too.
 */
export async function takeCommentaryCall(now = new Date()): Promise<boolean> {
  const limit = getConfig().AI_COMMENTARY_DAILY_LIMIT;
  const key = keys.aiCommentaryCalls(now.toISOString().slice(0, 10));
  try {
    const replies = await withTimeout(
      getRedis().multi().incr(key).expire(key, COUNT_KEPT_SECONDS).exec(),
      REDIS_TIMEOUT_MS,
      "ai commentary limit",
    );
    const [error, used] = replies?.[0] ?? [new Error("no reply"), 0];
    if (error) throw error;
    if (used === limit + 1) logger.info({ limit }, "today's AI commentary limit is used up");
    return Number(used) <= limit;
  } catch (error) {
    logger.warn({ err: error }, "could not check the AI commentary limit; using templates");
    return false;
  }
}
