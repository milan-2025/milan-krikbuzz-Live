/** Every Redis key and channel name, in one place. */
export const keys = {
  /** Pub/sub channel for balls, commentary, status and summaries (§3, §7). */
  matchChannel: (matchId: string) => `match:${matchId}`,
  /** List of the latest balls as ready-to-send JSON, oldest first (§11.4 point 4). */
  recentBalls: (matchId: string) => `balls:recent:${matchId}`,
  /** Latest computed scoreboard JSON (§5 "Derived data"). */
  scoreboard: (matchId: string) => `scoreboard:${matchId}`,
} as const;
