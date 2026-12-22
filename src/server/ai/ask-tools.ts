import { z } from "zod";
import {
  BALLS_PER_OVER,
  WICKETS_PER_INNINGS,
  deliveryLabel,
  formatOvers,
  fromHumanOver,
} from "@/shared/overs";
import {
  ballChip,
  computeScoreboard,
  type InningsCard,
  type Scoreboard,
} from "@/shared/scoreboard";
import type { Delivery, Innings, Team } from "@/shared/types";
import { withTimeout } from "@/server/lib/timeout";
import { ballsCollection, toDelivery } from "@/server/services/balls";
import { getMatch, playerNames, scoreboardContext, type MatchDoc } from "@/server/services/matches";

/**
 * The Ask tools (§8 M6 b). The LLM never sees raw tables and never does arithmetic: it picks one
 * of these fixed query functions, the server runs it on the stored balls, and the LLM words an
 * answer from the returned facts only. Every number in a result is computed here, from the same
 * balls (and the same scoreboard code) the match centre shows, so the two can never disagree.
 *
 * Tools only ever see the match's current cycle (the match being played now). Overs are given
 * and returned as fans say them: "over 6" is the 6th over (balls 5.1 … 5.6).
 */

/** Everything the tools read, loaded once per question. */
export interface AskData {
  title: string;
  status: MatchDoc["status"];
  oversPerInnings: number;
  /** This cycle's balls, in seq order. */
  deliveries: Delivery[];
  scoreboard: Scoreboard;
  /** Player id → name, both teams. */
  names: ReadonlyMap<string, string>;
  /** Team shortName → full name. */
  teams: ReadonlyMap<string, string>;
}

/** Pure: builds the tools' view of a match from its stored balls. */
export function askData(match: MatchDoc, deliveries: readonly Delivery[]): AskData {
  const current = deliveries.filter((d) => d.cycle === match.cycle).sort((a, b) => a.seq - b.seq);
  return {
    title: match.title,
    status: match.status,
    oversPerInnings: match.oversPerInnings,
    deliveries: current,
    scoreboard: computeScoreboard(current, scoreboardContext(match)),
    names: playerNames(match),
    teams: new Map([match.teamA, match.teamB].map((team: Team) => [team.shortName, team.name])),
  };
}

const LOAD_TIMEOUT_MS = 3_000;

/** Loads a match and this cycle's balls from MongoDB. null when the match doesn't exist. */
export async function loadAskData(matchId: string): Promise<AskData | null> {
  const match = await withTimeout(getMatch(matchId), LOAD_TIMEOUT_MS, "ask: load match");
  if (!match) return null;
  const docs = await withTimeout(
    ballsCollection().find({ matchId, cycle: match.cycle }).sort({ seq: 1 }).toArray(),
    LOAD_TIMEOUT_MS,
    "ask: load balls",
  );
  return askData(match, docs.map(toDelivery));
}

// ---------------------------------------------------------------------------------------------
// Helpers

/** What a tool returns when the facts don't exist (yet): the LLM must then say so, not guess. */
interface Unavailable {
  available: false;
  reason: string;
}
const unavailable = (reason: string): Unavailable => ({ available: false, reason });

const teamName = (data: AskData, shortName: string) => data.teams.get(shortName) ?? shortName;

function cardFor(data: AskData, innings: Innings): InningsCard | undefined {
  return data.scoreboard.cards.find((card) => card.innings === innings);
}

/** The cards asked for: one innings, or every innings played so far. */
function cardsFor(data: AskData, innings?: Innings): InningsCard[] | Unavailable {
  if (data.deliveries.length === 0) return unavailable("No balls have been bowled yet.");
  if (innings === undefined) return data.scoreboard.cards;
  const card = cardFor(data, innings);
  return card ? [card] : unavailable(`Innings ${innings} hasn't started yet.`);
}

/** Lower case, no dots, single spaces: "M. MNKPlayer2" → "m mnkplayer2". */
function normalise(name: string): string {
  return name.toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
}

type NameMatch<T> = { found: true; item: T } | { found: false; result: object };

/**
 * Finds one player by name, as fans type it: the full name, the surname, or part of it ("player2").
 * An exact full name or surname wins; otherwise a single partial match. Several matches → ask
 * which one (the LLM shows the list); none → not found.
 */
function findByName<T extends { name: string }>(items: readonly T[], query: string): NameMatch<T> {
  const wanted = normalise(query);
  const unique = (list: readonly T[]) => [...new Map(list.map((i) => [i.name, i])).values()];
  if (wanted.length === 0) return { found: false, result: { found: false, searched: query } };
  const exact = unique(
    items.filter(
      (i) => normalise(i.name) === wanted || normalise(i.name).split(" ").at(-1) === wanted,
    ),
  );
  const partial =
    exact.length > 0 ? exact : unique(items.filter((i) => normalise(i.name).includes(wanted)));
  if (partial.length === 1) return { found: true, item: partial[0]! };
  if (partial.length > 1) {
    return {
      found: false,
      result: { found: false, searched: query, ambiguous: partial.map((i) => i.name).slice(0, 5) },
    };
  }
  return { found: false, result: { found: false, searched: query } };
}

const limit = (max: number, fallback: number) => z.number().int().min(1).max(max).default(fallback);
const inningsArg = z.union([z.literal(1), z.literal(2)]);

// ---------------------------------------------------------------------------------------------
// The tools

function getScore(data: AskData) {
  const sb = data.scoreboard;
  if (data.deliveries.length === 0) {
    return { ...unavailable("The match hasn't started: no balls yet."), status: data.status };
  }
  const first = cardFor(data, 1);
  return {
    available: true,
    status: data.status,
    innings: sb.innings,
    battingTeam: teamName(data, sb.battingTeam),
    bowlingTeam: teamName(data, sb.bowlingTeam),
    score: `${sb.runs}/${sb.wickets}`,
    runs: sb.runs,
    wickets: sb.wickets,
    overs: sb.overs,
    runRate: sb.runRate,
    batters: sb.batters.map((b) => ({
      name: b.name,
      runs: b.runs,
      balls: b.balls,
      onStrike: b.onStrike,
    })),
    bowler: sb.bowler
      ? {
          name: sb.bowler.name,
          figures: `${sb.bowler.wickets}/${sb.bowler.runs}`,
          overs: sb.bowler.overs,
        }
      : null,
    target: sb.target,
    runsNeeded: sb.runsNeeded,
    ballsLeft: sb.ballsLeft,
    result: sb.result,
    firstInnings:
      sb.innings === 2 && first
        ? {
            team: teamName(data, first.battingTeam),
            score: `${first.runs}/${first.wickets}`,
            overs: first.overs,
          }
        : null,
  };
}

function battersOf(data: AskData) {
  return data.scoreboard.cards.flatMap((card) =>
    card.batters.map((b) => ({
      ...b,
      team: teamName(data, card.battingTeam),
      innings: card.innings,
    })),
  );
}

function bowlersOf(data: AskData) {
  return data.scoreboard.cards.flatMap((card) =>
    card.bowlers.map((b) => ({
      ...b,
      team: teamName(data, card.bowlingTeam),
      innings: card.innings,
    })),
  );
}

function batterLine(b: ReturnType<typeof battersOf>[number]) {
  return {
    name: b.name,
    team: b.team,
    innings: b.innings,
    runs: b.runs,
    balls: b.balls,
    fours: b.fours,
    sixes: b.sixes,
    strikeRate: b.strikeRate,
    status: b.out ? `out, ${b.dismissal}` : "not out",
  };
}

function bowlerLine(b: ReturnType<typeof bowlersOf>[number]) {
  return {
    name: b.name,
    team: b.team,
    innings: b.innings,
    overs: b.overs,
    maidens: b.maidens,
    runs: b.runs,
    wickets: b.wickets,
    figures: `${b.wickets}/${b.runs}`,
    economy: b.economy,
  };
}

function getTopScorers(data: AskData, { n }: { n: number }) {
  if (data.deliveries.length === 0) return unavailable("No balls have been bowled yet.");
  const players = battersOf(data)
    .filter((b) => b.balls > 0 || b.runs > 0)
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
    .slice(0, n)
    .map(batterLine);
  return { available: true, players };
}

function getBatterStats(data: AskData, { name }: { name: string }) {
  const match = findByName(battersOf(data), name);
  if (!match.found) {
    const squad = findByName(
      [...data.names.values()].map((n) => ({ name: n })),
      name,
    );
    // A squad player who hasn't batted yet is a fact too.
    if (squad.found) return { found: true, name: squad.item.name, batted: false };
    return match.result;
  }
  return { found: true, batted: true, ...batterLine(match.item) };
}

function getBowlerFigures(data: AskData, { name }: { name: string }) {
  const match = findByName(bowlersOf(data), name);
  if (!match.found) {
    const squad = findByName(
      [...data.names.values()].map((n) => ({ name: n })),
      name,
    );
    if (squad.found) return { found: true, name: squad.item.name, bowled: false };
    return match.result;
  }
  return { found: true, bowled: true, ...bowlerLine(match.item) };
}

function getTopWicketTakers(data: AskData, { n }: { n: number }) {
  if (data.deliveries.length === 0) return unavailable("No balls have been bowled yet.");
  const players = bowlersOf(data)
    .filter((b) => b.wickets > 0)
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
    .slice(0, n)
    .map(bowlerLine);
  return { available: true, players, note: players.length === 0 ? "No wickets yet." : null };
}

function getOverSummary(data: AskData, { innings, over }: { innings: Innings; over: number }) {
  const index = fromHumanOver(over);
  const balls = data.deliveries.filter((d) => d.innings === innings && d.over === index);
  if (balls.length === 0) {
    return unavailable(`Over ${over} of innings ${innings} hasn't been bowled.`);
  }
  const legal = balls.filter((d) => d.legal).length;
  return {
    available: true,
    innings,
    over,
    bowler: data.names.get(balls[0]!.bowlerId) ?? balls[0]!.bowlerId,
    balls: balls.map((d) => ballChip(d).label),
    runs: balls.reduce((sum, d) => sum + d.totalRuns, 0),
    wickets: balls.filter((d) => d.wicket).length,
    extras: balls.reduce((sum, d) => sum + d.extras.runs, 0),
    complete: legal === BALLS_PER_OVER,
  };
}

function getPartnership(data: AskData, { innings }: { innings?: Innings }) {
  const sb = data.scoreboard;
  const wanted = innings ?? sb.innings;
  const card = cardFor(data, wanted);
  if (!card || data.deliveries.length === 0) {
    return unavailable(`Innings ${wanted} hasn't started yet.`);
  }
  const live = wanted === sb.innings && !card.complete;
  return {
    available: true,
    innings: wanted,
    team: teamName(data, card.battingTeam),
    runs: card.partnership.runs,
    balls: card.partnership.balls,
    batters: live ? sb.batters.map((b) => ({ name: b.name, runs: b.runs, balls: b.balls })) : [],
    current: live,
  };
}

function getExtras(data: AskData, { innings }: { innings?: Innings }) {
  const cards = cardsFor(data, innings);
  if (!Array.isArray(cards)) return cards;
  return {
    available: true,
    innings: cards.map((card) => ({
      innings: card.innings,
      bowlingTeam: teamName(data, card.bowlingTeam),
      ...card.extras,
    })),
  };
}

function getBoundaries(data: AskData, { innings }: { innings?: Innings }) {
  const cards = cardsFor(data, innings);
  if (!Array.isArray(cards)) return cards;
  return {
    available: true,
    innings: cards.map((card) => ({
      innings: card.innings,
      battingTeam: teamName(data, card.battingTeam),
      fours: card.fours,
      sixes: card.sixes,
      byBatter: card.batters
        .filter((b) => b.fours + b.sixes > 0)
        .sort((a, b) => b.fours + b.sixes * 2 - (a.fours + a.sixes * 2))
        .map((b) => ({ name: b.name, fours: b.fours, sixes: b.sixes })),
    })),
  };
}

function getRequiredRate(data: AskData) {
  const sb = data.scoreboard;
  if (sb.innings !== 2 || sb.target === null) {
    return unavailable("There's no chase yet: the first innings is still being played.");
  }
  return {
    available: true,
    battingTeam: teamName(data, sb.battingTeam),
    target: sb.target,
    score: `${sb.runs}/${sb.wickets}`,
    runsNeeded: sb.runsNeeded,
    ballsLeft: sb.ballsLeft,
    oversLeft: sb.ballsLeft === null ? null : formatOvers(sb.ballsLeft),
    requiredRunRate: sb.requiredRunRate,
    currentRunRate: sb.runRate,
    wicketsLeft: WICKETS_PER_INNINGS - sb.wickets,
    result: sb.result,
  };
}

function getRecentBalls(data: AskData, { n }: { n: number }) {
  if (data.deliveries.length === 0) return unavailable("No balls have been bowled yet.");
  const name = (id: string) => data.names.get(id) ?? id;
  return {
    available: true,
    balls: data.deliveries.slice(-n).map((d) => ({
      ball: deliveryLabel(d.over, d.ballInOver, d.legal),
      innings: d.innings,
      bowler: name(d.bowlerId),
      batter: name(d.batterId),
      outcome: ballChip(d).label,
      runs: d.totalRuns,
      wicket: d.wicket ? { how: d.wicket.kind, out: name(d.wicket.playerOutId) } : null,
    })),
  };
}

function getFallOfWickets(data: AskData, { innings }: { innings?: Innings }) {
  const cards = cardsFor(data, innings);
  if (!Array.isArray(cards)) return cards;
  return {
    available: true,
    innings: cards.map((card) => ({
      innings: card.innings,
      battingTeam: teamName(data, card.battingTeam),
      wickets: card.fallOfWickets.map((w) => ({
        wicket: w.wicket,
        score: `${w.runs}/${w.wicket}`,
        overs: w.overs,
        name: w.name,
      })),
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// The registry: what the LLM is shown (name, description, argument schema) and what runs.

interface AskTool<A extends z.ZodType> {
  description: string;
  args: A;
  run: (data: AskData, args: z.infer<A>) => object;
}

function tool<A extends z.ZodType>(definition: AskTool<A>): AskTool<A> {
  return definition;
}

const none = z.object({}).strict();
const optionalInnings = z.object({ innings: inningsArg.optional() }).strict();

export const ASK_TOOLS = {
  getScore: tool({
    description:
      "The live score: batting team, runs/wickets, overs, run rate, batters at the crease, current bowler, target and result.",
    args: none,
    run: (data) => getScore(data),
  }),
  getTopScorers: tool({
    description: "The top n run scorers in this match so far (both teams).",
    args: z.object({ n: limit(11, 3) }).strict(),
    run: getTopScorers,
  }),
  getBatterStats: tool({
    description: "One batter's innings: runs, balls, fours, sixes, strike rate, how they got out.",
    args: z.object({ name: z.string().trim().min(1).max(60) }).strict(),
    run: getBatterStats,
  }),
  getBowlerFigures: tool({
    description: "One bowler's figures: overs, maidens, runs, wickets, economy.",
    args: z.object({ name: z.string().trim().min(1).max(60) }).strict(),
    run: getBowlerFigures,
  }),
  getTopWicketTakers: tool({
    description: "The top n wicket takers in this match so far.",
    args: z.object({ n: limit(11, 3) }).strict(),
    run: getTopWicketTakers,
  }),
  getOverSummary: tool({
    description:
      "What happened in one over: each ball, runs, wickets, the bowler. `over` counts from 1 as fans say it (over 6 = 5.1 to 5.6).",
    args: z.object({ innings: inningsArg, over: z.number().int().min(1).max(50) }).strict(),
    run: getOverSummary,
  }),
  getPartnership: tool({
    description: "The current (or an innings' last) partnership: runs, balls and the two batters.",
    args: optionalInnings,
    run: getPartnership,
  }),
  getExtras: tool({
    description: "Extras conceded (wides, no-balls, byes, leg-byes), per innings.",
    args: optionalInnings,
    run: getExtras,
  }),
  getBoundaries: tool({
    description: "Fours and sixes per innings, and who hit them.",
    args: optionalInnings,
    run: getBoundaries,
  }),
  getRequiredRate: tool({
    description:
      "The chase: target, runs needed, balls left, required and current run rate. Only in innings 2.",
    args: none,
    run: (data) => getRequiredRate(data),
  }),
  getRecentBalls: tool({
    description: "The last n deliveries, newest last: ball number, bowler, batter, outcome.",
    args: z.object({ n: limit(12, 6) }).strict(),
    run: getRecentBalls,
  }),
  getFallOfWickets: tool({
    description: "Fall of wickets per innings: the score and over when each wicket fell, and who.",
    args: optionalInnings,
    run: getFallOfWickets,
  }),
} as const;

export type AskToolName = keyof typeof ASK_TOOLS;
export const ASK_TOOL_NAMES = Object.keys(ASK_TOOLS) as AskToolName[];

export function isAskToolName(name: string): name is AskToolName {
  return Object.hasOwn(ASK_TOOLS, name);
}

/** The tool picked or its arguments are invalid: the caller retries or refuses. */
export class AskToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AskToolError";
  }
}

export interface AskToolResult {
  tool: AskToolName;
  args: object;
  result: object;
}

/** Validates the LLM's choice and runs the tool. Throws AskToolError for a bad name or args. */
export function runAskTool(name: string, args: unknown, data: AskData): AskToolResult {
  if (!isAskToolName(name)) throw new AskToolError(`Unknown tool: ${name}`);
  const definition = ASK_TOOLS[name] as AskTool<z.ZodType>;
  const parsed = definition.args.safeParse(args ?? {});
  if (!parsed.success) {
    throw new AskToolError(`Bad arguments for ${name}: ${z.prettifyError(parsed.error)}`);
  }
  return { tool: name, args: parsed.data as object, result: definition.run(data, parsed.data) };
}

/** The tool list as the LLM is shown it (Phase 23 builds the prompt from this). */
export function askToolCatalogue(): Array<{
  name: AskToolName;
  description: string;
  args: object;
}> {
  return ASK_TOOL_NAMES.map((name) => ({
    name,
    description: ASK_TOOLS[name].description,
    args: z.toJSONSchema(ASK_TOOLS[name].args, { io: "input" }) as object,
  }));
}
