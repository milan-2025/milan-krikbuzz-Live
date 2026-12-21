import { describe, expect, it } from "vitest";
import { battersAfter, endsOver, runsRun, strikeChanges } from "./strike";
import type { Extras } from "./types";

const ball = (
  runsBat: number,
  extras: Extras = { type: null, runs: 0 },
  { ballInOver = 3, legal = extras.type !== "wide" && extras.type !== "noball" } = {},
) => ({
  runsBat,
  extras,
  legal,
  ballInOver,
  isFour: runsBat === 4,
  isSix: runsBat === 6,
  batterId: "s",
  nonStrikerId: "n",
});

describe("runsRun", () => {
  it("counts runs run, not boundaries or penalties", () => {
    expect(runsRun(ball(1))).toBe(1);
    expect(runsRun(ball(3))).toBe(3);
    expect(runsRun(ball(4))).toBe(0);
    expect(runsRun(ball(6))).toBe(0);
    expect(runsRun(ball(0, { type: "wide", runs: 1 }))).toBe(0);
    expect(runsRun(ball(0, { type: "wide", runs: 3 }))).toBe(2);
    expect(runsRun(ball(1, { type: "noball", runs: 1 }))).toBe(1);
    expect(runsRun(ball(4, { type: "noball", runs: 1 }))).toBe(0);
    expect(runsRun(ball(0, { type: "legbye", runs: 1 }))).toBe(1);
    expect(runsRun(ball(0, { type: "bye", runs: 2 }))).toBe(2);
  });
});

describe("strikeChanges", () => {
  it("swaps on an odd number of runs mid-over", () => {
    expect(strikeChanges(ball(1))).toBe(true);
    expect(strikeChanges(ball(2))).toBe(false);
    expect(strikeChanges(ball(0, { type: "legbye", runs: 1 }))).toBe(true);
  });

  it("swaps at the end of the over, and a single off the last ball cancels it", () => {
    expect(strikeChanges(ball(0, undefined, { ballInOver: 6 }))).toBe(true);
    expect(strikeChanges(ball(1, undefined, { ballInOver: 6 }))).toBe(false);
    expect(endsOver(ball(0, undefined, { ballInOver: 6 }))).toBe(true);
  });

  it("a wide never ends the over", () => {
    expect(endsOver(ball(0, { type: "wide", runs: 1 }, { ballInOver: 6, legal: false }))).toBe(
      false,
    );
  });
});

describe("battersAfter", () => {
  it("returns who faces next", () => {
    expect(battersAfter(ball(1))).toEqual({ strikerId: "n", nonStrikerId: "s" });
    expect(battersAfter(ball(4))).toEqual({ strikerId: "s", nonStrikerId: "n" });
  });
});
