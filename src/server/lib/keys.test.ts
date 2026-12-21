import { afterEach, describe, expect, it } from "vitest";
import { keys } from "./keys";

describe("keys.matchChannel", () => {
  const saved = process.env.REDIS_CHANNEL_PREFIX;
  afterEach(() => {
    if (saved === undefined) delete process.env.REDIS_CHANNEL_PREFIX;
    else process.env.REDIS_CHANNEL_PREFIX = saved;
  });

  it("is exactly match:<id> by default (§7)", () => {
    delete process.env.REDIS_CHANNEL_PREFIX;
    expect(keys.matchChannel("demo")).toBe("match:demo");
  });

  it("puts the optional prefix in front, so copies on other Redis DBs never hear each other", () => {
    process.env.REDIS_CHANNEL_PREFIX = "contract:";
    expect(keys.matchChannel("demo")).toBe("contract:match:demo");
  });
});
