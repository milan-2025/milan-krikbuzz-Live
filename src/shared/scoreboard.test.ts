import { describe, expect, it } from "vitest";
import { AWAY, HOME, playScript } from "./__fixtures__/innings";
import { computeScoreboard, strikeRate, surname, toSnapshot } from "./scoreboard";

const context = { battingFirst: HOME, bowlingFirst: AWAY };
const oneOverMatch = { ...context, oversPerInnings: 1 };
const score = (script: string) => computeScoreboard(playScript(script), context);
const labels = (chips: { label: string }[]) => chips.map((chip) => chip.label);
const batter = (sb: ReturnType<typeof score>, id: string) =>
  sb.cards.at(-1)?.batters.find((line) => line.id === id);

describe("computeScoreboard: basics", () => {
  it("starts empty, with the first team batting", () => {
    const sb = computeScoreboard([], context);
    expect(sb).toMatchObject({
      cycle: 0,
      innings: 1,
      battingTeam: "MNK",
      bowlingTeam: "DHK",
      runs: 0,
      wickets: 0,
      overs: "0.0",
      runRate: 0,
      batters: [],
      bowler: null,
      target: null,
      inningsComplete: false,
      matchComplete: false,
      lastSeq: 0,
    });
  });

  it("adds runs, overs, run rate, boundaries and batter figures", () => {
    // mnk1 takes a single, then mnk2 faces the rest of the over.
    const sb = score("1 4 0 6 2 1");
    expect(sb).toMatchObject({ runs: 14, wickets: 0, overs: "1.0", runRate: 14, lastSeq: 6 });
    expect(sb.cards[0]).toMatchObject({ fours: 1, sixes: 1 });
    expect(batter(sb, "mnk1")).toMatchObject({ runs: 1, balls: 1, strikeRate: 100 });
    expect(batter(sb, "mnk2")).toMatchObject({
      runs: 13,
      balls: 5,
      fours: 1,
      sixes: 1,
      strikeRate: 260,
    });
    expect(sb.bowler).toMatchObject({
      id: "dhk7",
      overs: "1.0",
      runs: 14,
      wickets: 0,
      maidens: 0,
      economy: 14,
    });
  });

  it("keeps the striker for a single off the last ball, swaps after a dot", () => {
    expect(score("0 0 0 0 0 1").batters.map((b) => [b.id, b.onStrike])).toEqual([
      ["mnk1", true],
      ["mnk2", false],
    ]);
    expect(score("0 0 0 0 0 0").batters.map((b) => [b.id, b.onStrike])).toEqual([
      ["mnk2", true],
      ["mnk1", false],
    ]);
  });

  it("shows the current over, its number, the last 6 balls and the new bowler", () => {
    const sb = score("1 2 3 0 0 0 4 6");
    expect(sb.thisOver).toEqual({ over: 1, balls: expect.any(Array) });
    expect(labels(sb.thisOver.balls)).toEqual(["4", "6"]);
    expect(sb.thisOver.balls.map((chip) => chip.kind)).toEqual(["four", "six"]);
    expect(labels(sb.lastSix)).toEqual(["3", "0", "0", "0", "4", "6"]);
    expect(sb.bowler?.id).toBe("dhk8");
    expect(sb.cards[0]?.bowlers.map((b) => b.id)).toEqual(["dhk7", "dhk8"]);
  });

  it("gives the small snapshot used on ball messages", () => {
    expect(toSnapshot(score("1 4 0 6 2 1 1"))).toEqual({
      runs: 15,
      wickets: 0,
      overs: "1.1",
      runRate: 12.86,
    });
  });
});

describe("computeScoreboard: extras", () => {
  it("wides and no-balls add runs but not balls", () => {
    const sb = score("wd 1 nb4 0 0 0 0 0");
    expect(sb).toMatchObject({ runs: 7, legalBalls: 6, overs: "1.0" });
    expect(sb.cards[0]?.extras).toEqual({ wides: 1, noballs: 1, byes: 0, legbyes: 0, total: 2 });
    expect(labels(sb.thisOver.balls)).toEqual(["wd", "1", "5nb", "0", "0", "0", "0", "0"]);
  });

  it("a wide is not a ball faced; a no-ball is, and its runs off the bat count", () => {
    const sb = score("wd 1 nb4 0 0 0 0 0");
    expect(batter(sb, "mnk1")).toMatchObject({ runs: 1, balls: 1 });
    expect(batter(sb, "mnk2")).toMatchObject({ runs: 4, balls: 6, fours: 1 });
  });

  it("wides and no-balls are charged to the bowler", () => {
    expect(score("wd 1 nb4 0 0 0 0 0").bowler).toMatchObject({
      runs: 7,
      legalBalls: 6,
      overs: "1.0",
    });
  });

  it("byes and leg-byes count for the team, not the batter or bowler, and keep a maiden", () => {
    const sb = score("b2 lb1 0 0 0 0");
    expect(sb.runs).toBe(3);
    expect(sb.cards[0]?.extras).toMatchObject({ byes: 2, legbyes: 1, total: 3 });
    expect(batter(sb, "mnk1")).toMatchObject({ runs: 0, balls: 2 });
    expect(sb.bowler).toMatchObject({ runs: 0, maidens: 1 });
    expect(labels(sb.thisOver.balls)).toEqual(["2b", "1lb", "0", "0", "0", "0"]);
  });

  it("a wide spoils a maiden, even as the over's first delivery", () => {
    expect(score("wd 0 0 0 0 0 0").bowler).toMatchObject({ runs: 1, maidens: 0 });
    expect(score("0 0 0 0 0 0").bowler).toMatchObject({ runs: 0, maidens: 1 });
  });

  it("a wide worth more than one shows its value", () => {
    const sb = score("3wd");
    expect(sb.runs).toBe(3);
    expect(labels(sb.thisOver.balls)).toEqual(["3wd"]);
  });
});

describe("computeScoreboard: wickets", () => {
  it("records dismissals, fall of wickets and the last wicket", () => {
    // mnk1 single → mnk2 bowled; mnk3 dot, caught; mnk4 four, lbw on the last ball.
    const sb = score("1 W 0 C 4 L");
    expect(sb).toMatchObject({ runs: 5, wickets: 3, overs: "1.0" });
    expect(sb.cards[0]?.fallOfWickets).toEqual([
      { wicket: 1, runs: 1, overs: "0.2", playerId: "mnk2", name: "M. MNKPlayer2" },
      { wicket: 2, runs: 1, overs: "0.4", playerId: "mnk3", name: "M. MNKPlayer3" },
      { wicket: 3, runs: 5, overs: "1.0", playerId: "mnk4", name: "M. MNKPlayer4" },
    ]);
    expect(batter(sb, "mnk2")?.dismissal).toBe("b DHKPlayer7");
    expect(batter(sb, "mnk3")?.dismissal).toBe("c DHKPlayer2 b DHKPlayer7");
    expect(batter(sb, "mnk4")?.dismissal).toBe("lbw b DHKPlayer7");
    expect(sb.lastWicket).toMatchObject({
      playerId: "mnk4",
      batterRuns: 4,
      batterBalls: 2,
      dismissal: "lbw b DHKPlayer7",
    });
    expect(sb.bowler?.wickets).toBe(3);
    expect(labels(sb.thisOver.balls)).toEqual(["1", "W", "0", "W", "4", "W"]);
  });

  it("only lists batters who are not out at the crease", () => {
    const sb = score("1 W 0 C 4 L");
    expect(sb.batters.map((b) => [b.id, b.onStrike])).toEqual([["mnk1", true]]);
  });

  it("resets the partnership after a wicket", () => {
    const sb = score("4 1 W 2 1");
    expect(sb.partnership).toEqual({ runs: 3, balls: 2 });
  });

  it("a run out is not credited to the bowler, and its runs still count", () => {
    const sb = score("ro1");
    expect(sb).toMatchObject({ runs: 1, wickets: 1 });
    expect(batter(sb, "mnk1")).toMatchObject({
      runs: 1,
      out: true,
      dismissal: "run out (DHKPlayer2)",
    });
    expect(sb.bowler?.wickets).toBe(0);
  });

  it("a non-striker can be run out", () => {
    const sb = score("rons");
    expect(batter(sb, "mnk2")).toMatchObject({ out: true, balls: 0 });
    expect(sb.batters.map((b) => b.id)).toEqual(["mnk1"]);
  });

  it("stumped off a wide: a wicket and a run, but no ball", () => {
    const sb = score("wdst");
    expect(sb).toMatchObject({ runs: 1, wickets: 1, legalBalls: 0, overs: "0.0" });
    expect(batter(sb, "mnk1")).toMatchObject({ balls: 0, dismissal: "st DHKPlayer2 b DHKPlayer7" });
    expect(sb.bowler?.wickets).toBe(1);
  });

  it("caught and bowled", () => {
    expect(batter(score("Cb"), "mnk1")?.dismissal).toBe("c & b DHKPlayer7");
  });

  it("all out ends the innings and sets the target", () => {
    const sb = score("W W W W W W W W W W");
    expect(sb).toMatchObject({ wickets: 10, overs: "1.4", inningsComplete: true, target: 1 });
    // The 6th wicket fell on the over's last ball, so the ends changed before mnk8 came in.
    expect(sb.batters.map((b) => b.id)).toEqual(["mnk8"]);
  });
});

describe("computeScoreboard: innings and chase", () => {
  const innings1 = playScript("4 4 1 0 0 2"); // 11 runs off the only over
  const chase = (script: string) =>
    computeScoreboard(
      [
        ...innings1,
        ...playScript(script, { innings: 2, startSeq: 7, batting: AWAY, bowling: HOME }),
      ],
      oneOverMatch,
    );

  it("innings 1 is complete when the overs run out", () => {
    const sb = computeScoreboard(innings1, oneOverMatch);
    expect(sb).toMatchObject({ innings: 1, inningsComplete: true, target: 12, runsNeeded: null });
    expect(sb.cards).toHaveLength(1);
  });

  it("a full 20 overs ends innings 1 at 20.0", () => {
    const sb = score(Array(120).fill("0").join(" "));
    expect(sb).toMatchObject({ overs: "20.0", inningsComplete: true, target: 1 });
    expect(sb.cards[0]?.bowlers).toHaveLength(5);
  });

  it("tracks the chase: runs needed, balls left and required rate", () => {
    const sb = chase("6 1");
    expect(sb).toMatchObject({
      innings: 2,
      battingTeam: "DHK",
      bowlingTeam: "MNK",
      runs: 7,
      target: 12,
      runsNeeded: 5,
      ballsLeft: 4,
      requiredRunRate: 7.5,
      matchComplete: false,
      result: null,
    });
    expect(sb.cards.map((card) => card.runs)).toEqual([11, 7]);
  });

  it("the chase ends as soon as the target is reached", () => {
    const sb = chase("6 6");
    expect(sb).toMatchObject({
      runsNeeded: 0,
      requiredRunRate: null,
      inningsComplete: true,
      matchComplete: true,
      result: "Desert Hawks won by 10 wickets",
    });
  });

  it("the team batting first wins when the chase falls short", () => {
    expect(chase("1 1 1 1 1 1").result).toBe("Monsoon Kings won by 5 runs");
    expect(chase("6 2 1 1 0 0").result).toBe("Monsoon Kings won by 1 run");
  });

  it("scores level is a tie", () => {
    expect(chase("6 4 1 0 0 0").result).toBe("Match tied");
  });

  it("a one-wicket win is singular", () => {
    const sb = computeScoreboard(
      [
        ...playScript(`6 6 6 6 6 6 ${Array(12).fill("0").join(" ")}`), // 36 off 3 overs
        ...playScript("W W W W W W W W W 6 6 6 6 6 6 6", {
          innings: 2,
          startSeq: 19,
          batting: AWAY,
          bowling: HOME,
        }),
      ],
      { ...context, oversPerInnings: 3 },
    );
    expect(sb.result).toBe("Desert Hawks won by 1 wicket");
  });
});

describe("computeScoreboard: input handling", () => {
  it("uses only the latest cycle and ignores input order", () => {
    const oldCycle = playScript("6 6 6", { cycle: 1 });
    const newCycle = playScript("1 1", { cycle: 2, startSeq: 4 });
    const sb = computeScoreboard([...newCycle].reverse().concat(oldCycle), context);
    expect(sb).toMatchObject({ cycle: 2, runs: 2, overs: "0.2", lastSeq: 5 });
  });
});

describe("helpers", () => {
  it("strikeRate is 1 decimal", () => {
    expect(strikeRate(45, 32)).toBe(140.6);
    expect(strikeRate(28, 19)).toBe(147.4);
    expect(strikeRate(0, 0)).toBe(0);
  });

  it("surname takes the last word", () => {
    expect(surname("J. Mehra")).toBe("Mehra");
    expect(surname("Mehra")).toBe("Mehra");
  });
});

describe("computeScoreboard: explicit cycle", () => {
  it("shows an empty new cycle instead of the previous one", () => {
    const sb = computeScoreboard(playScript("6 6", { cycle: 1 }), { ...context, cycle: 2 });
    expect(sb).toMatchObject({ cycle: 2, runs: 0, lastSeq: 0 });
  });
});
