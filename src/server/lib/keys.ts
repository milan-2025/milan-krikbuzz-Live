import type { Innings } from "@/shared/types";

/** Every Redis key and channel name, in one place. */
export const keys = {
  /** Pub/sub channel for balls, commentary, status and summaries (§3, §7). */
  matchChannel: (matchId: string) => `match:${matchId}`,
  /** List of the latest balls as ready-to-send JSON, oldest first (§11.4 point 4). */
  recentBalls: (matchId: string) => `balls:recent:${matchId}`,
  /** Latest computed scoreboard JSON (§5 "Derived data"). */
  scoreboard: (matchId: string) => `scoreboard:${matchId}`,
  /** Exactly one simulator across all copies holds this (§9.2). */
  simLeader: (matchId: string) => `sim:leader:${matchId}`,
  /** Set while the auto loop is paused (§9.3). */
  simPaused: (matchId: string) => `sim:paused:${matchId}`,
  /** Ball interval chosen with the `speed` action (§9.3). */
  simInterval: (matchId: string) => `sim:interval:${matchId}`,
  /** Held for the moment a ball is being decided and written: one writer per match. */
  ballWriteLock: (matchId: string) => `lock:ball:${matchId}`,
  /** Set before an over's first delivery is written; predictions for it are then locked (§8 M4). */
  overStarted: (matchId: string, cycle: number, innings: Innings, over: number) =>
    `over:started:${matchId}:${cycle}:${innings}:${over}`,
} as const;
