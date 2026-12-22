import { describe, expect, it } from "vitest";
import type { Scoreboard } from "@/shared/scoreboard";
import { cycleOpenMessage, windowMessages } from "./prediction-window";

const board = (inningsComplete = false, matchComplete = false) =>
  ({ inningsComplete, matchComplete }) as Scoreboard;

const base = { innings: 1 as const, over: 4, oversPerInnings: 20 };

describe("windowMessages", () => {
  it("first ball of an over: that over locks and the next one opens", () => {
    expect(windowMessages({ ...base, firstOfOver: true, after: board() })).toEqual([
      { type: "predictions", innings: 1, over: 4, state: "locked" },
      { type: "predictions", innings: 1, over: 5, state: "open" },
    ]);
  });

  it("other balls change nothing", () => {
    expect(windowMessages({ ...base, firstOfOver: false, after: board() })).toEqual([]);
  });

  it("the last over opens nothing after it", () => {
    expect(
      windowMessages({ ...base, over: 19, firstOfOver: true, after: board() }).map((m) => m.state),
    ).toEqual(["locked"]);
  });

  it("innings 1 ends: innings 2's first over opens (even mid-over, e.g. all out)", () => {
    expect(windowMessages({ ...base, firstOfOver: false, after: board(true) })).toEqual([
      { type: "predictions", innings: 2, over: 0, state: "open" },
    ]);
  });

  it("an innings ending on an over's first ball locks it and opens innings 2, not over+1", () => {
    expect(windowMessages({ ...base, firstOfOver: true, after: board(true) })).toEqual([
      { type: "predictions", innings: 1, over: 4, state: "locked" },
      { type: "predictions", innings: 2, over: 0, state: "open" },
    ]);
  });

  it("the match ends: nothing opens", () => {
    expect(
      windowMessages({ ...base, innings: 2, firstOfOver: true, after: board(true, true) }),
    ).toEqual([{ type: "predictions", innings: 2, over: 4, state: "locked" }]);
  });

  it("a new cycle opens innings 1, over 0", () => {
    expect(cycleOpenMessage()).toEqual({ type: "predictions", innings: 1, over: 0, state: "open" });
  });
});
