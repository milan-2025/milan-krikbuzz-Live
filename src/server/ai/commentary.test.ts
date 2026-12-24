import { describe, expect, it } from "vitest";
import type { BallMessage } from "@/shared/types";
import { ballFacts, guardLine, MAX_COMMENTARY_WORDS } from "./commentary";

const ball: BallMessage = {
  type: "ball",
  seq: 14,
  matchId: "m1",
  innings: 1,
  over: 2,
  ballInOver: 3,
  legal: true,
  batter: { id: "b1", name: "R. Batter" },
  bowler: { id: "w1", name: "K. Bowler" },
  runsBat: 4,
  extras: { type: null, runs: 0 },
  totalRuns: 4,
  wicket: null,
  isFour: true,
  isSix: false,
  scoreboard: { runs: 27, wickets: 1, overs: "2.3", runRate: 10.8 },
  createdAt: "2026-12-22T10:00:00.000Z",
};

describe("ballFacts (§8 M6 a: only that ball and the score)", () => {
  it("describes the ball with names, runs, boundary and the score", () => {
    expect(ballFacts(ball)).toEqual({
      delivery: expect.any(String),
      innings: 1,
      bowler: "K. Bowler",
      batter: "R. Batter",
      runsOffTheBat: 4,
      extras: null,
      totalRunsThisBall: 4,
      boundary: "four",
      wicket: null,
      score: "27/1",
      overs: "2.3",
    });
  });

  it("names the batter who is out", () => {
    const out = ballFacts({
      ...ball,
      runsBat: 0,
      totalRuns: 0,
      isFour: false,
      wicket: { kind: "bowled", playerOutId: "b1" } as BallMessage["wicket"],
    });
    expect(out.wicket).toMatchObject({ how: "bowled", out: "R. Batter" });
    expect(out.boundary).toBeNull();
  });
});

describe("guardLine (§14: no numbers that don't come from data)", () => {
  const facts = ballFacts(ball);

  it("keeps a good line, trimming quotes and spaces", () => {
    expect(guardLine('  "FOUR! R. Batter finds the boundary, 27 for 1 now."  ', facts)).toBe(
      "FOUR! R. Batter finds the boundary, 27 for 1 now.",
    );
  });

  it("refuses a number that isn't in the facts", () => {
    expect(guardLine("R. Batter moves to 50 with a FOUR!", facts)).toBeNull();
    // "3" only appears inside "2.3", so an invented "3rd boundary" is refused too.
    expect(guardLine("That's his 3rd boundary today", facts)).toBeNull();
  });

  it("refuses a detail nobody recorded, but knows the players' names", () => {
    expect(guardLine("FOUR! R. Batter drives through the covers.", facts)).toBeNull();
    const cover = { ...ball, batter: { id: "b1", name: "M. Cover" } };
    expect(guardLine("FOUR! M. Cover finds the boundary.", ballFacts(cover))).not.toBeNull();
    const lbw = ballFacts({ ...ball, wicket: { kind: "lbw", playerOutId: "b1" } });
    expect(guardLine("Hit on the pads, and R. Batter is out lbw!", lbw)).not.toBeNull();
  });

  it("refuses more than 20 words, several lines, or nothing", () => {
    const long = Array(MAX_COMMENTARY_WORDS + 1)
      .fill("runs")
      .join(" ");
    expect(guardLine(long, facts)).toBeNull();
    expect(guardLine(Array(MAX_COMMENTARY_WORDS).fill("runs").join(" "), facts)).not.toBeNull();
    expect(guardLine("FOUR!\nWhat a shot.", facts)).toBeNull();
    expect(guardLine("   ", facts)).toBeNull();
  });

  it("refuses a line that talks about its instructions", () => {
    expect(guardLine('FOUR! Two short sentences needed: "FOUR! 27/1."', facts)).toBeNull();
    expect(guardLine("FOUR! No score wording needed here.", facts)).toBeNull();
  });
});
