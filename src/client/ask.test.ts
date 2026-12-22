import { describe, expect, it } from "vitest";
import type { Scoreboard } from "@/shared/scoreboard";
import {
  ASK_KEPT,
  askProblem,
  exampleQuestions,
  isAsking,
  retrying,
  sourceNote,
  withAnswer,
  withFailure,
  withQuestion,
  type AskExchange,
} from "./ask";
import { REFUSAL, SLOW_ANSWER } from "@/shared/ask";
import { ApiError } from "./api";

const board = (innings: 1 | 2, matchComplete = false) => ({ innings, matchComplete }) as Scoreboard;

describe("exampleQuestions (§10: 3–4 chips)", () => {
  it("offers the §10 examples, naming the chasing team in innings 2", () => {
    expect(exampleQuestions(board(2), "Desert Hawks")).toEqual([
      "Who is the top scorer?",
      "How many sixes so far?",
      "What does Desert Hawks need to win?",
    ]);
  });

  it("asks about bowling instead when there's no chase", () => {
    expect(exampleQuestions(board(1), null)[2]).toBe("Best bowling figures?");
    expect(exampleQuestions(board(2, true), "Desert Hawks")[2]).toBe("Best bowling figures?");
  });
});

describe("the conversation", () => {
  it("a question waits, then gets its answer in the same place", () => {
    let list: AskExchange[] = [];
    list = withQuestion(list, 1, "score?");
    list = withQuestion(list, 2, "top scorer?");
    expect(isAsking(list)).toBe(true);
    list = withAnswer(list, 1, "7/1", "0.4");
    expect(list[0]).toEqual({
      id: 1,
      question: "score?",
      status: "answered",
      answer: "7/1",
      note: "From stored ball data · up to 0.4 overs",
    });
    list = withFailure(list, 2, "Too slow", true);
    expect(list[1]).toMatchObject({ status: "failed", message: "Too slow", retry: true });
    expect(isAsking(list)).toBe(false);
    list = retrying(list, 2);
    expect(list[1]).toEqual({ id: 2, question: "top scorer?", status: "pending" });
  });

  it("a refusal has no data note; a 'try again' answer gets a Try again button", () => {
    let list = withQuestion(withQuestion([], 1, "rain?"), 2, "score?");
    list = withAnswer(list, 1, REFUSAL, "7.0");
    list = withAnswer(list, 2, SLOW_ANSWER, "7.0");
    expect(list[0]).toMatchObject({ status: "answered", answer: REFUSAL, note: null });
    expect(list[1]).toMatchObject({ status: "failed", message: SLOW_ANSWER, retry: true });
  });

  it("keeps the latest few only", () => {
    let list: AskExchange[] = [];
    for (let i = 1; i <= ASK_KEPT + 5; i++) list = withQuestion(list, i, `q${i}`);
    expect(list).toHaveLength(ASK_KEPT);
    expect(list[0]?.id).toBe(6);
  });

  it("says where the answer came from, as in the design", () => {
    expect(sourceNote("12.4")).toBe("From stored ball data · up to 12.4 overs");
    expect(sourceNote(null)).toBe("From stored ball data");
    expect(sourceNote("0.0")).toBe("From stored ball data");
  });
});

describe("askProblem", () => {
  it("turns API errors into something a fan understands", () => {
    expect(askProblem(new ApiError(401, "unauthorized", "x"))).toEqual({ kind: "sign_in_again" });
    expect(askProblem(new ApiError(429, "rate_limited", "x", 12))).toEqual({
      kind: "failed",
      message: "You're asking very fast. You can ask again in 12 seconds.",
      retry: true,
    });
    expect(askProblem(new ApiError(429, "rate_limited", "x", 1))).toMatchObject({
      message: "You're asking very fast. You can ask again in 1 second.",
    });
    expect(
      askProblem(
        new ApiError(400, "validation_error", "question: Questions can be up to 300 characters."),
      ),
    ).toEqual({ kind: "failed", message: "Questions can be up to 300 characters.", retry: false });
    expect(askProblem(new ApiError(0, "timeout", "The server is taking too long."))).toEqual({
      kind: "failed",
      message: "The server is taking too long.",
      retry: true,
    });
    expect(askProblem(new Error("boom"))).toMatchObject({ kind: "failed", retry: true });
  });
});
