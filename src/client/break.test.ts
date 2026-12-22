import { describe, expect, it } from "vitest";
import { breakLabel, countdown } from "./break";

describe("break timer (decision 10)", () => {
  it("names what comes next", () => {
    expect(breakLabel("innings_break")).toBe("Innings 2 starts in");
    expect(breakLabel("completed")).toBe("Next match starts in");
    expect(breakLabel("live")).toBeNull();
    expect(breakLabel("upcoming")).toBeNull();
  });

  it("counts down in m:ss, rounding up, and stops at zero", () => {
    expect(countdown(60_000)).toBe("1:00");
    expect(countdown(59_001)).toBe("1:00");
    expect(countdown(29_400)).toBe("0:30");
    expect(countdown(1)).toBe("0:01");
    expect(countdown(0)).toBeNull();
    expect(countdown(-5)).toBeNull();
  });
});
