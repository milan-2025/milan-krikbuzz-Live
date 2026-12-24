import type { BallMessage, WicketKind } from "./types";

/**
 * The plain template line for a ball (§8 M6 commentary fallback). Shared by the server (stored
 * with `source: "template"` when the AI is slow or down) and the client (shown until a line
 * arrives), so a fan sees the same words either way. Varied, but stable for the same ball.
 */

type Line = (names: { batter: string; bowler: string }) => string;

/** Only what the ball data says: no shots, no line and length, no fielders (they aren't recorded). */
const LINES: Record<string, Line[]> = {
  six: [
    ({ batter }) => `SIX! ${batter} sends it all the way over the ropes.`,
    ({ batter, bowler }) => `That's huge! ${batter} takes ${bowler} for six.`,
    ({ batter }) => `Maximum! ${batter} clears the boundary.`,
  ],
  four: [
    ({ batter }) => `FOUR! ${batter} finds the boundary.`,
    ({ batter, bowler }) => `Four runs. ${batter} gets the better of ${bowler}.`,
    ({ batter }) => `Away to the boundary, and ${batter} has four more.`,
  ],
  dot: [
    ({ bowler }) => `Dot ball. ${bowler} gives nothing away.`,
    ({ batter, bowler }) => `No run. ${bowler} keeps ${batter} quiet.`,
    ({ batter }) => `Nothing off that one for ${batter}.`,
  ],
  single: [
    ({ batter }) => `${batter} takes a single.`,
    ({ batter, bowler }) => `One run for ${batter} off ${bowler}.`,
    () => "Just the single.",
  ],
  runs: [
    ({ batter }) => `${batter} and partner come back for more.`,
    ({ batter, bowler }) => `More than a single this time, ${batter} off ${bowler}.`,
    () => "Good running between the wickets.",
  ],
  wide: [
    ({ bowler }) => `Wide from ${bowler}. Extras for the batting side.`,
    () => "Wide called. It has to be bowled again.",
  ],
  noball: [
    ({ bowler }) => `No ball from ${bowler}. The batting side gets an extra.`,
    () => "No ball called. That one costs the bowling side.",
  ],
  bye: [() => "Byes. Not off the bat, but they all count."],
  legbye: [() => "Leg byes. Not off the bat, but they all count."],
};

const WICKET_LINES: Record<WicketKind, Line[]> = {
  bowled: [
    ({ bowler }) => `Bowled! ${bowler} hits the stumps.`,
    ({ bowler }) => `Clean bowled! ${bowler} has a wicket.`,
  ],
  caught: [
    ({ bowler }) => `Caught! ${bowler} gets the breakthrough.`,
    ({ bowler }) => `In the air, and taken! A wicket for ${bowler}.`,
  ],
  lbw: [
    ({ bowler }) => `Up goes the finger! Out lbw to ${bowler}.`,
    ({ bowler }) => `LBW! ${bowler} wins the appeal.`,
  ],
  runout: [() => "Run out! Short of the crease.", () => "Run out! A wicket out of nowhere."],
  stumped: [
    ({ bowler }) => `Stumped! The keeper does the rest for ${bowler}.`,
    ({ bowler }) => `Stumped! Out of the crease, and ${bowler} has a wicket.`,
  ],
};

const pick = (lines: Line[], ball: BallMessage) =>
  lines[ball.seq % lines.length]!({ batter: ball.batter.name, bowler: ball.bowler.name });

/** A plain sentence for this ball, varied but stable for the same ball. */
export function templateLine(ball: BallMessage): string {
  if (ball.wicket) return pick(WICKET_LINES[ball.wicket.kind], ball);
  if (ball.isSix) return pick(LINES.six!, ball);
  if (ball.isFour) return pick(LINES.four!, ball);
  switch (ball.extras.type) {
    case "wide":
      return pick(LINES.wide!, ball);
    case "noball":
      return pick(LINES.noball!, ball);
    case "bye":
    case "legbye":
      return pick(LINES[ball.extras.type]!, ball);
  }
  if (ball.totalRuns === 0) return pick(LINES.dot!, ball);
  return pick(ball.totalRuns === 1 ? LINES.single! : LINES.runs!, ball);
}
