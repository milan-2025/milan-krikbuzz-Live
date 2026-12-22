import { BALLS_PER_OVER, toHumanOver } from "@/shared/overs";
import type { Scoreboard } from "@/shared/scoreboard";
import { predictionOutcome, POINTS, runsInOver, type PredictionOutcome } from "@/shared/scoring";
import type { Bucket, Delivery, Innings, MatchStatus } from "@/shared/types";

/** The three big answers (§10): never the word "bucket". */
export const ANSWERS: ReadonlyArray<{ bucket: Bucket; label: string }> = [
  { bucket: "0-5", label: "0 to 5" },
  { bucket: "6-10", label: "6 to 10" },
  { bucket: "11+", label: "11 or more" },
];

export const answerLabel = (bucket: Bucket) =>
  ANSWERS.find((a) => a.bucket === bucket)?.label ?? bucket;

export type Question =
  | { kind: "open"; innings: Innings; over: number }
  | { kind: "none"; reason: "last_over" | "match_over" };

/**
 * The one over fans are asked about (§8 M4: the UI only offers the next over): the over after
 * the latest delivery, which has not started yet. Over 0 before an innings starts; innings 2's
 * first over during the break.
 */
export function questionFor(
  deliveries: readonly Delivery[],
  scoreboard: Scoreboard,
  status: MatchStatus,
  oversPerInnings: number,
): Question {
  if (scoreboard.matchComplete || status === "completed") {
    return { kind: "none", reason: "match_over" };
  }
  if (scoreboard.innings === 1 && scoreboard.inningsComplete) {
    return { kind: "open", innings: 2, over: 0 };
  }
  const innings = scoreboard.innings;
  const last = deliveries.filter((d) => d.innings === innings).at(-1);
  const over = last ? last.over + 1 : 0;
  if (over >= oversPerInnings) return { kind: "none", reason: "last_over" };
  return { kind: "open", innings, over };
}

/** "Locks when over 7 starts" (human, 1-based over numbers; §8 M4). */
export function lockHint(question: Extract<Question, { kind: "open" }>): string {
  if (question.over === 0) {
    return question.innings === 1
      ? "Locks when the first ball is bowled"
      : "Locks when the second innings starts";
  }
  return `Locks when over ${toHumanOver(question.over)} starts`;
}

export type GuessResult =
  | { kind: "waiting" }
  /** outcome and points are null when this device doesn't know the guess (saved elsewhere). */
  | { kind: "scored"; runs: number; outcome: PredictionOutcome | null; points: number | null }
  | { kind: "void" };

/**
 * How a guess turned out, from the deliveries alone (the same shared rules as the server):
 * scored after the over's 6th legal ball, or when its innings ends (runs so far); void when the
 * innings ended before the over was bowled.
 */
export function guessResult(
  guess: { innings: Innings; over: number; bucket: Bucket | null },
  deliveries: readonly Delivery[],
  scoreboard: Scoreboard,
): GuessResult {
  const inOver = deliveries.filter((d) => d.innings === guess.innings && d.over === guess.over);
  const card = scoreboard.cards.find((c) => c.innings === guess.innings);
  const inningsOver = card?.complete ?? false;
  const legal = inOver.filter((d) => d.legal).length;
  if (inOver.length === 0) return inningsOver ? { kind: "void" } : { kind: "waiting" };
  if (legal < BALLS_PER_OVER && !inningsOver) return { kind: "waiting" };
  const runs = runsInOver(inOver);
  if (!guess.bucket) return { kind: "scored", runs, outcome: null, points: null };
  const outcome = predictionOutcome(guess.bucket, runs);
  return { kind: "scored", runs, outcome, points: POINTS[outcome] };
}

/** "You got 10 points! 🎉" and friends (§10). */
export function resultLine(result: GuessResult, over: number): string {
  if (result.kind === "waiting") return `Over ${toHumanOver(over)} is on its way…`;
  if (result.kind === "void")
    return `Over ${toHumanOver(over)} wasn't bowled. No points this time.`;
  if (result.outcome === null) return `Over ${toHumanOver(over)} went for ${result.runs}.`;
  if (result.outcome === "correct") return `You got ${result.points} points! 🎉`;
  if (result.outcome === "close") return `So close! ${result.points} points.`;
  return "No points this time. Try the next over!";
}

/** A guess the server accepted, kept on this device for "Your overs". */
export interface SavedGuess {
  cycle: number;
  innings: Innings;
  over: number;
  /** null when the server said it was already saved from another device. */
  bucket: Bucket | null;
}

export const GUESSES_KEPT = 20;

export const guessesKey = (matchId: string, userId: string) =>
  `krikbuzz:guesses:${matchId}:${userId}`;

export function readGuesses(raw: string | null): SavedGuess[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(isSavedGuess) : [];
  } catch {
    return [];
  }
}

/** Adds or replaces one guess; newest first; keeps the last GUESSES_KEPT. */
export function withGuess(list: readonly SavedGuess[], guess: SavedGuess): SavedGuess[] {
  const same = (g: SavedGuess) =>
    g.cycle === guess.cycle && g.innings === guess.innings && g.over === guess.over;
  const existing = list.find(same);
  const merged = existing && existing.bucket && !guess.bucket ? existing : guess;
  return [merged, ...list.filter((g) => !same(g))].slice(0, GUESSES_KEPT);
}

function isSavedGuess(value: unknown): value is SavedGuess {
  if (typeof value !== "object" || value === null) return false;
  const g = value as Record<string, unknown>;
  return (
    Number.isInteger(g.cycle) &&
    (g.innings === 1 || g.innings === 2) &&
    Number.isInteger(g.over) &&
    (g.bucket === null || ANSWERS.some((a) => a.bucket === g.bucket))
  );
}

/** 🥇🥈🥉 for the top 3 (§10). */
export function medal(rank: number): string | null {
  return ["🥇", "🥈", "🥉"][rank - 1] ?? null;
}
