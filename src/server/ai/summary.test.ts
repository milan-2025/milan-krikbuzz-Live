import { afterEach, describe, expect, it } from "vitest";
import { AWAY, HOME, playScript } from "@/shared/__fixtures__/innings";
import { ASK_MATCH, INNINGS_1 } from "./__fixtures__/ask-match";
import { setProvider, type AiProvider } from "./provider";
import { composeSummary, inningsFacts, summaryProblems, templateSummary } from "./summary";

afterEach(() => setProvider(undefined));

// Innings 2 (DHK chasing 15): 4, nb, 1 leg-bye, caught, 1, 6, 4 → 17/1 in 0.6: won by 9 wickets.
const CHASE_WON = playScript("4 nb lb1 C 1 6 4", {
  matchId: "m1",
  innings: 2,
  batting: AWAY,
  bowling: HOME,
  startSeq: INNINGS_1.length + 1,
});

const first = inningsFacts(ASK_MATCH, INNINGS_1, 1)!;
const second = inningsFacts(ASK_MATCH, [...INNINGS_1, ...CHASE_WON], 2)!;

const answering = (text: string | (() => string)): AiProvider => ({
  name: "fake",
  modelFor: () => "fake",
  complete: async (r) => ({
    text: typeof text === "string" ? text : text(),
    model: r.model,
    inputTokens: 0,
    outputTokens: 0,
  }),
});
const aiJson = (summary: string, ...h: string[]) =>
  JSON.stringify({ summary, highlight1: h[0], highlight2: h[1], highlight3: h[2] });

describe("inningsFacts (§8 G2)", () => {
  it("collects top scorers, best bowling, boundaries, key wickets and the fastest over", () => {
    expect(first).toMatchObject({
      innings: 1,
      battingTeam: "Monsoon Kings",
      bowlingTeam: "Desert Hawks",
      score: "14/1",
      overs: "1.0",
      fours: 1,
      sixes: 1,
      extras: 1,
      target: 15,
      result: null,
      fastestOver: { over: 1, runs: 14, bowler: "D. DHKPlayer7" },
      keyWickets: [{ name: "M. MNKPlayer2", runs: 4, score: "5/1", overs: "0.3" }],
    });
    expect(first.topScorers.map((b) => [b.name, b.runs])).toEqual([
      ["M. MNKPlayer3", 8],
      ["M. MNKPlayer2", 4],
      ["M. MNKPlayer1", 1],
    ]);
    expect(first.bestBowling[0]).toMatchObject({ name: "D. DHKPlayer7", figures: "1/14" });
  });

  it("innings 2 carries the result", () => {
    expect(second).toMatchObject({ score: "17/1", target: null });
    expect(second.result).toMatch(/Desert Hawks won by 9 wickets/);
  });

  it("is null for an innings that isn't over", () => {
    expect(inningsFacts(ASK_MATCH, INNINGS_1.slice(0, 4), 1)).toBeNull();
    expect(inningsFacts(ASK_MATCH, [...INNINGS_1, ...CHASE_WON.slice(0, 3)], 2)).toBeNull();
  });
});

describe("templateSummary", () => {
  it("is a summary and exactly 3 highlights, all from the facts", () => {
    for (const facts of [first, second]) {
      const t = templateSummary(facts);
      expect(t.highlights).toHaveLength(3);
      expect(summaryProblems(t, facts)).toEqual([]);
    }
    expect(templateSummary(first)).toEqual({
      summary: "Monsoon Kings made 14/1 in 1.0 overs (run rate 14). Desert Hawks need 15 to win.",
      highlights: [
        "M. MNKPlayer3 top-scored with 8 off 3 balls.",
        "D. DHKPlayer7 took 1/14 in 1.0 overs.",
        "Over 1 was the biggest, with 14 runs off D. DHKPlayer7.",
      ],
    });
  });
});

describe("summaryProblems (the Ask number guard)", () => {
  const ok = { summary: "Monsoon Kings made 14/1.", highlights: ["a", "b", "c"] };
  it("passes facts-only text and catches invented numbers, length and count", () => {
    expect(summaryProblems(ok, first)).toEqual([]);
    expect(summaryProblems({ ...ok, summary: "They made 200." }, first)).toEqual([
      "numbers not in the facts: 200",
    ]);
    expect(summaryProblems({ ...ok, highlights: ["a", "b"] }, first)).toContain(
      "not exactly 3 highlights",
    );
    expect(summaryProblems({ ...ok, highlights: ["a", "", "c"] }, first)).toContain(
      "an empty part",
    );
    expect(summaryProblems({ ...ok, summary: Array(46).fill("word").join(" ") }, first)).toContain(
      "summary too long",
    );
  });
});

describe("composeSummary", () => {
  it("uses the AI's summary when it passes the guard", async () => {
    setProvider(
      answering(
        aiJson(
          "Monsoon Kings raced to 14/1 in their single over.",
          "M. MNKPlayer3 hit a six.",
          "M. MNKPlayer2 fell for 4.",
          "D. DHKPlayer7 took 1/14.",
        ),
      ),
    );
    await expect(composeSummary(first)).resolves.toMatchObject({
      source: "ai",
      summary: "Monsoon Kings raced to 14/1 in their single over.",
      highlights: [
        "M. MNKPlayer3 hit a six.",
        "M. MNKPlayer2 fell for 4.",
        "D. DHKPlayer7 took 1/14.",
      ],
    });
  });

  it("retries once, then falls back to the template", async () => {
    let calls = 0;
    setProvider(
      answering(() => {
        calls += 1;
        return aiJson("They made 999 runs.", "a", "b", "c");
      }),
    );
    await expect(composeSummary(first)).resolves.toEqual({
      ...templateSummary(first),
      source: "template",
    });
    expect(calls).toBe(2);
  });

  it("falls back to the template on a bad answer, an error or no provider", async () => {
    setProvider(answering("not json"));
    await expect(composeSummary(first)).resolves.toMatchObject({ source: "template" });
    setProvider({ ...answering(""), complete: async () => Promise.reject(new Error("503")) });
    await expect(composeSummary(first)).resolves.toMatchObject({ source: "template" });
    setProvider(null);
    await expect(composeSummary(first)).resolves.toMatchObject({ source: "template" });
  });
});
