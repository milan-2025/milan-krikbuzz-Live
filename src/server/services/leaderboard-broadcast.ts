import { logger } from "@/server/lib/logger";
import { BROADCAST_TOP, leaderboardTop } from "./leaderboard";
import { publishToMatch } from "./publish";

/** §7: the leaderboard goes out after a scored over, at most once every 2 seconds. */
export const LEADERBOARD_BROADCAST_EVERY_MS = 2_000;

const state = new Map<string, { lastSentAt: number; timer?: NodeJS.Timeout }>();

/**
 * Asks for a top-10 broadcast. The first request sends straight away; more within 2s are
 * merged into one send when the 2s are up, so fans always end up with the latest board.
 */
export function requestLeaderboardBroadcast(matchId: string, now = Date.now()): void {
  const entry = state.get(matchId) ?? { lastSentAt: 0 };
  state.set(matchId, entry);
  if (entry.timer) return;
  const wait = Math.max(0, entry.lastSentAt + LEADERBOARD_BROADCAST_EVERY_MS - now);
  entry.timer = setTimeout(() => {
    entry.timer = undefined;
    entry.lastSentAt = Date.now();
    leaderboardTop(matchId, BROADCAST_TOP)
      .then((top) => publishToMatch(matchId, { type: "leaderboard", top }))
      .catch((error: unknown) =>
        logger.error({ err: error, matchId }, "leaderboard broadcast failed"),
      );
  }, wait);
  entry.timer.unref();
}
