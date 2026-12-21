import { deliveryLabel } from "@/shared/overs";
import { surname, type BatterLine } from "@/shared/scoreboard";
import type { BallMessage, WicketKind } from "@/shared/types";

/**
 * Words for the Live feed. AI commentary (phase 21) becomes the main text when it arrives;
 * until then, and whenever the AI is slow or down, these plain template lines are used.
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

const LINES: Record<string, string[]> = {
  six: [
    "Launched high over the ropes for a huge six!",
    "Gone all the way! That's sailed into the crowd.",
    "Picked it up early and cleared the boundary with ease.",
  ],
  four: [
    "Driven through the gap and away to the boundary.",
    "Beautifully timed, nobody moves. Four runs.",
    "Cut hard past point and it races away for four.",
  ],
  dot: [
    "Good length on the stumps, blocked back to the bowler.",
    "Beaten outside off. Tidy from the bowler.",
    "Defended solidly. No run.",
  ],
  single: [
    "Pushed into the gap for a quick single.",
    "Worked off the pads and they jog through for one.",
    "Tapped to cover and they scamper a run.",
  ],
  runs: [
    "Placed into the gap and they come back for more.",
    "Good running between the wickets.",
    "Pushed into the outfield, they hurry back for the extra run.",
  ],
  wide: ["Strays down the leg side. Wide called.", "Too wide outside off. An extra run."],
  noball: [
    "Overstepped! No ball, and a free run.",
    "No ball called. The batting side gets an extra.",
  ],
  byes: ["Beats everyone, including the keeper. Byes.", "Off the pads and away. Leg byes."],
};

const WICKET_LINES: Record<WicketKind, string[]> = {
  bowled: [
    "Plays down the wrong line and the stumps are knocked back!",
    "Clean bowled! Through the gate.",
  ],
  caught: [
    "Goes for the big shot and it's taken safely in the deep!",
    "Edged and caught! A big wicket.",
  ],
  lbw: [
    "Struck in front of the stumps. The finger goes up, out lbw!",
    "Trapped in front! Out lbw.",
  ],
  runout: [
    "Sent back too late, and the bails are off. Run out!",
    "A direct hit and they're short. Run out!",
  ],
  stumped: [
    "Down the track, misses, and the keeper does the rest. Stumped!",
    "Stumped! Lightning work behind the stumps.",
  ],
};

const pick = (lines: string[], seq: number) => lines[seq % lines.length]!;

/** A plain sentence for this ball, varied but stable for the same ball. */
export function templateLine(ball: BallMessage): string {
  if (ball.wicket) return pick(WICKET_LINES[ball.wicket.kind], ball.seq);
  if (ball.isSix) return pick(LINES.six!, ball.seq);
  if (ball.isFour) return pick(LINES.four!, ball.seq);
  switch (ball.extras.type) {
    case "wide":
      return pick(LINES.wide!, ball.seq);
    case "noball":
      return pick(LINES.noball!, ball.seq);
    case "bye":
    case "legbye":
      return pick(LINES.byes!, ball.seq);
  }
  if (ball.totalRuns === 0) return pick(LINES.dot!, ball.seq);
  return pick(ball.totalRuns === 1 ? LINES.single! : LINES.runs!, ball.seq);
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
