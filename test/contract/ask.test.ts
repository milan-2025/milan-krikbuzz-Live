import { describe, expect, it } from "vitest";
import { fanToken, postJson } from "../support/http";

/**
 * POST /api/matches/:id/ask (§6, §12 point 2: answer field, refusal for unanswerable questions).
 * The test servers run the mock AI (AI_PROVIDER=mock), which picks tools by keyword.
 */

type Answer = { answer: string };
const ask = (body: unknown, token?: string, id = "demo") =>
  postJson<Answer>(`/api/matches/${id}/ask`, body, { token });
const expectError = (body: unknown, code: string) =>
  expect(body).toEqual({ error: { code, message: expect.any(String) } });

const REFUSAL =
  "Sorry, I can only answer questions about this match's stored data, and I don't have that.";

describe("POST /api/matches/:id/ask", () => {
  it("200 { answer } for a question about the match", async () => {
    const { status, body } = await ask({ question: "What's the score?" }, await fanToken());
    expect(status).toBe(200);
    expect(Object.keys(body)).toEqual(["answer"]);
    expect(body.answer.length).toBeGreaterThan(0);
  });

  it("refuses questions the data can't answer, with the exact refusal", async () => {
    const fan = await fanToken();
    for (const question of ["will it rain?", "Who will win the match?"]) {
      const { status, body } = await ask({ question }, fan);
      expect([question, status, body.answer]).toEqual([question, 200, REFUSAL]);
    }
  });

  it("never returns an invented number: a failing answer falls back to the facts", async () => {
    const { status, body } = await ask(
      { question: "score please mock-badnumbers" },
      await fanToken(),
    );
    expect(status).toBe(200);
    expect(body.answer).not.toContain("98765");
    expect(body.answer.length).toBeGreaterThan(0);
  });

  it("a friendly answer, not an error, when the AI picks a tool that doesn't exist", async () => {
    const { status, body } = await ask({ question: "mock-badtool" }, await fanToken());
    expect(status).toBe(200);
    expect(body.answer).toMatch(/try again/i);
  });

  it("401 without a token, 404 for an unknown match, 400 for a bad body", async () => {
    const noToken = await ask({ question: "score?" });
    expect(noToken.status).toBe(401);
    expectError(noToken.body, "unauthorized");

    const fan = await fanToken();
    const unknown = await ask({ question: "score?" }, fan, "no-such-match");
    expect(unknown.status).toBe(404);
    expectError(unknown.body, "not_found");

    for (const body of [{}, { question: "" }, { question: "   " }, { question: "x".repeat(301) }]) {
      const { status, body: error } = await ask(body, fan);
      expect(status).toBe(400);
      expectError(error, "validation_error");
    }
  });

  it("429 rate_limited with Retry-After on the 11th question within a minute", async () => {
    const fan = await fanToken();
    for (let i = 1; i <= 10; i++) {
      expect((await ask({ question: `score ${i}?` }, fan)).status).toBe(200);
    }
    const limited = await ask({ question: "score again?" }, fan);
    expect(limited.status).toBe(429);
    expectError(limited.body, "rate_limited");
    expect(Number(limited.res.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});
