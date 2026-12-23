import { describe, expect, it } from "vitest";
import { effectsFor, playMoment } from "./sound";

describe("sound effects (§10: off by default)", () => {
  it("cracks the bat for boundaries and brings in the crowd for sixes and wickets", () => {
    expect(effectsFor("four")).toEqual(["bat"]);
    expect(effectsFor("six")).toEqual(["bat", "cheer"]);
    expect(effectsFor("wicket")).toEqual(["cheer"]);
  });

  it("plays nothing (and never throws) until the fan turns sound on", () => {
    expect(() => playMoment("six")).not.toThrow();
  });
});
