import { describe, expect, it } from "vitest";
import { computeScoreboard } from "@/shared/scoreboard";
import type { Delivery, Team } from "@/shared/types";
import {
  guessResult,
  lockHint,
  medal,
  questionFor,
  readGuesses,
  resultLine,
  withGuess,
} from "./predict";

const team = (shortName: string): Team => ({
  name: shortName,
  shortName,
  players: Array.from({ length: 11 }, (_, i) => ({
    id: `${shortName}${i + 1}`,
    name: `${shortName} ${i + 1}`,
    role: "batter" as const,
  })),
});
const A = team("AAA");
const B = team("BBB");
const OVERS = 2;

/** `runs` per legal ball, bowled in order from the start of innings 1. */
function innings1(runs: number[], extra: Partial<Delivery> = {}): Delivery[] {
  return runs.map((r, i) => ({
    matchId: "m",
    seq: i + 1,
    cycle: 1,
    innings: 1,
    over: Math.floor(i / 6),
    ballInOver: (i % 6) + 1,
    legal: true,
    battingTeam: "AAA",
    bowlingTeam: "BBB",
    batterId: "AAA1",
    nonStrikerId: "AAA2",
    bowlerId: "BBB11",
    runsBat: r,
    extras: { type: null, runs: 0 },
    totalRuns: r,
    wicket: null,
    isFour: r === 4,
    isSix: r === 6,
    createdAt: new Date(0).toISOString(),
    ...extra,
  }));
}
const board = (balls: Delivery[], oversPerInnings = OVERS) =>
  computeScoreboard(balls, { battingFirst: A, bowlingFirst: B, oversPerInnings, cycle: 1 });

describe("questionFor (the next over that hasn't started)", () => {
  it("over 0 before the first ball, then always the over after the latest ball", () => {
    expect(questionFor([], board([]), "live", OVERS)).toEqual({
      kind: "open",
      innings: 1,
      over: 0,
    });
    const twoBalls = innings1([1, 1]);
    expect(questionFor(twoBalls, board(twoBalls), "live", OVERS)).toEqual({
      kind: "open",
      innings: 1,
      over: 1,
    });
  });

  it("no question while the last over is bowled; innings 2's first over at the break", () => {
    const into2nd = innings1([1, 1, 1, 1, 1, 1, 1]);
    expect(questionFor(into2nd, board(into2nd), "live", OVERS)).toEqual({
      kind: "none",
      reason: "last_over",
    });
    const done = innings1(Array(12).fill(1));
    expect(questionFor(done, board(done), "innings_break", OVERS)).toEqual({
      kind: "open",
      innings: 2,
      over: 0,
    });
  });

  it("nothing to ask once the match is over", () => {
    expect(questionFor([], board([]), "completed", OVERS)).toEqual({
      kind: "none",
      reason: "match_over",
    });
  });

  it("lock hints use the over number fans see", () => {
    expect(lockHint({ kind: "open", innings: 1, over: 5 })).toBe("Locks when over 6 starts");
    expect(lockHint({ kind: "open", innings: 2, over: 0 })).toBe(
      "Locks when the second innings starts",
    );
  });
});

describe("guessResult (same rules as the server)", () => {
  it("waits for the 6th legal ball, then scores 10 / 3 / 0", () => {
    const five = innings1([1, 1, 1, 1, 1]);
    expect(guessResult({ innings: 1, over: 0, bucket: "0-5" }, five, board(five))).toEqual({
      kind: "waiting",
    });
    const six = innings1([1, 1, 1, 1, 1, 4]); // 9 runs
    const result = (bucket: "0-5" | "6-10" | "11+") =>
      guessResult({ innings: 1, over: 0, bucket }, six, board(six));
    expect(result("6-10")).toEqual({ kind: "scored", runs: 9, outcome: "correct", points: 10 });
    expect(result("0-5")).toMatchObject({ outcome: "close", points: 3 });
    expect(resultLine(result("6-10"), 0)).toBe("You got 10 points! 🎉");
    expect(resultLine(result("0-5"), 0)).toBe("So close! 3 points.");
  });

  it("counts extras in the over's runs", () => {
    const wide = innings1([0], {
      legal: false,
      ballInOver: 0,
      extras: { type: "wide", runs: 1 },
      totalRuns: 1,
    });
    const balls = [...wide, ...innings1([0, 0, 0, 0, 0, 5]).map((d) => ({ ...d, seq: d.seq + 1 }))];
    expect(guessResult({ innings: 1, over: 0, bucket: "6-10" }, balls, board(balls))).toMatchObject(
      {
        runs: 6,
        points: 10,
      },
    );
  });

  it("an over never bowled (innings over early) is void", () => {
    const allOut = innings1(Array(10).fill(0), { wicket: null }).map((d, i) => ({
      ...d,
      batterId: `AAA${i + 1}`,
      wicket: { kind: "bowled" as const, playerOutId: `AAA${i + 1}` },
    }));
    const b = board(allOut, 3); // all out in over 1 of 3: over 2 is never bowled
    expect(b.inningsComplete).toBe(true);
    expect(guessResult({ innings: 1, over: 1, bucket: "0-5" }, allOut, b)).toMatchObject({
      kind: "scored",
      runs: 0,
      points: 10,
    });
    const never = guessResult({ innings: 1, over: 2, bucket: "0-5" }, allOut, b);
    expect(never).toEqual({ kind: "void" });
    expect(resultLine(never, 2)).toBe("Over 3 wasn't bowled. No points this time.");
  });
});

describe("saved guesses", () => {
  it("newest first, one per over, a known bucket is never replaced by an unknown one", () => {
    let list = withGuess([], { cycle: 1, innings: 1, over: 2, bucket: "6-10" });
    list = withGuess(list, { cycle: 1, innings: 1, over: 3, bucket: "0-5" });
    list = withGuess(list, { cycle: 1, innings: 1, over: 2, bucket: null });
    expect(list).toEqual([
      { cycle: 1, innings: 1, over: 2, bucket: "6-10" },
      { cycle: 1, innings: 1, over: 3, bucket: "0-5" },
    ]);
  });

  it("ignores broken storage", () => {
    expect(readGuesses("{nope")).toEqual([]);
    expect(readGuesses(JSON.stringify([{ cycle: 1, innings: 3, over: 1, bucket: "0-5" }]))).toEqual(
      [],
    );
  });

  it("medals for the top 3", () => {
    expect([1, 2, 3, 4].map(medal)).toEqual(["🥇", "🥈", "🥉", null]);
  });
});
