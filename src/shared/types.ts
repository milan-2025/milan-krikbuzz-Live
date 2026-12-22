/**
 * Shared domain and wire types (architecture.md §5–§7). Used by both the browser and the server,
 * so nothing in src/shared may import server-only code.
 */

export type Bucket = "0-5" | "6-10" | "11+";

export type ExtrasType = "wide" | "noball" | "bye" | "legbye";

export type WicketKind = "bowled" | "caught" | "lbw" | "runout" | "stumped";

export type PlayerRole = "batter" | "bowler" | "allrounder" | "keeper";

export type Innings = 1 | 2;

export type MatchStatus = "upcoming" | "live" | "innings_break" | "completed";

export type UserRole = "fan" | "admin";

/** The user as the API returns it (§6). Never includes the password hash. */
export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

/** `POST /api/auth/signup` and `/login` → `{ token, user }` (§6). */
export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export interface Player {
  id: string;
  name: string;
  role: PlayerRole;
}

export interface Team {
  name: string;
  shortName: string;
  players: Player[];
}

/** A match as the API returns it (`GET /api/matches/:id` → `match`). */
export interface PublicMatch {
  id: string;
  title: string;
  teamA: Team;
  teamB: Team;
  format: "T20";
  oversPerInnings: number;
  status: MatchStatus;
  cycle: number;
  currentInnings: Innings;
}

export interface Extras {
  type: ExtrasType | null;
  runs: number;
}

export interface Wicket {
  kind: WicketKind;
  playerOutId: string;
  fielderId?: string;
}

/** One stored delivery: the source of truth for everything (§5 `balls`). */
export interface Delivery {
  matchId: string;
  /** Strictly increasing per match, never reused, never reset across cycles. */
  seq: number;
  cycle: number;
  innings: Innings;
  /** 0-based over index: over 5 is shown as 5.1 … 5.6. */
  over: number;
  /** 1-based count of LEGAL balls in this over after this delivery. */
  ballInOver: number;
  legal: boolean;
  /** The batting team's shortName, e.g. "MNK". */
  battingTeam: string;
  /** The bowling team's shortName. */
  bowlingTeam: string;
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  runsBat: number;
  extras: Extras;
  /** runsBat + extras.runs */
  totalRuns: number;
  wicket: Wicket | null;
  isFour: boolean;
  isSix: boolean;
  /** ISO timestamp. */
  createdAt: string;
}

/** A delivery as the simulator decides it, before it is stored (no matchId, seq or time yet). */
export type NewDelivery = Omit<Delivery, "matchId" | "seq" | "createdAt">;

/** The small score snapshot carried on every ball message (§6). */
export interface ScoreSnapshot {
  runs: number;
  wickets: number;
  /** "overs.balls", e.g. "12.4". */
  overs: string;
  runRate: number;
}

export interface PlayerRef {
  id: string;
  name: string;
}

/** Ball JSON, identical over REST and WebSocket (§6). */
export interface BallMessage {
  type: "ball";
  seq: number;
  matchId: string;
  innings: Innings;
  over: number;
  ballInOver: number;
  legal: boolean;
  batter: PlayerRef;
  bowler: PlayerRef;
  runsBat: number;
  extras: Extras;
  totalRuns: number;
  wicket: Wicket | null;
  isFour: boolean;
  isSix: boolean;
  scoreboard: ScoreSnapshot;
  createdAt: string;
}

export type PredictionState = "open" | "locked" | "scored";

/** A prediction as the API returns it (`POST /predictions` → `prediction`). */
export interface PublicPrediction {
  matchId: string;
  cycle: number;
  innings: Innings;
  /** 0-based over index: `5` is shown to fans as "Over 6" (§8 M4). */
  over: number;
  userId: string;
  bucket: Bucket;
  status: PredictionState;
  points: number | null;
  createdAt: string;
}

export interface LeaderboardRow {
  rank: number;
  userId: string;
  name: string;
  points: number;
}

export interface ChatMessage {
  id: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

/** Server → client WebSocket messages (§7). Only `ball` carries `seq`. */
export type ServerMessage =
  | BallMessage
  | { type: "commentary"; ballSeq: number; text: string }
  | {
      type: "predictions";
      innings: Innings;
      over: number;
      state: PredictionState;
      result?: { runs: number; bucket: Bucket };
    }
  | { type: "leaderboard"; top: LeaderboardRow[] }
  | { type: "chat"; stand: string; messages: ChatMessage[] }
  | { type: "stand"; stand: string; fans: number }
  | { type: "innings_summary"; innings: Innings; summary: string; highlights: string[] }
  | {
      type: "status";
      status: MatchStatus;
      cycle: number;
      innings: Innings;
      /** During a break (decision 10): when play resumes, ISO time. */
      resumesAt?: string;
    }
  | { type: "pong" };

/** Client → server WebSocket messages (§7). */
export type ClientMessage = { type: "ping" };

/** `GET/POST /api/admin/settings` → `{ settings }` (decision 8). */
export interface AdminSettings {
  /** Claude (or the configured AI) writes the commentary line for each ball. */
  aiCommentary: boolean;
}
