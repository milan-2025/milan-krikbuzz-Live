import { deliveryLabel } from "@/shared/overs";
import type { Scoreboard } from "@/shared/scoreboard";
import type { ChatMessage, Delivery } from "@/shared/types";
import { ApiError } from "./api";

/** The fan's stand and what they have seen of its chat (§11.4 point 5). */
export interface ChatState {
  stand: string | null;
  fans: number | null;
  /** Oldest first, each id once. */
  messages: ChatMessage[];
}

export const EMPTY_CHAT: ChatState = { stand: null, fans: null, messages: [] };
/** Enough to scroll back through; older ones are dropped so long sessions stay light. */
export const CHAT_KEPT = 200;

/** `{ type: "stand" }`: a different stand (after reconnecting) starts a fresh conversation. */
export function withStand(state: ChatState, stand: string, fans: number): ChatState {
  if (state.stand !== null && state.stand !== stand) return { stand, fans, messages: [] };
  return { ...state, stand, fans };
}

/**
 * `{ type: "chat" }` batches and the fan's own sent message. A message can arrive twice (the
 * recent list overlaps live batches; your own comes back from the server), so ids are merged.
 */
export function withMessages(
  state: ChatState,
  stand: string | null,
  incoming: readonly ChatMessage[],
): ChatState {
  if (stand !== null && state.stand !== null && stand !== state.stand) return state;
  const byId = new Map(state.messages.map((m) => [m.id, m]));
  let added = false;
  for (const message of incoming) {
    if (byId.has(message.id)) continue;
    byId.set(message.id, message);
    added = true;
  }
  if (!added) return state;
  const messages = [...byId.values()]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .slice(-CHAT_KEPT);
  return { ...state, messages };
}

export interface WicketMark {
  seq: number;
  at: string;
  /** "W 12.2 · A. Verma b Mehra 31" */
  label: string;
}

/** This cycle's wickets, for the red dividers between messages. */
export function wicketMarks(deliveries: readonly Delivery[], scoreboard: Scoreboard): WicketMark[] {
  const batters = new Map(
    scoreboard.cards.flatMap((card) => card.batters.map((b) => [b.id, b] as const)),
  );
  return deliveries
    .filter((d) => d.wicket)
    .map((d) => {
      const batter = batters.get(d.wicket!.playerOutId);
      const who = batter ? `${batter.name} ${batter.dismissal ?? "out"} ${batter.runs}` : "Wicket";
      return {
        seq: d.seq,
        at: d.createdAt,
        label: `W ${deliveryLabel(d.over, d.ballInOver, d.legal)} · ${who}`,
      };
    });
}

export type ChatLine =
  { kind: "message"; message: ChatMessage } | { kind: "wicket"; wicket: WicketMark };

/**
 * Messages with a divider where each wicket fell. Only wickets after the oldest message shown,
 * so the dividers sit among the talk about them instead of piling up at the top.
 */
export function chatLines(
  messages: readonly ChatMessage[],
  wickets: readonly WicketMark[],
): ChatLine[] {
  const first = messages[0];
  if (!first) return [];
  const lines: ChatLine[] = [];
  const marks = wickets.filter((w) => w.at >= first.createdAt);
  let next = 0;
  for (const message of messages) {
    while (next < marks.length && marks[next]!.at <= message.createdAt) {
      lines.push({ kind: "wicket", wicket: marks[next++]! });
    }
    lines.push({ kind: "message", message });
  }
  for (; next < marks.length; next++) lines.push({ kind: "wicket", wicket: marks[next]! });
  return lines;
}

/** "now", "1 min", "12 min", "2 hr". */
export function timeAgo(iso: string, now: number): string {
  const seconds = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} hr`;
}

/** "Rohit Kumar" → "RK", "neha" → "N". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? [parts[0]!, parts.at(-1)!] : parts;
  return letters.map((p) => Array.from(p)[0]!.toUpperCase()).join("") || "?";
}

/** "1,842 fans here". */
export function fansHere(fans: number): string {
  return `${fans.toLocaleString("en-IN")} ${fans === 1 ? "fan" : "fans"} here`;
}

/** §10: "Slow down — you can send another message in 6 seconds." */
export function slowDown(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  return `Slow down — you can send another message in ${s} ${s === 1 ? "second" : "seconds"}.`;
}

/** Tap to send, no typing needed (§10 Moments). Emoji with a word, never a mystery icon. */
export const QUICK_REACTIONS = [
  { text: "👏", label: "Clap" },
  { text: "🔥", label: "Fire" },
  { text: "😱", label: "Wow" },
  { text: "🏏", label: "Shot" },
] as const;
export const QUICK_PHRASES = ["What a shot!", "Great ball", "Come on!"] as const;

export type SendProblem =
  | { kind: "slow_down"; until: number }
  | { kind: "blocked"; message: string }
  | { kind: "sign_in_again" }
  | { kind: "error"; message: string };

/** What a failed send means for the fan, in plain words (§10: never "422" or "429"). */
export function sendProblem(error: unknown, now: number): SendProblem {
  if (error instanceof ApiError) {
    if (error.code === "rate_limited") {
      return { kind: "slow_down", until: now + (error.retryAfter ?? 5) * 1000 };
    }
    if (error.code === "message_blocked") return { kind: "blocked", message: error.message };
    if (error.status === 401) return { kind: "sign_in_again" };
    if (error.code === "validation_error") {
      return { kind: "error", message: error.message.replace(/^text: /, "") };
    }
  }
  return { kind: "error", message: "Couldn't send your message. Please try again." };
}
