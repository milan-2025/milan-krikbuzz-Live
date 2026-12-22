import { deliveryLabel } from "@/shared/overs";
import { surname, type BatterLine } from "@/shared/scoreboard";
import type { BallMessage } from "@/shared/types";

export { templateLine } from "@/shared/commentary";

/**
 * Words for the Live feed. AI commentary becomes the main text when it arrives; until then,
 * and whenever the AI is slow or down, the plain template line (shared with the server) shows.
 */

/** "12.4": the over and ball, as fans read it (a wide or no-ball shows the next ball number). */
export function overLabel(ball: BallMessage): string {
  return deliveryLabel(ball.over, ball.ballInOver, ball.legal);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The headline: "Mehra to Kapoor, FOUR". */
export function ballTitle(ball: BallMessage): string {
  const who = `${surname(ball.bowler.name)} to ${surname(ball.batter.name)}`;
  if (ball.wicket) return `${who}, OUT`;
  if (ball.isSix) return `${who}, SIX`;
  if (ball.isFour) return `${who}, FOUR`;
  switch (ball.extras.type) {
    case "wide":
      return `${who}, wide`;
    case "noball":
      return `${who}, no ball`;
    case "bye":
      return `${who}, ${plural(ball.extras.runs, "bye")}`;
    case "legbye":
      return `${who}, ${plural(ball.extras.runs, "leg bye")}`;
  }
  return ball.totalRuns === 0 ? `${who}, no run` : `${who}, ${plural(ball.totalRuns, "run")}`;
}

/** The small detail under the main text: "12.4 · 4 runs". */
export function ballDetail(ball: BallMessage): string {
  return `${overLabel(ball)} · ${plural(ball.totalRuns, "run")}`;
}

/** The scorecard line for a dismissed batter: "A. Verma b Mehra 31 (24) · 4s 3 · 6s 1". */
export function dismissalLine(batter: BatterLine): string {
  return `${batter.name} ${batter.dismissal ?? "out"} ${batter.runs} (${batter.balls}) · 4s ${batter.fours} · 6s ${batter.sixes}`;
}

/** What screen readers hear once per ball (§10 aria-live). Plain words, no symbols. */
export function scoreAnnouncement(
  team: string,
  ball: BallMessage,
  /** The dismissed batter's name (it is not always the striker, e.g. a run out). */
  outName?: string,
): { text: string; urgent: boolean } {
  const { runs, wickets, overs } = ball.scoreboard;
  const score = `${team} ${runs} for ${wickets} after ${overs} overs.`;
  if (ball.wicket) {
    return { text: `Wicket! ${outName ?? ball.batter.name} is out. ${score}`, urgent: true };
  }
  if (ball.isSix) return { text: `Six! ${score}`, urgent: false };
  if (ball.isFour) return { text: `Four! ${score}`, urgent: false };
  return { text: score, urgent: false };
}

export interface InningsSummaryView {
  innings: 1 | 2;
  summary: string;
  highlights: string[];
}

/**
 * Where the innings summaries go in the feed (newest on top): straight above the newest ball
 * of their innings, or at the bottom once that innings' balls have scrolled out of the feed.
 */
export function withSummaries<T extends { ball: { innings: number } }>(
  balls: readonly T[],
  summaries: readonly InningsSummaryView[],
): Array<T | (InningsSummaryView & { kind: "summary" })> {
  const pending = new Map(summaries.map((s) => [s.innings as number, s]));
  const out: Array<T | (InningsSummaryView & { kind: "summary" })> = [];
  for (const item of balls) {
    const summary = pending.get(item.ball.innings);
    if (summary) {
      out.push({ kind: "summary", ...summary });
      pending.delete(item.ball.innings);
    }
    out.push(item);
  }
  const newest = balls[0]?.ball.innings ?? 0;
  for (const summary of [...pending.values()].sort((a, b) => b.innings - a.innings)) {
    if (summary.innings < newest) out.push({ kind: "summary", ...summary });
  }
  return out;
}
