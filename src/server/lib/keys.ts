import type { Innings } from "@/shared/types";

/**
 * Pub/sub channels are shared by every Redis DB number, so copies that use different DBs
 * (dev, contract tests, integration tests) would hear each other's balls. An optional
 * REDIS_CHANNEL_PREFIX keeps them apart. It is empty by default, so the channel is exactly
 * `match:<id>` (§7).
 */
const channelPrefix = (): string => process.env.REDIS_CHANNEL_PREFIX ?? "";

/** Every Redis key and channel name, in one place. */
export const keys = {
  /** Pub/sub channel for balls, commentary, status and summaries (§3, §7). */
  matchChannel: (matchId: string) => `${channelPrefix()}match:${matchId}`,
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
  /** Set before the delivery that ends an innings is written; no more predictions for it. */
  inningsClosed: (matchId: string, cycle: number, innings: Innings) =>
    `innings:closed:${matchId}:${cycle}:${innings}`,
  /** Hash userId → bucket for one over (§8 M4). Scoring reads this, never MongoDB. */
  predictions: (matchId: string, cycle: number, innings: Innings, over: number) =>
    `pred:${matchId}:${cycle}:${innings}:${over}`,
  /** Stream of accepted predictions waiting to be written to MongoDB by the flushers. */
  predictionStream: () => "pred:stream",
  /** An over's result once it is over: "s:<runs>:<seq>" (scored) or "void" (never bowled). */
  overResult: (matchId: string, cycle: number, innings: Innings, over: number) =>
    `over:result:${matchId}:${cycle}:${innings}:${over}`,
  /** Fans already given their points for one over: scoring is safe to run again. */
  overScoredFans: (matchId: string, cycle: number, innings: Innings, over: number) =>
    `over:scored:${matchId}:${cycle}:${innings}:${over}`,
  /** Overs whose result is set but whose points may not all be given yet (score = ms). */
  scoringPending: (matchId: string) => `scoring:pending:${matchId}`,
  /** Counts scored overs: who reached a score first wins a tie (§8 M4). */
  scoringSeq: (matchId: string) => `scoring:seq:${matchId}`,
  /** The leaderboard: one sorted set per match, cumulative across cycles (§8 M4). */
  leaderboard: (matchId: string) => `lb:${matchId}`,
  /** userId → the name shown on the leaderboard (latest one they predicted with). */
  leaderboardNames: (matchId: string) => `lb:names:${matchId}`,
  leaderboardCorrect: (matchId: string) => `lb:correct:${matchId}`,
  leaderboardClose: (matchId: string) => `lb:close:${matchId}`,
} as const;
