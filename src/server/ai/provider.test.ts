import { afterEach, describe, expect, it } from "vitest";
import { metrics } from "@/server/lib/metrics";
import {
  AiNoAnswerError,
  AiUnavailableError,
  complete,
  mockProvider,
  setProvider,
  type AiProvider,
  type CompleteRequest,
  type JsonObjectSchema,
} from "./provider";

const request: CompleteRequest = {
  feature: "test",
  tier: "fast",
  system: "s",
  user: "u",
  maxTokens: 50,
  timeoutMs: 100,
};

function provider(complete: AiProvider["complete"]): AiProvider {
  return { name: "fake", modelFor: (tier) => `fake-${tier}`, complete };
}

afterEach(() => setProvider(undefined));

describe("complete", () => {
  it("passes the tier's model and returns the answer", async () => {
    let model = "";
    setProvider(
      provider(async (r) => {
        model = r.model;
        return { text: "hi", model: r.model, inputTokens: 1, outputTokens: 1 };
      }),
    );
    await expect(complete({ ...request, tier: "smart" })).resolves.toMatchObject({ text: "hi" });
    expect(model).toBe("fake-smart");
  });

  it("gives up at timeoutMs even if the provider never answers, and aborts it", async () => {
    let aborted = false;
    setProvider(
      provider(
        (r) =>
          new Promise(() => {
            r.signal?.addEventListener("abort", () => (aborted = true));
          }),
      ),
    );
    const started = Date.now();
    await expect(complete(request)).rejects.toThrow(/longer than 100 ms/);
    expect(Date.now() - started).toBeLessThan(400);
    expect(aborted).toBe(true);
  });

  it("stops when the caller's signal aborts", async () => {
    setProvider(mockProvider(5_000));
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    await expect(
      complete({ ...request, timeoutMs: 5_000, signal: controller.signal }),
    ).rejects.toThrow();
  });

  it("throws AiUnavailableError with no provider, and AiNoAnswerError on an empty answer", async () => {
    setProvider(null);
    await expect(complete(request)).rejects.toBeInstanceOf(AiUnavailableError);
    setProvider(
      provider(async (r) => ({ text: "", model: r.model, inputTokens: 0, outputTokens: 0 })),
    );
    await expect(complete(request)).rejects.toBeInstanceOf(AiNoAnswerError);
  });

  it("counts the tokens of a refused answer: it is billed all the same", async () => {
    setProvider(
      provider(async (r) => {
        throw new AiNoAnswerError("refused", { model: r.model, inputTokens: 30, outputTokens: 2 });
      }),
    );
    await expect(complete({ ...request, feature: "refused-test" })).rejects.toThrow(/refused/);
    expect(metrics().ai.get("refused-test")).toMatchObject({
      calls: 1,
      errors: 1,
      inputTokens: 30,
      outputTokens: 2,
    });
  });

  it("the env's provider in unit tests is the mock, never a real AI", async () => {
    setProvider(undefined);
    await expect(complete(request)).resolves.toMatchObject({ model: "mock-fast" });
  });
});

describe("mockProvider", () => {
  it("allows JSON requests unless the text says mock-block", async () => {
    setProvider(mockProvider(0));
    const json: JsonObjectSchema = {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    };
    const ok = await complete({ ...request, user: "hello", json });
    const blocked = await complete({ ...request, user: "please mock-block this", json });
    expect(JSON.parse(ok.text)).toMatchObject({ allowed: true });
    expect(JSON.parse(blocked.text)).toMatchObject({ allowed: false });
  });
});
