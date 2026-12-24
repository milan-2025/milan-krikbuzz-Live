import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./config";

const valid = {
  MONGODB_URI: "mongodb://localhost:27018/krikbuzz?replicaSet=rs0",
  REDIS_URL: "redis://:pw@localhost:6379",
  JWT_SECRET: "x".repeat(32),
};

function problemsFor(env: Record<string, string | undefined>): string[] {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
}

describe("loadConfig", () => {
  it("applies the documented defaults", () => {
    const config = loadConfig(valid);
    expect(config.PORT).toBe(3000);
    expect(config.SIM_ENABLED).toBe(true);
    expect(config.SIM_BALL_INTERVAL_MS).toBe(2500);
    // No breaks: a ball at least every 3 seconds, also between innings and matches (§9.1).
    expect(config.SIM_INNINGS_BREAK_MS).toBe(0);
    expect(config.SIM_MATCH_BREAK_MS).toBe(0);
    expect(config.WS_MAX_CONNECTIONS_PER_COPY).toBe(20_000);
    expect(config.WS_ACCEPT_RATE_PER_SEC).toBe(500);
    expect(config.CHAT_STAND_SIZE).toBe(2000);
    expect(config.RECENT_BALLS_CACHE_SIZE).toBe(1000);
    expect(config.AI_COMMENTARY_DAILY_LIMIT).toBe(4_000);
    expect(config.ADMIN_EMAILS).toEqual([]);
  });

  it("lists every missing required value at once", () => {
    const problems = problemsFor({});
    expect(problems.some((p) => p.startsWith("MONGODB_URI"))).toBe(true);
    expect(problems.some((p) => p.startsWith("REDIS_URL"))).toBe(true);
    expect(problems.some((p) => p.startsWith("JWT_SECRET"))).toBe(true);
  });

  it("rejects a short JWT secret", () => {
    expect(problemsFor({ ...valid, JWT_SECRET: "short" })).toEqual([
      "JWT_SECRET: must be at least 32 characters",
    ]);
  });

  it("rejects a ball interval above 3 seconds", () => {
    expect(problemsFor({ ...valid, SIM_BALL_INTERVAL_MS: "3500" })[0]).toMatch(
      /^SIM_BALL_INTERVAL_MS: must be 3000 or less/,
    );
  });

  it("parses numbers, booleans and the admin email list", () => {
    const config = loadConfig({
      ...valid,
      PORT: "4001",
      SIM_ENABLED: "false",
      ADMIN_EMAILS: " Admin@Example.com, ops@example.com ,",
    });
    expect(config.PORT).toBe(4001);
    expect(config.SIM_ENABLED).toBe(false);
    expect(config.ADMIN_EMAILS).toEqual(["admin@example.com", "ops@example.com"]);
  });

  it("treats empty optional values as not set", () => {
    const config = loadConfig({ ...valid, AI_API_KEY: "", SIM_SEED: "  " });
    expect(config.AI_API_KEY).toBeUndefined();
    expect(config.SIM_SEED).toBeUndefined();
  });
});
