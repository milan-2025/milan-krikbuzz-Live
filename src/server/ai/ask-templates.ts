import type { AskToolResult } from "./ask-tools";

/**
 * The safe template answer (§8 M6 b): built straight from the tool's result, so every number in
 * it is a fact. Used when the AI's answer fails the number guard twice, or there's no time left.
 * English only: it is the fallback, kept short and plain.
 */

type Facts = Record<string, unknown>;
type Player = Facts & { name: string };

const list = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function notFound(r: Facts): string | null {
  if (r.available === false) return String(r.reason);
  if (r.found === false) {
    const ambiguous = r.ambiguous as string[] | undefined;
    return ambiguous?.length
      ? `Which player do you mean: ${list(ambiguous)}?`
      : `I couldn't find a player called "${String(r.searched)}" in this match.`;
  }
  return null;
}

const TEMPLATES: Record<AskToolResult["tool"], (r: Facts) => string> = {
  getScore(r) {
    const parts = [
      `${r.battingTeam} are ${r.score} after ${r.overs} overs (run rate ${r.runRate}).`,
    ];
    if (r.result) parts.push(String(r.result) + ".");
    else if (r.runsNeeded !== null && r.ballsLeft !== null) {
      parts.push(`They need ${r.runsNeeded} from ${plural(Number(r.ballsLeft), "ball")}.`);
    }
    const batters = (r.batters as Array<Player & { runs: number; balls: number }>).map(
      (b) => `${b.name} ${b.runs} (${b.balls})`,
    );
    if (batters.length > 0) parts.push(`At the crease: ${list(batters)}.`);
    return parts.join(" ");
  },
  getTopScorers(r) {
    const players = r.players as Array<Player & { runs: number; balls: number }>;
    if (players.length === 0) return "Nobody has scored yet.";
    return `Top scorers: ${list(players.map((p) => `${p.name} ${p.runs} off ${p.balls}`))}.`;
  },
  getBatterStats(r) {
    if (r.batted === false) return `${r.name} hasn't batted yet.`;
    return `${r.name}: ${r.runs} off ${plural(Number(r.balls), "ball")}, ${plural(Number(r.fours), "four")} and ${plural(Number(r.sixes), "six", "sixes")}, strike rate ${r.strikeRate}, ${r.status}.`;
  },
  getBowlerFigures(r) {
    if (r.bowled === false) return `${r.name} hasn't bowled yet.`;
    return `${r.name}: ${r.figures} in ${r.overs} overs, economy ${r.economy}.`;
  },
  getTopWicketTakers(r) {
    const players = r.players as Array<Player & { figures: string }>;
    if (players.length === 0) return "No wickets have fallen yet.";
    return `Top wicket takers: ${list(players.map((p) => `${p.name} ${p.figures}`))}.`;
  },
  getOverSummary(r) {
    const balls = (r.balls as string[]).join(", ");
    return `Over ${r.over} of innings ${r.innings} (${r.bowler}): ${balls}. ${plural(Number(r.runs), "run")}, ${plural(Number(r.wickets), "wicket")}${r.complete ? "" : ", still going"}.`;
  },
  getPartnership(r) {
    const batters = (r.batters as Player[]).map((b) => b.name);
    const who = batters.length === 2 ? ` between ${list(batters)}` : "";
    return `The ${r.current ? "current" : "last"} partnership${who} is ${plural(Number(r.runs), "run")} off ${plural(Number(r.balls), "ball")}.`;
  },
  getExtras(r) {
    const innings = r.innings as Facts[];
    return innings
      .map(
        (i) =>
          `Innings ${i.innings}: ${i.bowlingTeam} gave away ${plural(Number(i.total), "extra")} (${i.wides} wides, ${i.noballs} no-balls, ${i.byes} byes, ${i.legbyes} leg-byes).`,
      )
      .join(" ");
  },
  getBoundaries(r) {
    const innings = r.innings as Facts[];
    return innings
      .map(
        (i) =>
          `Innings ${i.innings}: ${i.battingTeam} hit ${plural(Number(i.fours), "four")} and ${plural(Number(i.sixes), "six", "sixes")}.`,
      )
      .join(" ");
  },
  getRequiredRate(r) {
    if (r.result) return `${r.result}.`;
    return `${r.battingTeam} need ${r.runsNeeded} from ${plural(Number(r.ballsLeft), "ball")} to reach ${r.target}. Required rate ${r.requiredRunRate}, current rate ${r.currentRunRate}.`;
  },
  getRecentBalls(r) {
    const balls = (r.balls as Facts[]).map((b) => `${b.ball} ${b.outcome}`);
    return `Last ${plural(balls.length, "ball")}: ${balls.join(", ")}.`;
  },
  getFallOfWickets(r) {
    const innings = r.innings as Array<Facts & { wickets: Facts[] }>;
    return innings
      .map((i) =>
        i.wickets.length === 0
          ? `Innings ${i.innings}: no wickets yet.`
          : `Innings ${i.innings}: ${i.wickets.map((w) => `${w.score} (${w.name}, ${w.overs})`).join(", ")}.`,
      )
      .join(" ");
  },
};

export function askTemplate({ tool, result }: AskToolResult): string {
  const facts = result as Facts;
  return notFound(facts) ?? TEMPLATES[tool](facts);
}
