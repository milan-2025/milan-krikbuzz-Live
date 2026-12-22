import { describe, expect, it } from "vitest";
import { pointsFromScore, tieBreak, TIE_RANGE } from "./leaderboard";
import { parseOverResult } from "./scoring";

const score = (points: number, seq: number) => points * TIE_RANGE + tieBreak(seq);

describe("leaderboard score encoding", () => {
  it("more points always ranks higher, whenever they were scored", () => {
    expect(score(13, 9_000)).toBeGreaterThan(score(10, 1));
  });

  it("equal points: the fan who got there in an earlier over ranks higher", () => {
    expect(score(10, 3)).toBeGreaterThan(score(10, 4));
  });

  it("points read back exactly, even for a long-running demo match", () => {
    for (const [points, seq] of [
      [0, 1],
      [10, 1],
      [987_654, 9_999_998],
      [900_000_000, 5],
    ] as const) {
      expect(pointsFromScore(score(points, seq))).toBe(points);
      expect(Number.isSafeInteger(score(points, seq))).toBe(true);
    }
  });
});

describe("parseOverResult", () => {
  it("reads scored and void results, and nothing else", () => {
    expect(parseOverResult("s:12:7")).toEqual({ kind: "scored", runs: 12, seq: 7 });
    expect(parseOverResult("void")).toEqual({ kind: "void" });
    expect(parseOverResult(null)).toBeNull();
    expect(parseOverResult("s:-1:2")).toBeNull();
  });
});
