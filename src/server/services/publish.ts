import type { ServerMessage } from "@/shared/types";
import { keys } from "@/server/lib/keys";
import { logger } from "@/server/lib/logger";
import { getRedis } from "@/server/lib/redis";

/**
 * Sends a message to every fan of a match (§3 golden rule): publish to Redis `match:<id>`, and
 * every copy's hub forwards it. A failure is logged, never thrown: fans miss one update, but
 * the job that called this carries on.
 */
export async function publishToMatch(matchId: string, message: ServerMessage): Promise<void> {
  try {
    await getRedis().publish(keys.matchChannel(matchId), JSON.stringify(message));
  } catch (error) {
    logger.warn({ err: error, matchId, type: message.type }, "could not publish");
  }
}
