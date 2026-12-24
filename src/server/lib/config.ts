import { z } from "zod";

/** Empty strings in .env files count as "not set". */
const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === "" ? undefined : value))
  .optional();

const int = (fallback: number) => z.coerce.number().int().positive().default(fallback);

const bool = (fallback: boolean) =>
  z
    .enum(["true", "false", "1", "0"])
    .default(fallback ? "true" : "false")
    .transform((value) => value === "true" || value === "1");

const emailList = z
  .string()
  .default("")
  .transform((value) =>
    value
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  );

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: int(3000),
  HOST: z.string().default("0.0.0.0"),
  PUBLIC_BASE_URL: z.url().default("http://localhost:3000"),
  IMAGE_TAG: z.string().default("dev"),
  INSTANCE_ID: z.string().min(1).default("local"),

  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//, "must be a mongodb:// connection string"),
  REDIS_URL: z.string().regex(/^rediss?:\/\//, "must be a redis:// connection string"),
  /** Optional prefix for pub/sub channels (see keys.ts). Leave empty in production. */
  REDIS_CHANNEL_PREFIX: z
    .string()
    .regex(/^([a-z0-9-]+:)?$/, 'must be empty or like "name:"')
    .default(""),

  JWT_SECRET: z.string().min(32, "must be at least 32 characters"),
  ADMIN_EMAILS: emailList,
  /** Sign-up and login attempts per IP per minute (§8 M1). */
  AUTH_RATE_LIMIT_PER_MIN: int(10),

  /**
   * §8 M6 lists groq, gemini and openrouter; "anthropic" (Claude) was added by the user's
   * decision (docs/PHASES.md, decision 7). "mock" is for tests and is refused in production.
   */
  AI_PROVIDER: z.enum(["groq", "gemini", "openrouter", "anthropic", "mock"]).default("groq"),
  AI_API_KEY: optionalText,
  AI_MODEL_FAST: optionalText,
  AI_MODEL_SMART: optionalText,
  /** Decision 12: AI commentary lines per day (UTC), then templates until the next day. 0 = none. */
  AI_COMMENTARY_DAILY_LIMIT: z.coerce.number().int().min(0).default(4_000),
  /** Mock provider only: how long each answer takes (to test a slow AI). */
  AI_MOCK_DELAY_MS: z.coerce.number().int().min(0).max(60_000).default(0),

  VAPID_PUBLIC_KEY: optionalText,
  VAPID_PRIVATE_KEY: optionalText,
  VAPID_SUBJECT: optionalText,

  SIM_ENABLED: bool(true),
  SIM_BALL_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(250)
    .max(3000, "must be 3000 or less (a ball at least every 3 seconds)")
    .default(2500),
  SIM_SEED: optionalText,
  /** Decision 10: an optional pause after innings 1 and after each match. 0 = none (§9.1). */
  SIM_INNINGS_BREAK_MS: z.coerce.number().int().min(0).max(600_000).default(0),
  SIM_MATCH_BREAK_MS: z.coerce.number().int().min(0).max(600_000).default(0),

  WS_MAX_CONNECTIONS_PER_COPY: int(20_000),
  WS_ACCEPT_RATE_PER_SEC: int(500),
  CHAT_STAND_SIZE: int(2000),
  RECENT_BALLS_CACHE_SIZE: int(1000),
});

export type Config = z.infer<typeof envSchema>;

const checkedSchema = envSchema.refine(
  (config) => !(config.NODE_ENV === "production" && config.AI_PROVIDER === "mock"),
  { path: ["AI_PROVIDER"], message: '"mock" is only for tests, not production' },
);

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment configuration:\n  - ${problems.join("\n  - ")}`);
    this.name = "ConfigError";
  }
}

/** Parses and validates environment variables. Throws a ConfigError listing every problem. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = checkedSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    );
  }
  return result.data;
}

const globalForConfig = globalThis as typeof globalThis & { __krikbuzzConfig?: Config };

/** The validated config for this process, parsed once and shared by server.ts and route handlers. */
export function getConfig(): Config {
  return (globalForConfig.__krikbuzzConfig ??= loadConfig());
}
