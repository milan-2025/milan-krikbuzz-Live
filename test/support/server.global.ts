import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Redis } from "ioredis";
import { MongoClient } from "mongodb";
import type { TestProject } from "vitest/node";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
/** Two copies, like production (§7 "Scaling the hub"): A serves most tests, B the cross-copy ones. */
const COPIES = [
  { name: "test-a", port: 3999, distDir: ".next-test" },
  { name: "test-b", port: 3998, distDir: ".next-test-b" },
] as const;
const STARTUP_TIMEOUT_MS = 150_000;

/** Isolated test database and Redis DB, so tests never touch dev data. Overridable from the shell. */
const TEST_DEFAULTS = {
  MONGODB_URI:
    process.env.TEST_MONGODB_URI ?? "mongodb://localhost:27018/krikbuzz_test?replicaSet=rs0",
  REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://:krikbuzz-dev@localhost:6379/1",
  // Pub/sub ignores the DB number: without this, a running `pnpm dev` leaks balls into the tests.
  REDIS_CHANNEL_PREFIX: "contract:",
  JWT_SECRET: "test-secret-that-is-at-least-32-characters-long",
  ADMIN_EMAILS: "admin@test.local,sim-admin@test.local",
  // The real simulator runs, seeded, so tests see live balls exactly as production does.
  SIM_ENABLED: "true",
  SIM_SEED: "contract-tests",
  SIM_BALL_INTERVAL_MS: "2500",
  // The tests expect play to carry straight on after an innings (no decision 10 breaks).
  SIM_INNINGS_BREAK_MS: "0",
  SIM_MATCH_BREAK_MS: "0",
  // Never the real AI: server.ts reads .env for anything not set here, and a developer's .env
  // may hold a real key. The mock answers at once; a test can't change that per request.
  AI_PROVIDER: "mock",
  AI_API_KEY: "",
  // Never send real pushes from tests: no VAPID keys, so the real sender stays off.
  VAPID_PUBLIC_KEY: "",
  VAPID_PRIVATE_KEY: "",
  AI_MOCK_DELAY_MS: "0",
};

const children: ChildProcess[] = [];

async function waitForHealth(
  baseUrl: string,
  deadline: number,
  child?: ChildProcess,
): Promise<void> {
  let lastError: unknown;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      throw new Error(
        `Test server ${baseUrl} exited early with code ${child.exitCode}. Are MongoDB and Redis running? ` +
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

function stopServers(): void {
  for (const child of children.splice(0)) {
    if (!child.pid || child.exitCode !== null) continue;
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      child.kill("SIGTERM");
    }
  }
}

function startCopy({ name, port, distDir }: (typeof COPIES)[number]): ChildProcess {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("../../node_modules/tsx/dist/cli.mjs", import.meta.url)), "server.ts"],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: "127.0.0.1",
        NEXT_DIST_DIR: distDir,
        LOG_LEVEL: process.env.LOG_LEVEL ?? "warn",
        INSTANCE_ID: name,
        ...TEST_DEFAULTS,
      },
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
  children.push(child);
  return child;
}

/**
 * Contract tests run against TEST_BASE_URL when it is set (e.g. a staging or production URL;
 * TEST_BASE_URL_B, if set, is a second copy for the cross-copy tests, which are skipped without
 * it). Otherwise this starts two real `server.ts` copies on private ports and stops them after.
 */
export default async function setup(project: TestProject): Promise<() => void> {
  const external = process.env.TEST_BASE_URL;
  const urls = external
    ? [external, process.env.TEST_BASE_URL_B ?? ""]
    : COPIES.map((copy) => `http://127.0.0.1:${copy.port}`);
  project.provide("baseUrl", urls[0]!);
  project.provide("baseUrlB", urls[1]!);

  try {
    if (external) {
      await waitForHealth(external, Date.now() + STARTUP_TIMEOUT_MS);
    } else {
      await resetTestData();
      const started = COPIES.map(startCopy);
      const deadline = Date.now() + STARTUP_TIMEOUT_MS;
      await Promise.all(urls.map((url, i) => waitForHealth(url, deadline, started[i])));
    }
  } catch (error) {
    stopServers();
    throw error;
  }
  return stopServers;
}

declare module "vitest" {
  export interface ProvidedContext {
    baseUrl: string;
    /** A second copy of the app, or "" when there is none. */
    baseUrlB: string;
  }
}
