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
  /** Set while an admin has turned AI commentary off (decision 8): balls get template lines. */
  aiCommentaryOff: () => "settings:ai-commentary-off",
  /** AI commentary calls made on one UTC day, for the daily limit (decision 12). */
  aiCommentaryCalls: (day: string) => `ai:commentary:calls:${day}`,
  /** Set while the auto loop is paused (§9.3). */
  simPaused: (matchId: string) => `sim:paused:${matchId}`,
  /** While set: the epoch ms when the break after an innings ends (decision 10). */
  simBreak: (matchId: string) => `sim:break:${matchId}`,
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
  /** Pub/sub channel for one stand's chat (§11.4 point 5): `chat:<matchId>:<stand>`. */
  chatChannel: (matchId: string, stand: string) => `${channelPrefix()}chat:${matchId}:${stand}`,
  /** Set for 24 h once the old cycles of a match were archived (§11.3 "Data retention"). */
  retentionDone: (matchId: string) => `job:retention:done:${matchId}`,
  /** Held by the one copy that is archiving. */
  retentionLock: (matchId: string) => `lock:retention:${matchId}`,
  /** The start of every chat channel name, to tell them apart from `match:<id>`. */
  chatChannelPrefix: () => `${channelPrefix()}chat:`,
  /** The latest approved messages of one stand, newest first, sent to fans as they connect. */
  chatRecent: (matchId: string, stand: string) => `chat:recent:${matchId}:${stand}`,
  /** Stream of approved messages waiting to be written to MongoDB by the chat flushers. */
  chatStream: () => "chat:stream",
  /** Sliding window of one fan's chat messages in one match (§8 M5). */
  chatRate: (matchId: string, userId: string) => `rl:chat:${matchId}:${userId}`,
  /** Ask: 10 questions a minute per user, across every match (§8 M6 b). */
  askRate: (userId: string) => `rl:ask:${userId}`,
  /** Demo match: set for 2 minutes after a wicket push to one subscriber (§13.11 Extra 1). */
  pushThrottle: (endpointId: string) => `push:throttle:${endpointId}`,
  /** Push subscribe attempts per IP per minute. */
  pushSubscribeRate: (ip: string) => `rl:push:${ip}`,
  /** A fan's stand in a match: they keep it after reconnecting (§11.4 point 5). */
  standOf: (matchId: string, userId: string) => `stand:of:${matchId}:${userId}`,
  /** Hash stand → fans connected to ONE copy. Expires if that copy stops reporting. */
  standCounts: (matchId: string, instanceId: string) => `stand:count:${matchId}:${instanceId}`,
  /** Sorted set of copies (score = last report, ms) whose stand counts are current. */
  standCopies: (matchId: string) => `stand:copies:${matchId}`,
} as const;
