import { describe, expect, it } from "vitest";
import { AWAY, HOME, playScript } from "@/shared/__fixtures__/innings";
import type { Delivery } from "@/shared/types";
import type { MatchDoc } from "@/server/services/matches";
import {
  ASK_TOOL_NAMES,
  askData,
  askToolCatalogue,
  AskToolError,
  runAskTool,
  type AskData,
} from "./ask-tools";

const match: MatchDoc = {
  _id: "m1",
  title: "Monsoon Kings vs Desert Hawks",
  teamA: HOME,
  teamB: AWAY,
  format: "T20",
  oversPerInnings: 1,
  status: "live",
  cycle: 1,
  currentInnings: 2,
  lastSeq: 0,
  createdAt: new Date(),
};

// Innings 1 (MNK): 1, 4, MNKPlayer2 bowled, 6, wide, 0, 2 → 14/1 in 1.0.
const innings1 = playScript("1 4 W 6 wd 0 2", { matchId: "m1" });
// Innings 2 (DHK, target 15): 4, no-ball, 1 leg-bye, DHKPlayer2 caught, 1 → 7/1 in 0.4.
const innings2 = playScript("4 nb lb1 C 1", {
  matchId: "m1",
  innings: 2,
  batting: AWAY,
  bowling: HOME,
  startSeq: innings1.length + 1,
});
const chase = askData(match, [...innings1, ...innings2]);
const firstInningsOnly = askData({ ...match, currentInnings: 1 }, innings1.slice(0, 3));
const notStarted = askData({ ...match, status: "upcoming" }, []);

const run = (name: string, args: object = {}, data: AskData = chase) =>
  runAskTool(name, args, data).result as Record<string, unknown>;

describe("askData", () => {
  it("uses only the match's current cycle", () => {
    const oldCycle: Delivery[] = playScript("6 6 6", { matchId: "m1", cycle: 1 }).map((d) => ({
      ...d,
      seq: d.seq + 100,
    }));
    const data = askData({ ...match, cycle: 2 }, [
      ...oldCycle,
      ...playScript("1", { matchId: "m1", cycle: 2, batting: AWAY, bowling: HOME, startSeq: 200 }),
    ]);
    expect(data.deliveries.map((d) => d.cycle)).toEqual([2]);
    expect(run("getScore", {}, data)).toMatchObject({ score: "1/0", battingTeam: "Desert Hawks" });
  });
});

describe("Ask tools (§8 M6 b)", () => {
  it("getScore: the live score, the chase and the first innings", () => {
    expect(run("getScore")).toMatchObject({
      available: true,
      innings: 2,
      battingTeam: "Desert Hawks",
      bowlingTeam: "Monsoon Kings",
      score: "7/1",
      overs: "0.4",
      runRate: 10.5,
      target: 15,
      runsNeeded: 8,
      ballsLeft: 2,
      bowler: { name: "M. MNKPlayer7", figures: "1/6", overs: "0.4" },
      firstInnings: { team: "Monsoon Kings", score: "14/1", overs: "1.0" },
    });
    expect((run("getScore").batters as unknown[]).length).toBe(2);
  });

  it("getScore before the first ball says so", () => {
    expect(run("getScore", {}, notStarted)).toMatchObject({ available: false, status: "upcoming" });
  });

  it("getTopScorers: most runs first, fewer balls breaking a tie", () => {
    const players = run("getTopScorers", { n: 3 }).players as Array<Record<string, unknown>>;
    expect(players.map((p) => [p.name, p.runs, p.balls])).toEqual([
      ["M. MNKPlayer3", 8, 3],
      ["M. MNKPlayer2", 4, 2],
      ["D. DHKPlayer1", 4, 3],
    ]);
    expect(players[1]).toMatchObject({ status: "out, b DHKPlayer7", fours: 1 });
    expect(run("getTopScorers").players).toHaveLength(3); // n defaults to 3
  });

  it("getBatterStats: by full name, surname or part; ambiguous and unknown names", () => {
    expect(run("getBatterStats", { name: "m. mnkplayer3" })).toMatchObject({
      found: true,
      runs: 8,
      sixes: 1,
      strikeRate: 266.7,
      status: "not out",
    });
    expect(run("getBatterStats", { name: "MNKPlayer2" })).toMatchObject({ found: true, runs: 4 });
    expect(run("getBatterStats", { name: "player3" })).toEqual({
      found: false,
      searched: "player3",
      ambiguous: ["M. MNKPlayer3", "D. DHKPlayer3"],
    });
    expect(run("getBatterStats", { name: "Sachin" })).toEqual({ found: false, searched: "Sachin" });
    // In the squad but hasn't batted yet: a fact, not "not found".
    expect(run("getBatterStats", { name: "MNKPlayer9" })).toEqual({
      found: true,
      name: "M. MNKPlayer9",
      batted: false,
    });
  });

  it("getBowlerFigures: leg-byes aren't charged to the bowler, no-balls are", () => {
    expect(run("getBowlerFigures", { name: "MNKPlayer7" })).toMatchObject({
      found: true,
      overs: "0.4",
      runs: 6,
      wickets: 1,
      figures: "1/6",
      economy: 9,
    });
    expect(run("getBowlerFigures", { name: "MNKPlayer1" })).toMatchObject({ bowled: false });
  });

  it("getTopWicketTakers: most wickets, then fewest runs", () => {
    const players = run("getTopWicketTakers", { n: 5 }).players as Array<Record<string, unknown>>;
    expect(players.map((p) => p.figures)).toEqual(["1/6", "1/14"]);
    expect(run("getTopWicketTakers", {}, notStarted)).toMatchObject({ available: false });
    expect(run("getTopWicketTakers", {}, askData(match, innings1.slice(0, 2)))).toMatchObject({
      players: [],
      note: "No wickets yet.",
    });
  });

  it("getOverSummary: over numbers as fans say them; unbowled overs", () => {
    expect(run("getOverSummary", { innings: 1, over: 1 })).toEqual({
      available: true,
      innings: 1,
      over: 1,
      bowler: "D. DHKPlayer7",
      balls: ["1", "4", "W", "6", "wd", "0", "2"],
      runs: 14,
      wickets: 1,
      extras: 1,
      complete: true,
    });
    expect(run("getOverSummary", { innings: 2, over: 1 })).toMatchObject({
      complete: false,
      runs: 7,
    });
    expect(run("getOverSummary", { innings: 2, over: 2 })).toMatchObject({ available: false });
  });

  it("getPartnership: the current stand with both batters", () => {
    expect(run("getPartnership")).toMatchObject({
      innings: 2,
      runs: 1,
      balls: 1,
      current: true,
      batters: [{ name: "D. DHKPlayer1" }, { name: "D. DHKPlayer3" }],
    });
    expect(run("getPartnership", { innings: 1 })).toMatchObject({ current: false, batters: [] });
    expect(run("getPartnership", { innings: 2 }, firstInningsOnly)).toMatchObject({
      available: false,
    });
  });

  it("getExtras and getBoundaries, per innings or all", () => {
    expect(run("getExtras")).toEqual({
      available: true,
      innings: [
        {
          innings: 1,
          bowlingTeam: "Desert Hawks",
          wides: 1,
          noballs: 0,
          byes: 0,
          legbyes: 0,
          total: 1,
        },
        {
          innings: 2,
          bowlingTeam: "Monsoon Kings",
          wides: 0,
          noballs: 1,
          byes: 0,
          legbyes: 1,
          total: 2,
        },
      ],
    });
    expect(run("getBoundaries", { innings: 1 })).toEqual({
      available: true,
      innings: [
        {
          innings: 1,
          battingTeam: "Monsoon Kings",
          fours: 1,
          sixes: 1,
          byBatter: [
            { name: "M. MNKPlayer3", fours: 0, sixes: 1 },
            { name: "M. MNKPlayer2", fours: 1, sixes: 0 },
          ],
        },
      ],
    });
    expect(run("getExtras", { innings: 2 }, firstInningsOnly)).toMatchObject({ available: false });
  });

  it("getRequiredRate: the chase in innings 2 only", () => {
    expect(run("getRequiredRate")).toEqual({
      available: true,
      battingTeam: "Desert Hawks",
      target: 15,
      score: "7/1",
      runsNeeded: 8,
      ballsLeft: 2,
      oversLeft: "0.2",
      requiredRunRate: 24,
      currentRunRate: 10.5,
      wicketsLeft: 9,
      result: null,
    });
    expect(run("getRequiredRate", {}, firstInningsOnly)).toMatchObject({ available: false });
  });

  it("getRecentBalls: newest last; a no-ball keeps the next ball's number", () => {
    const balls = run("getRecentBalls", { n: 4 }).balls as Array<Record<string, unknown>>;
    expect(balls.map((b) => [b.ball, b.outcome])).toEqual([
      ["0.2", "nb"],
      ["0.2", "1lb"],
      ["0.3", "W"],
      ["0.4", "1"],
    ]);
    expect(balls[2]).toMatchObject({ wicket: { how: "caught", out: "D. DHKPlayer2" } });
    expect(run("getRecentBalls").balls).toHaveLength(6);
  });

  it("getFallOfWickets: score and over at each wicket", () => {
    expect(run("getFallOfWickets")).toMatchObject({
      innings: [
        { innings: 1, wickets: [{ wicket: 1, score: "5/1", overs: "0.3", name: "M. MNKPlayer2" }] },
        { innings: 2, wickets: [{ wicket: 1, score: "6/1", overs: "0.3", name: "D. DHKPlayer2" }] },
      ],
    });
  });
});

describe("runAskTool", () => {
  it("refuses an unknown tool and bad arguments", () => {
    expect(() => runAskTool("getWeather", {}, chase)).toThrow(AskToolError);
    expect(() => runAskTool("__proto__", {}, chase)).toThrow(AskToolError);
    expect(() => runAskTool("getTopScorers", { n: 50 }, chase)).toThrow(AskToolError);
    expect(() => runAskTool("getOverSummary", { innings: 3, over: 1 }, chase)).toThrow(
      AskToolError,
    );
    expect(() => runAskTool("getScore", { sneaky: true }, chase)).toThrow(AskToolError);
    expect(() => runAskTool("getBatterStats", { name: "  " }, chase)).toThrow(AskToolError);
  });

  it("every tool runs on a match with no balls without throwing", () => {
    const args: Record<string, object> = {
      getBatterStats: { name: "x" },
      getBowlerFigures: { name: "x" },
      getOverSummary: { innings: 1, over: 1 },
    };
    for (const name of ASK_TOOL_NAMES) {
      expect(() => runAskTool(name, args[name] ?? {}, notStarted)).not.toThrow();
    }
  });

  it("the catalogue lists all 12 tools of §8 M6 b with JSON Schema arguments", () => {
    const catalogue = askToolCatalogue();
    expect(catalogue.map((t) => t.name)).toEqual([
      "getScore",
      "getTopScorers",
      "getBatterStats",
      "getBowlerFigures",
      "getTopWicketTakers",
      "getOverSummary",
      "getPartnership",
      "getExtras",
      "getBoundaries",
      "getRequiredRate",
      "getRecentBalls",
      "getFallOfWickets",
    ]);
    expect(catalogue.find((t) => t.name === "getOverSummary")?.args).toMatchObject({
      type: "object",
      required: ["innings", "over"],
    });
  });
});
