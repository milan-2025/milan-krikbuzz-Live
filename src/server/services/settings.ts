import type { AdminSettings } from "@/shared/types";
import { keys } from "@/server/lib/keys";
import { logger } from "@/server/lib/logger";
import { getRedis } from "@/server/lib/redis";
import { withTimeout } from "@/server/lib/timeout";

/**
 * Admin settings (decision 8 in docs/PHASES.md). They live in Redis, so a change on one server
 * copy applies to every copy at once. Today: AI commentary on or off. Off, every ball gets the
 * template line and no AI call is made for commentary; chat moderation and Ask AI keep running.
 */

const READ_TIMEOUT_MS = 1_000;

/** AI commentary is on unless an admin turned it off. When unsure (Redis slow or down): off. */
export async function isAiCommentaryOn(): Promise<boolean> {
  try {
    const off = await withTimeout(
      getRedis().exists(keys.aiCommentaryOff()),
      READ_TIMEOUT_MS,
      "ai commentary setting",
    );
    return off === 0;
  } catch (error) {
    logger.warn({ err: error }, "could not read the AI commentary setting; using templates");
    return false;
  }
}

export async function getAdminSettings(): Promise<AdminSettings> {
  const off = await getRedis().exists(keys.aiCommentaryOff());
  return { aiCommentary: off === 0 };
}

export async function setAiCommentary(on: boolean): Promise<void> {
  if (on) await getRedis().del(keys.aiCommentaryOff());
  else await getRedis().set(keys.aiCommentaryOff(), "1");
}
