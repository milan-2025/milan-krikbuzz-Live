import { Redis } from "ioredis";
import { MongoClient } from "mongodb";

/**
 * The server the E2E tests run against: the real `server.ts` on its own empty database and
 * Redis DB, with a live simulated match and the mock AI. Started by playwright.config.ts.
 */
const E2E_ENV = {
  MONGODB_URI:
    process.env.E2E_MONGODB_URI ?? "mongodb://localhost:27018/krikbuzz_e2e?replicaSet=rs0",
  REDIS_URL: process.env.E2E_REDIS_URL ?? "redis://:krikbuzz-dev@localhost:6379/4",
  REDIS_CHANNEL_PREFIX: "e2e:",
  // The mock AI is refused in production, so this is a development server (like the contract tests).
  NODE_ENV: "development",
  NEXT_DIST_DIR: ".next-e2e",
  INSTANCE_ID: "e2e",
  LOG_LEVEL: process.env.LOG_LEVEL ?? "warn",
  JWT_SECRET: "e2e-secret-that-is-at-least-32-characters-long",
  ADMIN_EMAILS: "admin@e2e.local",
  // Every test signs up from the same address.
  AUTH_RATE_LIMIT_PER_MIN: "1000",
  // 3 s a ball is the slowest allowed: an over lasts 18 s, plenty of time to guess the next one.
  SIM_ENABLED: "true",
  SIM_SEED: "e2e-tests",
  SIM_BALL_INTERVAL_MS: "3000",
  // Never the real AI or real pushes, whatever .env says.
  AI_PROVIDER: "mock",
  AI_API_KEY: "",
  AI_MOCK_DELAY_MS: "0",
  VAPID_PUBLIC_KEY: "",
  VAPID_PRIVATE_KEY: "",
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: "",
};

async function resetData(): Promise<void> {
  const mongo = new MongoClient(E2E_ENV.MONGODB_URI, { serverSelectionTimeoutMS: 5_000 });
  const redis = new Redis(E2E_ENV.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await mongo.connect();
    await mongo.db().dropDatabase();
    await redis.connect();
    await redis.flushdb();
  } catch (error) {
    throw new Error(
      `Could not reset the E2E data (${String(error)}). Start Docker Desktop, then: ` +
        "docker compose -f docker-compose.dev.yml up -d --wait",
    );
  } finally {
    await mongo.close();
    redis.disconnect();
  }
}

async function main(): Promise<void> {
  await resetData();
  // server.ts reads its settings when it is imported, so set them first.
  Object.assign(process.env, E2E_ENV);
  await import("../../../server");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
