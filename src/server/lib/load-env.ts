import { existsSync } from "node:fs";

// Local development convenience: read .env before anything else is created.
// In production the environment comes from the container (docker compose env_file).
// Variables that are already set (e.g. by the test runner) are never overridden.
if (process.env.NODE_ENV !== "production" && existsSync(".env")) {
  process.loadEnvFile(".env");
}
