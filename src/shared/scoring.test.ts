import { describe, expect, it } from "vitest";
import {
  BUCKET_LABELS,
  bucketForRuns,
  predictionOutcome,
  runsInOver,
  scorePrediction,
} from "./scoring";
import type { Bucket } from "./types";

describe("bucketForRuns", () => {
  it.each([
    [0, "0-5"],
    [5, "0-5"],
    [6, "6-10"],
    [10, "6-10"],
    [11, "11+"],
    [36, "11+"],
  ])("%i runs → %s", (runs, bucket) => {
    expect(bucketForRuns(runs)).toBe(bucket);
  });

  it("rejects impossible run counts", () => {
    expect(() => bucketForRuns(-1)).toThrow(RangeError);
    expect(() => bucketForRuns(2.5)).toThrow(RangeError);
  });
});

describe("runsInOver", () => {
  it("adds totalRuns, extras included", () => {
    // 1, wide (1), 4, no-ball + 2 off the bat (3), leg-bye (1), 0, 0
    const over = [1, 1, 4, 3, 1, 0, 0].map((totalRuns) => ({ totalRuns }));
    expect(runsInOver(over)).toBe(10);
  });

  it("is 0 for an over with no deliveries yet", () => {
    expect(runsInOver([])).toBe(0);
  });
});

describe("scorePrediction", () => {
  // Every guess against a run count from every bucket.
  const cases: Array<[Bucket, number, number]> = [
    ["0-5", 3, 10],
    ["0-5", 8, 3],
    ["0-5", 14, 0],
    ["6-10", 3, 3],
    ["6-10", 8, 10],
    ["6-10", 14, 3],
    ["11+", 3, 0],
    ["11+", 8, 3],
    ["11+", 14, 10],
  ];

  it.each(cases)("guess %s, %i runs → %i points", (guess, runs, points) => {
    expect(scorePrediction(guess, runs)).toBe(points);
  });

  it("uses the bucket edges exactly", () => {
    expect(scorePrediction("0-5", 5)).toBe(10);
    expect(scorePrediction("0-5", 6)).toBe(3);
    expect(scorePrediction("6-10", 10)).toBe(10);
    expect(scorePrediction("6-10", 11)).toBe(3);
  });

  it("treats 0-5 and 11+ as not adjacent", () => {
    expect(predictionOutcome("0-5", 11)).toBe("miss");
    expect(predictionOutcome("11+", 0)).toBe("miss");
  });

  it("scores a partial last over on the runs so far", () => {
    // Innings ended after 3 balls of the over: 4, 1, W.
    const runs = runsInOver([{ totalRuns: 4 }, { totalRuns: 1 }, { totalRuns: 0 }]);
    expect(scorePrediction("0-5", runs)).toBe(10);
  });
});

describe("BUCKET_LABELS", () => {
  it("has a plain label for every bucket", () => {
    expect(BUCKET_LABELS).toEqual({ "0-5": "0–5", "6-10": "6–10", "11+": "11+" });
  });
});
