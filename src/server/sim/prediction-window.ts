import type { Scoreboard } from "@/shared/scoreboard";
import type { Innings, ServerMessage } from "@/shared/types";

type PredictionsMessage = Extract<ServerMessage, { type: "predictions" }>;

export interface WindowChange {
  innings: Innings;
  over: number;
  /** True when this delivery is the over's first (it just locked the over). */
  firstOfOver: boolean;
  oversPerInnings: number;
  /** The scoreboard after this delivery. */
  after: Scoreboard;
}

/**
 * The `predictions` messages to send after a delivery (§7 "prediction window changes"):
 * its over locks on the first delivery and the next over becomes the open question; when an
 * innings ends, innings 2's first over opens (unless the match is over). Scoring ("scored")
 * comes with the leaderboard.
 */
export function windowMessages(change: WindowChange): PredictionsMessage[] {
  const { innings, over, firstOfOver, oversPerInnings, after } = change;
  const messages: PredictionsMessage[] = [];
  if (firstOfOver) messages.push({ type: "predictions", innings, over, state: "locked" });

  const inningsOver = after.inningsComplete || after.matchComplete;
  if (inningsOver) {
    if (innings === 1 && !after.matchComplete) {
      messages.push({ type: "predictions", innings: 2, over: 0, state: "open" });
    }
  } else if (firstOfOver && over + 1 < oversPerInnings) {
    messages.push({ type: "predictions", innings, over: over + 1, state: "open" });
  }
  return messages;
}

/** A new cycle: innings 1's first over is open until the first ball. */
export function cycleOpenMessage(): PredictionsMessage {
  return { type: "predictions", innings: 1, over: 0, state: "open" };
}
