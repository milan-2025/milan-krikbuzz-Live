import { afterEach, describe, expect, it } from "vitest";
import { limiter } from "@/server/jobs/queue";
import { chaseData, notStartedData } from "./__fixtures__/ask-match";
import {
  answerProblems,
  answerQuestion,
  ASK_CONCURRENCY,
  BUSY_ANSWER,
  REFUSAL,
  SLOW_ANSWER,
  UNAVAILABLE_ANSWER,
} from "./ask";
import { askTemplate } from "./ask-templates";
import { ASK_TOOL_NAMES, runAskTool, type AskData } from "./ask-tools";
import { setProvider, type AiProvider, type CompleteRequest } from "./provider";

afterEach(() => setProvider(undefined));

type Reply = string | ((request: CompleteRequest) => Promise<string>);

/** A provider scripted per step: `pick` answers the tool choice, `answers` the wording, in turn. */
function scripted(pick: Reply, ...answers: Reply[]) {
  const calls: CompleteRequest[] = [];
  const provider: AiProvider = {
    name: "scripted",
    modelFor: (tier) => `scripted-${tier}`,
    async complete(request) {
      calls.push(request);
      const reply = request.feature === "ask-pick" ? pick : (answers.shift() ?? "");
      const text = typeof reply === "string" ? reply : await reply(request);
      return { text, model: request.model, inputTokens: 0, outputTokens: 0 };
    },
  };
  setProvider(provider);
  return calls;
}

const hang = (request: CompleteRequest) =>
  new Promise<string>((_, reject) =>
    request.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
  );

const pickJson = (tool: string, args: object = {}) =>
  JSON.stringify({ tool, argsJson: JSON.stringify(args) });

const ask = (question: string, options: { timeoutMs?: number; data?: AskData | null } = {}) =>
  answerQuestion("m1", question, {
    timeoutMs: options.timeoutMs,
    load: async () => (options.data === undefined ? chaseData() : options.data),
  });

describe("answerQuestion (§8 M6 b)", () => {
  it("picks a tool, runs it and returns the AI's answer when its numbers are all facts", async () => {
    const calls = scripted(
      pickJson("getRequiredRate"),
      "Desert Hawks need 8 runs from 2 balls, a required rate of 24.",
    );
    await expect(ask("how many do they need?")).resolves.toEqual({
      answer: "Desert Hawks need 8 runs from 2 balls, a required rate of 24.",
      source: "ai",
      tool: "getRequiredRate",
    });
    // The wording step sees the facts and the question, nothing else.
    const sent = JSON.parse(calls[1]!.user) as { question: string; facts: { target: number } };
    expect(sent.question).toBe("how many do they need?");
    expect(sent.facts.target).toBe(15);
    expect(calls.map((c) => [c.feature, c.tier, c.effort])).toEqual([
      ["ask-pick", "smart", "low"],
      ["ask-answer", "smart", "low"],
    ]);
  });

  it("refuses with the exact §8 text when no tool fits, in Hindi for a Hindi question", async () => {
    scripted(pickJson("none"));
    await expect(ask("Will it rain today?")).resolves.toEqual({
      answer: REFUSAL,
      source: "refusal",
      tool: null,
    });
    expect(REFUSAL).toBe(
      "Sorry, I can only answer questions about this match's stored data, and I don't have that.",
    );
    const hindi = await ask("क्या आज बारिश होगी?");
    expect(hindi.source).toBe("refusal");
    expect(hindi.answer).toMatch(/[\u0900-\u097F]/);
  });

  it("retries once when the answer has a number that isn't a fact", async () => {
    const calls = scripted(
      pickJson("getScore"),
      "Desert Hawks are 7/1 and will score 180.",
      "Desert Hawks are 7/1 after 0.4 overs.",
    );
    await expect(ask("score?")).resolves.toMatchObject({
      source: "ai",
      answer: "Desert Hawks are 7/1 after 0.4 overs.",
    });
    expect(JSON.parse(calls[2]!.user).note).toContain("180");
  });

  it("uses the template answer when the retry fails the guard too", async () => {
    scripted(pickJson("getScore"), "They'll get 200.", "Still 200, trust me.");
    const outcome = await ask("score?");
    expect(outcome).toMatchObject({ source: "template", tool: "getScore" });
    expect(outcome.answer).toContain("Desert Hawks are 7/1 after 0.4 overs");
  });

  it("answers from the template when wording runs out of time, and never takes longer than the limit", async () => {
    scripted(pickJson("getTopScorers", { n: 2 }), hang);
    const started = Date.now();
    const outcome = await ask("top scorers?", { timeoutMs: 1_500 });
    expect(Date.now() - started).toBeLessThan(1_800);
    expect(outcome).toMatchObject({ source: "template", tool: "getTopScorers" });
    expect(outcome.answer).toBe("Top scorers: M. MNKPlayer3 8 off 3 and M. MNKPlayer2 4 off 2.");
  });

  it("gives the friendly fallback when picking a tool times out", async () => {
    scripted(hang);
    const started = Date.now();
    await expect(ask("score?", { timeoutMs: 400 })).resolves.toEqual({
      answer: SLOW_ANSWER,
      source: "fallback",
      tool: null,
    });
    expect(Date.now() - started).toBeLessThan(700);
  });

  it("gives the fallback for an unknown tool or bad arguments, and with no AI configured", async () => {
    scripted(pickJson("getWeather"));
    await expect(ask("x")).resolves.toMatchObject({ answer: SLOW_ANSWER, source: "fallback" });
    scripted(pickJson("getTopScorers", { n: 99 }));
    await expect(ask("x")).resolves.toMatchObject({ answer: SLOW_ANSWER });
    scripted(JSON.stringify({ tool: "getScore", argsJson: "{not json" }));
    await expect(ask("x")).resolves.toMatchObject({ answer: SLOW_ANSWER });
    scripted("not json at all");
    await expect(ask("x")).resolves.toMatchObject({ answer: SLOW_ANSWER });
    setProvider(null);
    await expect(ask("x")).resolves.toMatchObject({ answer: UNAVAILABLE_ANSWER });
  });

  it("says the facts aren't there yet instead of guessing", async () => {
    scripted(pickJson("getRequiredRate"), hang);
    const outcome = await ask("required rate?", { timeoutMs: 1_300, data: notStartedData() });
    expect(outcome.answer).toMatch(/no chase yet/i);
  });

  it("turns fans away at once when every slot is busy", async () => {
    scripted(pickJson("getScore"), "Fine.");
    const slots = limiter("ask", ASK_CONCURRENCY);
    const held = Array.from({ length: ASK_CONCURRENCY }, () => slots.tryAcquire()!);
    await expect(ask("score?")).resolves.toMatchObject({ answer: BUSY_ANSWER });
    held.forEach((release) => release());
    await expect(ask("score?")).resolves.toMatchObject({ source: "ai" });
    expect(slots.inUse).toBe(0);
  });
});

describe("answerProblems", () => {
  const found = runAskTool("getOverSummary", { innings: 1, over: 1 }, chaseData());
  it("allows numbers from the result and the arguments, Devanagari digits too", () => {
    expect(answerProblems("Over 1 went for 14 runs with 1 wicket.", found)).toEqual([]);
    expect(answerProblems("ओवर १ में १४ रन बने।", found)).toEqual([]);
    expect(answerProblems("14 runs, his 3rd over and 50 balls.", found)).toEqual(["3", "50"]);
  });
});

describe("askTemplate", () => {
  const args: Record<string, object> = {
    getBatterStats: { name: "MNKPlayer3" },
    getBowlerFigures: { name: "MNKPlayer7" },
    getOverSummary: { innings: 1, over: 1 },
  };
  for (const [label, data] of [
    ["the chase", chaseData()],
    ["before the first ball", notStartedData()],
  ] as const) {
    it(`every tool's template uses only facts (${label})`, () => {
      for (const tool of ASK_TOOL_NAMES) {
        const found = runAskTool(tool, args[tool] ?? {}, data);
        const answer = askTemplate(found);
        expect(answer.length, tool).toBeGreaterThan(0);
        expect(answerProblems(answer, found), `${tool}: ${answer}`).toEqual([]);
      }
    });
  }

  it("reads like a sentence", () => {
    const data = chaseData();
    expect(askTemplate(runAskTool("getBatterStats", { name: "player3" }, data))).toBe(
      "Which player do you mean: M. MNKPlayer3 and D. DHKPlayer3?",
    );
    expect(askTemplate(runAskTool("getBowlerFigures", { name: "MNKPlayer7" }, data))).toBe(
      "M. MNKPlayer7: 1/6 in 0.4 overs, economy 9.",
    );
    expect(askTemplate(runAskTool("getRequiredRate", {}, data))).toBe(
      "Desert Hawks need 8 from 2 balls to reach 15. Required rate 24, current rate 10.5.",
    );
  });
});
