import type { BallMessage, WicketKind } from "./types";

/**
 * The plain template line for a ball (§8 M6 commentary fallback). Shared by the server (stored
 * with `source: "template"` when the AI is slow or down) and the client (shown until a line
 * arrives), so a fan sees the same words either way. Varied, but stable for the same ball.
 */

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
