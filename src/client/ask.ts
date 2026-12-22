import { answerKind } from "@/shared/ask";
import type { Scoreboard } from "@/shared/scoreboard";
import { ApiError } from "./api";

/**
 * The Ask AI conversation (§10 Screens: Ask AI): example chips, questions and answers as chat
 * bubbles. Pure, so it is unit-tested; the components only render it.
 */

export const ASK_MAX_LENGTH = 300;
/** Enough to scroll back through; older ones drop off so the page stays light. */
export const ASK_KEPT = 20;

export type AskExchange =
  | { id: number; question: string; status: "pending" }
  | {
      id: number;
      question: string;
      status: "answered";
      answer: string;
      /** "From stored ball data · up to 12.4 overs"; null for a refusal (no data was used). */
      note: string | null;
    }
  | { id: number; question: string; status: "failed"; message: string; retry: boolean };

/** §10: 3–4 example questions, so nobody has to think one up. The chase one names the team. */
export function exampleQuestions(scoreboard: Scoreboard, chasingTeam: string | null): string[] {
  const chasing =
    scoreboard.innings === 2 && !scoreboard.matchComplete && chasingTeam
      ? `What does ${chasingTeam} need to win?`
      : "Best bowling figures?";
  return ["Who is the top scorer?", "How many sixes so far?", chasing];
}

export function withQuestion(list: readonly AskExchange[], id: number, question: string) {
  return [...list, { id, question, status: "pending" as const }].slice(-ASK_KEPT);
}

/**
 * The server's answer, placed in its bubble. `upTo` is how far the match had got ("12.4"), null
 * before the first ball. A "please try again" answer becomes a failure with a Try again button.
 */
export function withAnswer(
  list: readonly AskExchange[],
  id: number,
  answer: string,
  upTo: string | null,
): AskExchange[] {
  const kind = answerKind(answer);
  if (kind === "try_again") return withFailure(list, id, answer, true);
  const note = kind === "data" ? sourceNote(upTo) : null;
  return list.map((e) =>
    e.id === id ? { id, question: e.question, status: "answered", answer, note } : e,
  );
}

export function withFailure(
  list: readonly AskExchange[],
  id: number,
  message: string,
  retry = true,
): AskExchange[] {
  return list.map((e) =>
    e.id === id ? { id, question: e.question, status: "failed", message, retry } : e,
  );
}

/** Retrying puts the question back to "thinking" in the same place. */
export function retrying(list: readonly AskExchange[], id: number): AskExchange[] {
  return list.map((e) => (e.id === id ? { id, question: e.question, status: "pending" } : e));
}

export const isAsking = (list: readonly AskExchange[]) => list.some((e) => e.status === "pending");

/** Under each answer, as in the design: where it came from and how far the data goes. */
export function sourceNote(upTo: string | null): string {
  return upTo && upTo !== "0.0"
    ? `From stored ball data · up to ${upTo} overs`
    : "From stored ball data";
}

export type AskProblem =
  { kind: "sign_in_again" } | { kind: "failed"; message: string; retry: boolean };

/** What to tell the fan when `POST /ask` fails (the server itself never errors for AI trouble). */
export function askProblem(error: unknown): AskProblem {
  if (error instanceof ApiError) {
    if (error.status === 401) return { kind: "sign_in_again" };
    if (error.code === "rate_limited") {
      const seconds = Math.max(1, Math.ceil(error.retryAfter ?? 10));
      return {
        kind: "failed",
        message: `You're asking very fast. You can ask again in ${seconds} second${seconds === 1 ? "" : "s"}.`,
        retry: true,
      };
    }
    if (error.code === "validation_error") {
      return { kind: "failed", message: error.message.replace(/^question: /, ""), retry: false };
    }
    if (error.code === "not_found") {
      return { kind: "failed", message: "This match isn't available any more.", retry: false };
    }
    if (error.code === "timeout" || error.code === "network_error") {
      return { kind: "failed", message: error.message, retry: true };
    }
  }
  return { kind: "failed", message: "Couldn't get an answer. Please try again.", retry: true };
}
