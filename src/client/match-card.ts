import { BALLS_PER_OVER } from "@/shared/overs";
import { surname, type Scoreboard } from "@/shared/scoreboard";
import type { BallMessage, MatchStatus, Team } from "@/shared/types";

/**
 * View logic for match cards (Home, and later the score bar), kept pure so it is unit-tested.
 * Plain words only (§10 Rules): never "innings_break", "seq" or similar.
 */

export type StatusTone = "live" | "break" | "upcoming" | "done";

export function statusBadge(status: MatchStatus): { label: string; tone: StatusTone } {
  switch (status) {
    case "live":
      return { label: "LIVE", tone: "live" };
    case "innings_break":
      return { label: "Innings break", tone: "break" };
    case "upcoming":
      return { label: "Upcoming", tone: "upcoming" };
    case "completed":
      return { label: "Finished", tone: "done" };
  }
}

export interface TeamLine {
  shortName: string;
  name: string;
  /** "104/2", or null if the team has not batted yet. */
  score: string | null;
  /** "12.4" overs, or null. */
  overs: string | null;
  /** "Yet to bat" when there is no score. */
  note: string | null;
  batting: boolean;
  /** Which team of the match this is, for its colour (team A or team B). */
  side: "a" | "b";
}

export interface MatchCardView {
  lines: [TeamLine, TeamLine];
  /** e.g. "DHK need 45 runs from 38 balls", "Target 168", or the result. */
  situation: string | null;
}

export function matchCardView(
  teamA: Team,
  teamB: Team,
  scoreboard: Scoreboard,
  status: MatchStatus,
): MatchCardView {
  const line = (team: Team, side: "a" | "b"): TeamLine => {
    const card = scoreboard.cards.find((c) => c.battingTeam === team.shortName);
    const batting =
      status !== "completed" &&
      !scoreboard.inningsComplete &&
      scoreboard.battingTeam === team.shortName;
    if (!card || (card.legalBalls === 0 && card.runs === 0 && !batting)) {
      return {
        shortName: team.shortName,
        name: team.name,
        score: null,
        overs: null,
        note: status === "upcoming" ? null : "Yet to bat",
        batting,
        side,
      };
    }
    return {
      shortName: team.shortName,
      name: team.name,
      score: `${card.runs}/${card.wickets}`,
      overs: card.overs,
      note: null,
      batting,
      side,
    };
  };
  // The team that batted first is listed first, as on a scorecard.
  const bFirst = scoreboard.cards[0]?.battingTeam === teamB.shortName;
  const a = line(teamA, "a");
  const b = line(teamB, "b");
  return { lines: bFirst ? [b, a] : [a, b], situation: situation(scoreboard, status) };
}

function situation(scoreboard: Scoreboard, status: MatchStatus): string | null {
  if (status === "completed" || scoreboard.matchComplete) return scoreboard.result;
  if (status === "upcoming") return null;
  if (scoreboard.innings === 2 && scoreboard.runsNeeded !== null && scoreboard.ballsLeft !== null) {
    const runs = plural(scoreboard.runsNeeded, "run");
    const balls = plural(scoreboard.ballsLeft, "ball");
    return `${scoreboard.battingTeam} need ${runs} from ${balls}`;
  }
  if (scoreboard.target !== null) return `Target ${scoreboard.target}`;
  return null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export type BallTone = "wicket" | "boundary" | "run" | "dot" | "extra";

/** One plain-words line for the latest ball: "FOUR · Mehra to Kapoor". */
export function ballHeadline(ball: BallMessage): { label: string; text: string; tone: BallTone } {
  const who = `${surname(ball.bowler.name)} to ${surname(ball.batter.name)}`;
  if (ball.wicket) return { label: "OUT", text: who, tone: "wicket" };
  if (ball.isSix) return { label: "SIX", text: who, tone: "boundary" };
  if (ball.isFour) return { label: "FOUR", text: who, tone: "boundary" };
  switch (ball.extras.type) {
    case "wide":
      return { label: "Wide", text: who, tone: "extra" };
    case "noball":
      return { label: "No ball", text: who, tone: "extra" };
    case "bye":
    case "legbye":
      return {
        label: `${plural(ball.totalRuns, "run")} (${ball.extras.type === "bye" ? "byes" : "leg byes"})`,
        text: who,
        tone: "extra",
      };
  }
  if (ball.totalRuns === 0) return { label: "No run", text: who, tone: "dot" };
  return { label: plural(ball.totalRuns, "run"), text: who, tone: "run" };
}

function ballsFromOvers(overs: string): number {
  const [whole = "0", part = "0"] = overs.split(".");
  return Number(whole) * BALLS_PER_OVER + Number(part);
}

/**
 * Updates a scoreboard with one live ball's snapshot, so the card stays live without a request
 * per ball. Returns "refetch" when the ball starts something the snapshot can't describe (a new
 * innings or cycle); the caller then loads the full scoreboard once.
 */
export function applyBall(scoreboard: Scoreboard, ball: BallMessage): Scoreboard | "refetch" {
  if (ball.seq <= scoreboard.lastSeq) return scoreboard;
  if (ball.innings !== scoreboard.innings || scoreboard.inningsComplete) return "refetch";

  const { runs, wickets, overs, runRate } = ball.scoreboard;
  const legalBalls = ballsFromOvers(overs);
  const next: Scoreboard = {
    ...scoreboard,
    runs,
    wickets,
    overs,
    runRate,
    legalBalls,
    lastSeq: ball.seq,
    cards: scoreboard.cards.map((card) =>
      card.innings === ball.innings ? { ...card, runs, wickets, overs, runRate, legalBalls } : card,
    ),
  };
  if (!next.cards.some((card) => card.innings === ball.innings)) return "refetch";

  if (scoreboard.innings === 2 && scoreboard.target !== null && scoreboard.ballsLeft !== null) {
    // Count down from the scoreboard's own figure, so any innings length works.
    const ballsLeft = Math.max(0, scoreboard.ballsLeft - (legalBalls - scoreboard.legalBalls));
    const runsNeeded = Math.max(0, scoreboard.target - runs);
    next.runsNeeded = runsNeeded;
    next.ballsLeft = ballsLeft;
    next.requiredRunRate =
      ballsLeft > 0 ? Math.round(((runsNeeded * BALLS_PER_OVER) / ballsLeft) * 100) / 100 : null;
  }
  return next;
}
