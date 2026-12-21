import { describe, expect, it } from "vitest";
import { computeScoreboard } from "@/shared/scoreboard";
import type { Delivery, PublicMatch, Team } from "@/shared/types";
import { extrasDetail, scorecardTabs } from "./scorecard";

const team = (shortName: string): Team => ({
  name: `${shortName} XI`,
  shortName,
  players: Array.from({ length: 11 }, (_, i) => ({
    id: `${shortName}${i + 1}`,
    name: `${shortName} Player ${i + 1}`,
    role: "batter" as const,
  })),
});

const match = {
  id: "demo",
  title: "Test",
  teamA: team("AAA"),
  teamB: team("BBB"),
  oversPerInnings: 20,
  cycle: 1,
} as unknown as PublicMatch;

let seq = 0;
function ball(over: number, ballInOver: number, extra: Partial<Delivery> = {}): Delivery {
  seq += 1;
  return {
    matchId: "demo",
    seq,
    cycle: 1,
    innings: 1,
    over,
    ballInOver,
    legal: true,
    battingTeam: "AAA",
    bowlingTeam: "BBB",
    batterId: "AAA1",
    nonStrikerId: "AAA2",
    bowlerId: "BBB11",
    runsBat: 1,
    extras: { type: null, runs: 0 },
    totalRuns: 1,
    wicket: null,
    isFour: false,
    isSix: false,
    createdAt: new Date(0).toISOString(),
    ...extra,
  };
}

describe("scorecardTabs", () => {
  it("lists the batting team's players who have not batted yet, in order", () => {
    const board = computeScoreboard(
      [ball(0, 1), ball(0, 2, { batterId: "AAA2", nonStrikerId: "AAA1" })],
      {
        battingFirst: match.teamA,
        bowlingFirst: match.teamB,
        oversPerInnings: 20,
        cycle: 1,
      },
    );
    const [first] = scorecardTabs(match, board);
    expect(first!.label).toBe("AAA innings");
    expect(first!.yetToBatLabel).toBe("Yet to bat");
    expect(first!.card.batters.map((b) => b.id)).toEqual(["AAA1", "AAA2"]);
    expect(first!.yetToBat.map((p) => p.id)).toEqual([
      "AAA3",
      "AAA4",
      "AAA5",
      "AAA6",
      "AAA7",
      "AAA8",
      "AAA9",
      "AAA10",
      "AAA11",
    ]);
  });

  it("says 'Did not bat' once the innings is over", () => {
    const allOut = Array.from({ length: 10 }, (_, i) =>
      ball(0, i + 1, {
        batterId: `AAA${i + 1}`,
        nonStrikerId: "AAA11",
        runsBat: 0,
        totalRuns: 0,
        wicket: { kind: "bowled", playerOutId: `AAA${i + 1}` },
      }),
    );
    const board = computeScoreboard(allOut, {
      battingFirst: match.teamA,
      bowlingFirst: match.teamB,
      oversPerInnings: 20,
      cycle: 1,
    });
    const first = scorecardTabs(match, board).find((t) => t.innings === 1)!;
    expect(first.card.complete).toBe(true);
    expect(first.yetToBatLabel).toBe("Did not bat");
    expect(first.yetToBat).toEqual([]);
  });

  it("is empty before the first ball", () => {
    const board = computeScoreboard([], {
      battingFirst: match.teamA,
      bowlingFirst: match.teamB,
      oversPerInnings: 20,
      cycle: 1,
    });
    expect(scorecardTabs(match, board).every((t) => t.card.batters.length === 0)).toBe(true);
  });
});

describe("extrasDetail", () => {
  it("reads like a printed scorecard", () => {
    expect(extrasDetail({ wides: 4, noballs: 1, byes: 0, legbyes: 2, total: 7 })).toBe(
      "w 4, nb 1, b 0, lb 2",
    );
  });
});
