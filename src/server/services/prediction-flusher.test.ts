import { describe, expect, it } from "vitest";
import { toDoc } from "./prediction-flusher";

const fields = (over: Record<string, string> = {}) =>
  Object.entries({
    matchId: "demo",
    cycle: "3",
    innings: "2",
    over: "7",
    userId: "u1",
    bucket: "6-10",
    createdAt: "1800000000000",
    ...over,
  }).flat();

describe("toDoc (stream entry → predictions document)", () => {
  it("builds an open, unscored prediction", () => {
    expect(toDoc(fields())).toEqual({
      matchId: "demo",
      cycle: 3,
      innings: 2,
      over: 7,
      userId: "u1",
      bucket: "6-10",
      status: "open",
      points: null,
      createdAt: new Date(1_800_000_000_000),
    });
  });

  it("refuses broken entries", () => {
    expect(toDoc(fields({ bucket: "7-9" }))).toBeNull();
    expect(toDoc(fields({ innings: "3" }))).toBeNull();
    expect(toDoc(fields({ over: "x" }))).toBeNull();
    expect(toDoc(["matchId", "demo"])).toBeNull();
  });
});
