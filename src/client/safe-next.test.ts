import { describe, expect, it } from "vitest";
import { safeNextPath } from "./safe-next";

describe("safeNextPath", () => {
  it("keeps paths on this site", () => {
    expect(safeNextPath("/match/demo")).toBe("/match/demo");
    expect(safeNextPath("/match/demo?tab=chat")).toBe("/match/demo?tab=chat");
    expect(safeNextPath(["/match/demo", "/x"])).toBe("/match/demo");
  });

  it("never sends fans to another site", () => {
    for (const bad of [
      "//evil.com",
      "https://evil.com",
      "/\\evil.com",
      "evil.com",
      "",
      undefined,
    ]) {
      expect(safeNextPath(bad)).toBe("/");
    }
  });
});
