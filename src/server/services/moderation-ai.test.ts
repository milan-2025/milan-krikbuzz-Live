import { afterEach, describe, expect, it } from "vitest";
import { mockProvider, setProvider, type AiProvider } from "@/server/ai/provider";
import { limiter } from "@/server/jobs/queue";
import {
  AI_MODERATION_CONCURRENCY,
  AI_MODERATION_TIMEOUT_MS,
  BLOCKED_MESSAGE,
  moderateChat,
} from "./moderation";

afterEach(() => setProvider(undefined));

const answering = (text: string): AiProvider => ({
  name: "fake",
  modelFor: () => "fake",
  complete: async (r) => ({ text, model: r.model, inputTokens: 0, outputTokens: 0 }),
});

describe("moderateChat: the LLM step (§8 M5 step 2)", () => {
  it("blocks what the AI blocks, with the friendly message", async () => {
    setProvider(mockProvider(0));
    await expect(moderateChat("nice shot mock-block")).resolves.toEqual({
      allowed: false,
      reason: "ai",
      message: BLOCKED_MESSAGE.ai,
    });
    await expect(moderateChat("nice shot")).resolves.toEqual({ allowed: true });
  });

  it("never asks the AI when the local check already blocks", async () => {
    let asked = false;
    setProvider({
      ...answering('{"allowed":true}'),
      complete: async () => {
        asked = true;
        throw new Error("should not be asked");
      },
    });
    await expect(moderateChat("visit www.spam.com")).resolves.toMatchObject({ reason: "link" });
    expect(asked).toBe(false);
  });

  it("fails open to the local result after 1.5 s", async () => {
    setProvider(mockProvider(10_000));
    const started = Date.now();
    await expect(moderateChat("what a match")).resolves.toEqual({ allowed: true });
    const took = Date.now() - started;
    expect(took).toBeGreaterThanOrEqual(AI_MODERATION_TIMEOUT_MS - 50);
    expect(took).toBeLessThan(AI_MODERATION_TIMEOUT_MS + 500);
  });

  it("fails open on an error, a bad answer, or no provider", async () => {
    setProvider({
      ...answering(""),
      complete: async () => {
        throw new Error("503");
      },
    });
    await expect(moderateChat("what a match")).resolves.toEqual({ allowed: true });
    setProvider(answering("not json"));
    await expect(moderateChat("what a match")).resolves.toEqual({ allowed: true });
    setProvider(answering('{"allowed":"nope"}'));
    await expect(moderateChat("what a match")).resolves.toEqual({ allowed: true });
    setProvider(null);
    await expect(moderateChat("what a match")).resolves.toEqual({ allowed: true });
  });

  it("skips the AI when every slot is busy, and frees its slot afterwards", async () => {
    setProvider(mockProvider(0));
    const slots = limiter("moderation", AI_MODERATION_CONCURRENCY);
    const held = Array.from({ length: AI_MODERATION_CONCURRENCY }, () => slots.tryAcquire()!);
    await expect(moderateChat("mock-block")).resolves.toEqual({ allowed: true });
    held.forEach((release) => release());
    await expect(moderateChat("mock-block")).resolves.toMatchObject({ reason: "ai" });
    expect(slots.inUse).toBe(0);
  });
});
