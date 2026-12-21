import {
  BALLS_PER_OVER,
  OVERS_PER_INNINGS,
  WICKETS_PER_INNINGS,
  formatOvers,
  runRate,
} from "./overs";
import { battersAfter, endsOver } from "./strike";
import type { Delivery, Innings, ScoreSnapshot, Team, Wicket } from "./types";

/**
 * The scoreboard is never stored as truth: it is computed from the balls (architecture.md §5).
 * Pure and deterministic, so the server cache can always be checked against it.
 */

export interface ScoreboardContext {
  battingFirst: Team;
  bowlingFirst: Team;
  oversPerInnings?: number;
  /** Which cycle to show. Defaults to the latest cycle found in the balls. */
  cycle?: number;
}

export type ChipKind = "dot" | "runs" | "four" | "six" | "wicket" | "extra";

export interface BallChip {
  seq: number;
  /** Short text shown in the chip: "0", "2", "4", "6", "W", "wd", "nb", "2lb". */
  label: string;
  kind: ChipKind;
}

export interface BatterLine {
  id: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  /** Runs per 100 balls, 1 decimal. */
  strikeRate: number;
  out: boolean;
  /** e.g. "b Mehra", "c Rana b Mehra", "run out (Rana)". null while not out. */
  dismissal: string | null;
}

export interface CurrentBatter extends BatterLine {
  onStrike: boolean;
}

export interface BowlerLine {
  id: string;
  name: string;
  legalBalls: number;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  /** Runs per over, 2 decimals. */
  economy: number;
}

export interface FallOfWicket {
  wicket: number;
  /** Team score when the wicket fell. */
  runs: number;
  overs: string;
  playerId: string;
  name: string;
}

export interface ExtrasTotals {
  wides: number;
  noballs: number;
  byes: number;
  legbyes: number;
  total: number;
}

export interface InningsCard {
  innings: Innings;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: ExtrasTotals;
  fours: number;
  sixes: number;
  /** In batting order (order of first appearance). */
  batters: BatterLine[];
  /** In order of first over bowled. */
  bowlers: BowlerLine[];
  fallOfWickets: FallOfWicket[];
  partnership: { runs: number; balls: number };
  complete: boolean;
}

export interface LastWicket extends FallOfWicket {
  batterRuns: number;
  batterBalls: number;
  dismissal: string;
}

export interface Scoreboard {
  cycle: number;
  /** The innings being played (or just finished, during the break). */
  innings: Innings;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  /** The two batters at the crease, striker first. One or none right after a wicket. */
  batters: CurrentBatter[];
  /** Whoever bowled the latest delivery of this innings. */
  bowler: BowlerLine | null;
  thisOver: { over: number; balls: BallChip[] };
  lastSix: BallChip[];
  partnership: { runs: number; balls: number };
  lastWicket: LastWicket | null;
  /** Set once innings 1 is over. */
  target: number | null;
  /** Innings 2 only. */
  runsNeeded: number | null;
  ballsLeft: number | null;
  requiredRunRate: number | null;
  inningsComplete: boolean;
  matchComplete: boolean;
  /** e.g. "Desert Hawks won by 5 wickets". */
  result: string | null;
  cards: InningsCard[];
  /** seq of the latest ball used, 0 if none. */
  lastSeq: number;
}

/** Computes the scoreboard for `context.cycle` (or the latest cycle in `balls`), from balls in any order. */
export function computeScoreboard(
  balls: readonly Delivery[],
  context: ScoreboardContext,
): Scoreboard {
  const maxBalls = (context.oversPerInnings ?? OVERS_PER_INNINGS) * BALLS_PER_OVER;
  const names = playerNames(context);
  const cycle = context.cycle ?? balls.reduce((max, ball) => Math.max(max, ball.cycle), 0);
  const ordered = balls.filter((ball) => ball.cycle === cycle).sort((a, b) => a.seq - b.seq);

  const first = ordered.filter((ball) => ball.innings === 1);
  const second = ordered.filter((ball) => ball.innings === 2);

  const card1 = buildInnings(
    1,
    first,
    context.battingFirst,
    context.bowlingFirst,
    names,
    maxBalls,
    null,
  );
  const target = card1.card.complete ? card1.card.runs + 1 : null;
  const card2 =
    second.length > 0
      ? buildInnings(2, second, context.bowlingFirst, context.battingFirst, names, maxBalls, target)
      : null;

  // During the break the scoreboard keeps showing the finished innings 1.
  const current = card2 ?? card1;
  const { card } = current;
  const inningsTwo = card.innings === 2;
  const ballsLeft = inningsTwo ? maxBalls - card.legalBalls : null;
  const runsNeeded = inningsTwo && target !== null ? Math.max(target - card.runs, 0) : null;
  const matchComplete = inningsTwo && card.complete;

  return {
    cycle,
    innings: card.innings,
    battingTeam: card.battingTeam,
    bowlingTeam: card.bowlingTeam,
    runs: card.runs,
    wickets: card.wickets,
    legalBalls: card.legalBalls,
    overs: card.overs,
    runRate: card.runRate,
    batters: current.batters,
    bowler: current.bowler,
    thisOver: current.thisOver,
    lastSix: current.lastSix,
    partnership: card.partnership,
    lastWicket: current.lastWicket,
    target,
    runsNeeded,
    ballsLeft,
    requiredRunRate:
      runsNeeded !== null && ballsLeft !== null && ballsLeft > 0 && !matchComplete
        ? runRate(runsNeeded, ballsLeft)
        : null,
    inningsComplete: card.complete,
    matchComplete,
    result: matchComplete && target !== null ? resultText(card, target, context) : null,
    cards: card2 ? [card1.card, card2.card] : [card1.card],
    lastSeq: ordered.at(-1)?.seq ?? 0,
  };
}

/** The small snapshot carried on every ball message (§6). */
export function toSnapshot(scoreboard: Scoreboard): ScoreSnapshot {
  return {
    runs: scoreboard.runs,
    wickets: scoreboard.wickets,
    overs: scoreboard.overs,
    runRate: scoreboard.runRate,
  };
}

/** The chip for one delivery in the "this over" strip. */
export function ballChip(ball: Delivery): BallChip {
  const { seq, extras, runsBat, totalRuns } = ball;
  if (ball.wicket) return { seq, label: "W", kind: "wicket" };
  switch (extras.type) {
    case "wide":
      return { seq, label: extras.runs > 1 ? `${extras.runs}wd` : "wd", kind: "extra" };
    case "noball":
      return { seq, label: totalRuns > 1 ? `${totalRuns}nb` : "nb", kind: "extra" };
    case "bye":
      return { seq, label: `${extras.runs}b`, kind: "extra" };
    case "legbye":
      return { seq, label: `${extras.runs}lb`, kind: "extra" };
    case null:
      if (ball.isSix) return { seq, label: "6", kind: "six" };
      if (ball.isFour) return { seq, label: "4", kind: "four" };
      return { seq, label: String(runsBat), kind: runsBat === 0 ? "dot" : "runs" };
  }
}

/** "J. Mehra" → "Mehra". Used in dismissals, like a printed scorecard. */
export function surname(name: string): string {
  return name.trim().split(/\s+/).at(-1) ?? name;
}

export function strikeRate(runs: number, balls: number): number {
  if (balls <= 0) return 0;
  return Math.round((runs * 1000) / balls) / 10;
}

interface InningsResult {
  card: InningsCard;
  batters: CurrentBatter[];
  bowler: BowlerLine | null;
  thisOver: { over: number; balls: BallChip[] };
  lastSix: BallChip[];
  lastWicket: LastWicket | null;
}

function buildInnings(
  innings: Innings,
  balls: readonly Delivery[],
  battingTeam: Team,
  bowlingTeam: Team,
  names: ReadonlyMap<string, string>,
  maxBalls: number,
  target: number | null,
): InningsResult {
  const nameOf = (id: string) => names.get(id) ?? id;
  const batters = new Map<string, BatterLine>();
  const bowlers = new Map<string, BowlerLine>();
  const extras: ExtrasTotals = { wides: 0, noballs: 0, byes: 0, legbyes: 0, total: 0 };
  const fallOfWickets: FallOfWicket[] = [];
  const partnership = { runs: 0, balls: 0 };
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let overConceded = 0;
  let currentOver = -1;

  const batterLine = (id: string): BatterLine => {
    let line = batters.get(id);
    if (!line) {
      line = {
        id,
        name: nameOf(id),
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: null,
      };
      batters.set(id, line);
    }
    return line;
  };

  for (const ball of balls) {
    const striker = batterLine(ball.batterId);
    batterLine(ball.nonStrikerId);
    let bowler = bowlers.get(ball.bowlerId);
    if (!bowler) {
      bowler = {
        id: ball.bowlerId,
        name: nameOf(ball.bowlerId),
        legalBalls: 0,
        overs: "0.0",
        maidens: 0,
        runs: 0,
        wickets: 0,
        economy: 0,
      };
      bowlers.set(ball.bowlerId, bowler);
    }

    if (ball.over !== currentOver) {
      currentOver = ball.over;
      overConceded = 0;
    }

    runs += ball.totalRuns;
    partnership.runs += ball.totalRuns;
    if (ball.legal) {
      legalBalls += 1;
      partnership.balls += 1;
      bowler.legalBalls += 1;
    }

    if (ball.extras.type !== "wide") striker.balls += 1;
    striker.runs += ball.runsBat;
    if (ball.isFour) {
      striker.fours += 1;
      fours += 1;
    }
    if (ball.isSix) {
      striker.sixes += 1;
      sixes += 1;
    }

    const conceded = ball.runsBat + (ball.legal ? 0 : ball.extras.runs);
    bowler.runs += conceded;
    overConceded += conceded;
    addExtras(extras, ball);

    if (ball.wicket) {
      wickets += 1;
      const out = batterLine(ball.wicket.playerOutId);
      out.out = true;
      out.dismissal = dismissalText(ball.wicket, ball.bowlerId, nameOf);
      if (ball.wicket.kind !== "runout") bowler.wickets += 1;
      fallOfWickets.push({
        wicket: wickets,
        runs,
        overs: formatOvers(legalBalls),
        playerId: out.id,
        name: out.name,
      });
      partnership.runs = 0;
      partnership.balls = 0;
    }

    if (endsOver(ball) && overConceded === 0) bowler.maidens += 1;
  }

  for (const line of batters.values()) line.strikeRate = strikeRate(line.runs, line.balls);
  for (const line of bowlers.values()) {
    line.overs = formatOvers(line.legalBalls);
    line.economy = runRate(line.runs, line.legalBalls);
  }

  const card: InningsCard = {
    innings,
    battingTeam: battingTeam.shortName,
    bowlingTeam: bowlingTeam.shortName,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: runRate(runs, legalBalls),
    extras,
    fours,
    sixes,
    batters: [...batters.values()],
    bowlers: [...bowlers.values()],
    fallOfWickets,
    partnership,
    complete:
      wickets >= WICKETS_PER_INNINGS ||
      legalBalls >= maxBalls ||
      (target !== null && runs >= target),
  };

  const last = balls.at(-1);
  const lastFall = fallOfWickets.at(-1);
  const lastOut = lastFall ? batters.get(lastFall.playerId) : undefined;

  return {
    card,
    batters: last ? currentBatters(last, batters) : [],
    bowler: last ? (bowlers.get(last.bowlerId) ?? null) : null,
    thisOver: last
      ? { over: last.over, balls: balls.filter((ball) => ball.over === last.over).map(ballChip) }
      : { over: 0, balls: [] },
    lastSix: balls.slice(-6).map(ballChip),
    lastWicket:
      lastFall && lastOut
        ? {
            ...lastFall,
            batterRuns: lastOut.runs,
            batterBalls: lastOut.balls,
            dismissal: lastOut.dismissal ?? "",
          }
        : null,
  };
}

function currentBatters(last: Delivery, batters: ReadonlyMap<string, BatterLine>): CurrentBatter[] {
  const { strikerId, nonStrikerId } = battersAfter(last);
  const result: CurrentBatter[] = [];
  for (const [id, onStrike] of [
    [strikerId, true],
    [nonStrikerId, false],
  ] as const) {
    const line = batters.get(id);
    if (line && !line.out) result.push({ ...line, onStrike });
  }
  return result;
}

function addExtras(extras: ExtrasTotals, ball: Delivery): void {
  const { type, runs } = ball.extras;
  if (type === "wide") extras.wides += runs;
  if (type === "noball") extras.noballs += runs;
  if (type === "bye") extras.byes += runs;
  if (type === "legbye") extras.legbyes += runs;
  extras.total += runs;
}

function dismissalText(wicket: Wicket, bowlerId: string, nameOf: (id: string) => string): string {
  const bowler = surname(nameOf(bowlerId));
  const fielder = wicket.fielderId ? surname(nameOf(wicket.fielderId)) : null;
  switch (wicket.kind) {
    case "bowled":
      return `b ${bowler}`;
    case "lbw":
      return `lbw b ${bowler}`;
    case "caught":
      return !fielder || wicket.fielderId === bowlerId
        ? `c & b ${bowler}`
        : `c ${fielder} b ${bowler}`;
    case "stumped":
      return fielder ? `st ${fielder} b ${bowler}` : `st b ${bowler}`;
    case "runout":
      return fielder ? `run out (${fielder})` : "run out";
  }
}

function resultText(card: InningsCard, target: number, context: ScoreboardContext): string {
  const chasing = context.bowlingFirst.name;
  const defending = context.battingFirst.name;
  if (card.runs >= target) {
    const margin = WICKETS_PER_INNINGS - card.wickets;
    return `${chasing} won by ${margin} ${margin === 1 ? "wicket" : "wickets"}`;
  }
  const margin = target - 1 - card.runs;
  if (margin === 0) return "Match tied";
  return `${defending} won by ${margin} ${margin === 1 ? "run" : "runs"}`;
}

function playerNames(context: ScoreboardContext): Map<string, string> {
  const names = new Map<string, string>();
  for (const team of [context.battingFirst, context.bowlingFirst]) {
    for (const player of team.players) names.set(player.id, player.name);
  }
  return names;
}
