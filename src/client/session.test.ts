import { describe, expect, it } from "vitest";
import { parseSession, sessionFrom, tokenExpiry } from "./session";

const user = { id: "u1", email: "fan@example.com", name: "Asha", role: "fan" as const };
const jwt = (payload: object) =>
  `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;

describe("session", () => {
  it("reads the token's exp in milliseconds", () => {
    expect(tokenExpiry(jwt({ exp: 1_800_000_000 }))).toBe(1_800_000_000_000);
    expect(tokenExpiry("not-a-jwt")).toBeNull();
    expect(tokenExpiry(jwt({ sub: "u1" }))).toBeNull();
  });

  it("builds a session from the login/signup response", () => {
    const token = jwt({ exp: 2_000_000_000 });
    expect(sessionFrom({ token, user })).toEqual({ token, user, expiresAt: 2_000_000_000_000 });
  });

  it("treats expired, broken or missing sessions as signed out", () => {
    const stored = JSON.stringify({ token: "t", user, expiresAt: 1_000 });
    expect(parseSession(stored, 999)).not.toBeNull();
    expect(parseSession(stored, 1_000)).toBeNull();
    expect(parseSession("{oops", 0)).toBeNull();
    expect(parseSession(JSON.stringify({ token: "t", expiresAt: 5 }), 0)).toBeNull();
    expect(parseSession(null)).toBeNull();
  });
});
