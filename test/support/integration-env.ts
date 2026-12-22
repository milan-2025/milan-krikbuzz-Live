/** Its own database and Redis DB, separate from dev data and from the contract-test server. */
export const INTEGRATION_ENV = {
  MONGODB_URI:
    process.env.TEST_INT_MONGODB_URI ?? "mongodb://localhost:27018/krikbuzz_int?replicaSet=rs0",
  REDIS_URL: process.env.TEST_INT_REDIS_URL ?? "redis://:krikbuzz-dev@localhost:6379/3",
  REDIS_CHANNEL_PREFIX: "integration:",
  JWT_SECRET: "integration-secret-that-is-at-least-32-chars",
  ADMIN_EMAILS: "admin@test.local",
  // Small, so tests can push balls out of the cache quickly.
  RECENT_BALLS_CACHE_SIZE: "5",
  LOG_LEVEL: "silent",
  INSTANCE_ID: "integration",
  // Never the real AI, whatever .env says; tests swap in their own provider with setProvider.
  AI_PROVIDER: "mock",
  AI_API_KEY: "",
  // Never send real pushes from tests: no VAPID keys, so the real sender stays off.
  VAPID_PUBLIC_KEY: "",
  VAPID_PRIVATE_KEY: "",
  // No decision 10 breaks unless a test asks for one.
  SIM_INNINGS_BREAK_MS: "0",
  SIM_MATCH_BREAK_MS: "0",
};
