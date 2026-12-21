import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Redis } from "ioredis";
import { MongoClient } from "mongodb";
import type { TestProject } from "vitest/node";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const TEST_PORT = 3999;
const STARTUP_TIMEOUT_MS = 150_000;

/** Isolated test database and Redis DB, so tests never touch dev data. Overridable from the shell. */
const TEST_DEFAULTS = {
  MONGODB_URI:
    process.env.TEST_MONGODB_URI ?? "mongodb://localhost:27018/krikbuzz_test?replicaSet=rs0",
  REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://:krikbuzz-dev@localhost:6379/1",
  JWT_SECRET: "test-secret-that-is-at-least-32-characters-long",
  ADMIN_EMAILS: "admin@test.local,sim-admin@test.local",
  // The real simulator runs, seeded, so tests see live balls exactly as production does.
  SIM_ENABLED: "true",
  SIM_SEED: "contract-tests",
  SIM_BALL_INTERVAL_MS: "2500",
};

let child: ChildProcess | undefined;

async function waitForHealth(baseUrl: string, deadline: number): Promise<void> {
  let lastError: unknown;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      throw new Error(
        `Test server exited early with code ${child.exitCode}. Are MongoDB and Redis running? ` +
          "Start Docker Desktop, then: docker compose -f docker-compose.dev.yml up -d --wait",
      );
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
      lastError = new Error(`health returned ${res.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Test server did not become healthy: ${String(lastError)}`);
}

/** Every local run starts from an empty test database and test Redis DB. */
async function resetTestData(): Promise<void> {
  const mongo = new MongoClient(TEST_DEFAULTS.MONGODB_URI, { serverSelectionTimeoutMS: 5_000 });
  const redis = new Redis(TEST_DEFAULTS.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await mongo.connect();
    await mongo.db().dropDatabase();
    await redis.connect();
    await redis.flushdb();
  } catch (error) {
    throw new Error(
      `Could not reset test data (${String(error)}). Start Docker Desktop, then: ` +
        "docker compose -f docker-compose.dev.yml up -d --wait",
    );
  } finally {
    await mongo.close();
    redis.disconnect();
  }
}

function stopServer(): void {
  if (!child?.pid || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

/**
 * Contract tests run against TEST_BASE_URL when it is set (e.g. a staging or production URL).
 * Otherwise this starts a real `server.ts` on a private port and stops it afterwards.
 */
export default async function setup(project: TestProject): Promise<() => void> {
  const external = process.env.TEST_BASE_URL;
  const baseUrl = external ?? `http://127.0.0.1:${TEST_PORT}`;
  project.provide("baseUrl", baseUrl);

  if (!external) {
    await resetTestData();
    child = spawn(
      process.execPath,
      [fileURLToPath(new URL("../../node_modules/tsx/dist/cli.mjs", import.meta.url)), "server.ts"],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          PORT: String(TEST_PORT),
          HOST: "127.0.0.1",
          NEXT_DIST_DIR: ".next-test",
          LOG_LEVEL: process.env.LOG_LEVEL ?? "warn",
          INSTANCE_ID: "test",
          ...TEST_DEFAULTS,
        },
        stdio: ["ignore", "inherit", "inherit"],
      },
    );
  }

  try {
    await waitForHealth(baseUrl, Date.now() + STARTUP_TIMEOUT_MS);
  } catch (error) {
    stopServer();
    throw error;
  }
  return stopServer;
}

declare module "vitest" {
  export interface ProvidedContext {
    baseUrl: string;
  }
}
