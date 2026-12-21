import { describe, expect, it } from "vitest";
import { TimeoutError, withTimeout } from "./timeout";

describe("withTimeout", () => {
  it("resolves with the value when the promise is fast enough", async () => {
    await expect(withTimeout(Promise.resolve(42), 100, "fast")).resolves.toBe(42);
  });

  it("rejects with TimeoutError when the promise is too slow", async () => {
    const slow = new Promise((resolve) => setTimeout(resolve, 200));
    await expect(withTimeout(slow, 20, "slow thing")).rejects.toBeInstanceOf(TimeoutError);
  });

  it("passes through the original rejection", async () => {
    await expect(withTimeout(Promise.reject(new Error("nope")), 100, "x")).rejects.toThrow("nope");
  });
});
