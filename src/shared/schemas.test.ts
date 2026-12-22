import { describe, expect, it } from "vitest";
import {
  askSchema,
  chatSchema,
  loginSchema,
  outcomeSchema,
  predictionSchema,
  pushSubscribeSchema,
  signupSchema,
  simulateSchema,
  sinceSchema,
  wsQuerySchema,
} from "./schemas";

const firstMessage = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues[0]?.message;

describe("signupSchema", () => {
  it("accepts a valid signup and normalises the email", () => {
    const result = signupSchema.parse({
      email: "  Priya@Example.COM ",
      password: "secret123",
      name: " Priya ",
    });
    expect(result).toEqual({ email: "priya@example.com", password: "secret123", name: "Priya" });
  });

  it("rejects a bad email, a short password and a bad name", () => {
    expect(
      signupSchema.safeParse({ email: "nope", password: "secret123", name: "A" }).success,
    ).toBe(false);
    expect(
      firstMessage(signupSchema.safeParse({ email: "a@b.co", password: "short", name: "A" })),
    ).toBe("Password must be at least 8 characters.");
    expect(
      signupSchema.safeParse({ email: "a@b.co", password: "secret123", name: "  " }).success,
    ).toBe(false);
    expect(
      signupSchema.safeParse({ email: "a@b.co", password: "secret123", name: "x".repeat(41) })
        .success,
    ).toBe(false);
  });

  it("never lets the client choose a role", () => {
    const result = signupSchema.parse({
      email: "a@b.co",
      password: "secret123",
      name: "A",
      role: "admin",
    });
    expect(result).not.toHaveProperty("role");
  });
});

describe("loginSchema", () => {
  it("needs an email and a password", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "x" }).success).toBe(true);
    expect(loginSchema.safeParse({ email: "a@b.co", password: "" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "a@b.co" }).success).toBe(false);
  });
});

describe("predictionSchema", () => {
  it("accepts every bucket for innings 1 and 2, overs 0–19", () => {
    for (const bucket of ["0-5", "6-10", "11+"]) {
      expect(predictionSchema.safeParse({ innings: 1, over: 0, bucket }).success).toBe(true);
      expect(predictionSchema.safeParse({ innings: 2, over: 19, bucket }).success).toBe(true);
    }
  });

  it("rejects a bad bucket, innings or over", () => {
    expect(predictionSchema.safeParse({ innings: 1, over: 5, bucket: "5-10" }).success).toBe(false);
    expect(predictionSchema.safeParse({ innings: 3, over: 5, bucket: "0-5" }).success).toBe(false);
    expect(predictionSchema.safeParse({ innings: 1, over: 20, bucket: "0-5" }).success).toBe(false);
    expect(predictionSchema.safeParse({ innings: 1, over: -1, bucket: "0-5" }).success).toBe(false);
    expect(predictionSchema.safeParse({ innings: 1, over: 1.5, bucket: "0-5" }).success).toBe(
      false,
    );
    expect(predictionSchema.safeParse({ innings: "1", over: 5, bucket: "0-5" }).success).toBe(
      false,
    );
  });
});

describe("chatSchema", () => {
  it("trims and accepts 1–280 characters", () => {
    expect(chatSchema.parse({ text: "  hi  " })).toEqual({ text: "hi" });
    expect(chatSchema.safeParse({ text: "x".repeat(280) }).success).toBe(true);
  });

  it("rejects empty and too-long messages", () => {
    expect(chatSchema.safeParse({ text: "   " }).success).toBe(false);
    expect(chatSchema.safeParse({ text: "x".repeat(281) }).success).toBe(false);
  });
});

describe("askSchema", () => {
  it("needs a question", () => {
    expect(askSchema.safeParse({ question: "Who is the top scorer?" }).success).toBe(true);
    expect(askSchema.safeParse({ question: " " }).success).toBe(false);
  });
});

describe("sinceSchema and wsQuerySchema", () => {
  it("defaults since to 0 and parses query strings", () => {
    expect(sinceSchema.parse(undefined)).toBe(0);
    expect(sinceSchema.parse("128")).toBe(128);
    expect(sinceSchema.safeParse("-1").success).toBe(false);
    expect(sinceSchema.safeParse("abc").success).toBe(false);
  });

  it("parses the /ws query", () => {
    expect(wsQuerySchema.parse({ matchId: "demo", since: "12" })).toEqual({
      matchId: "demo",
      since: 12,
    });
    expect(wsQuerySchema.safeParse({ matchId: "../etc" }).success).toBe(false);
  });
});

describe("outcomeSchema", () => {
  const ok = (outcome: unknown) => outcomeSchema.safeParse(outcome).success;
  const noExtras = { type: null, runs: 0 };

  it("accepts normal outcomes", () => {
    expect(ok({ runsBat: 4, extras: noExtras, wicket: null })).toBe(true);
    expect(ok({ runsBat: 0, extras: noExtras, wicket: { kind: "bowled" } })).toBe(true);
    expect(ok({ runsBat: 0, extras: { type: "wide", runs: 1 }, wicket: null })).toBe(true);
    expect(ok({ runsBat: 6, extras: { type: "noball", runs: 1 }, wicket: null })).toBe(true);
    expect(ok({ runsBat: 0, extras: { type: "legbye", runs: 2 }, wicket: null })).toBe(true);
    expect(ok({ runsBat: 1, extras: noExtras, wicket: { kind: "runout" } })).toBe(true);
    expect(ok({ runsBat: 0, extras: { type: "wide", runs: 1 }, wicket: { kind: "stumped" } })).toBe(
      true,
    );
  });

  it("rejects impossible outcomes", () => {
    expect(ok({ runsBat: 0, extras: { type: null, runs: 1 }, wicket: null })).toBe(false);
    expect(ok({ runsBat: 2, extras: { type: "wide", runs: 1 }, wicket: null })).toBe(false);
    expect(ok({ runsBat: 0, extras: { type: "wide", runs: 0 }, wicket: null })).toBe(false);
    expect(ok({ runsBat: 0, extras: { type: "wide", runs: 1 }, wicket: { kind: "bowled" } })).toBe(
      false,
    );
    expect(
      ok({ runsBat: 0, extras: { type: "noball", runs: 1 }, wicket: { kind: "caught" } }),
    ).toBe(false);
    expect(ok({ runsBat: 1, extras: { type: "bye", runs: 1 }, wicket: null })).toBe(false);
    expect(ok({ runsBat: 0, extras: { type: "bye", runs: 1 }, wicket: { kind: "lbw" } })).toBe(
      false,
    );
    expect(ok({ runsBat: 4, extras: noExtras, wicket: { kind: "caught" } })).toBe(false);
    expect(ok({ runsBat: 7, extras: noExtras, wicket: null })).toBe(false);
  });
});

describe("simulateSchema", () => {
  it("accepts every action from §9.3", () => {
    expect(simulateSchema.safeParse({ action: "next" }).success).toBe(true);
    expect(
      simulateSchema.safeParse({
        action: "next",
        outcome: { runsBat: 4, extras: { type: null, runs: 0 }, wicket: null },
      }).success,
    ).toBe(true);
    expect(simulateSchema.safeParse({ action: "pause" }).success).toBe(true);
    expect(simulateSchema.safeParse({ action: "resume" }).success).toBe(true);
    expect(simulateSchema.safeParse({ action: "reset" }).success).toBe(true);
    expect(simulateSchema.safeParse({ action: "speed", intervalMs: 2000 }).success).toBe(true);
  });

  it("rejects unknown actions and bad speeds", () => {
    expect(simulateSchema.safeParse({ action: "explode" }).success).toBe(false);
    expect(simulateSchema.safeParse({ action: "speed" }).success).toBe(false);
    expect(simulateSchema.safeParse({ action: "speed", intervalMs: 5000 }).success).toBe(false);
  });
});

describe("pushSubscribeSchema", () => {
  const body = (endpoint: string, keys = { p256dh: "key", auth: "auth" }) => ({
    matchId: "demo",
    subscription: { endpoint, expirationTime: null, keys },
  });

  it("accepts subscriptions from the browsers' push services", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
      "https://web.push.apple.com/QABC",
    ]) {
      expect(pushSubscribeSchema.safeParse(body(endpoint)).success, endpoint).toBe(true);
    }
  });

  it("refuses any other address, so the server can't be pointed at another site", () => {
    for (const endpoint of [
      "https://push.example.com/abc",
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com:8443/fcm/send/abc",
      "https://user@fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com.evil.test/abc",
      "https://localhost/abc",
      "https://169.254.169.254/latest",
      "not a url",
    ]) {
      expect(pushSubscribeSchema.safeParse(body(endpoint)).success, endpoint).toBe(false);
    }
    expect(pushSubscribeSchema.safeParse({ matchId: "demo", subscription: {} }).success).toBe(
      false,
    );
    expect(
      pushSubscribeSchema.safeParse(body("https://fcm.googleapis.com/x", { p256dh: "", auth: "a" }))
        .success,
    ).toBe(false);
  });
});
