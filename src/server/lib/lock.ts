import { randomUUID } from "node:crypto";
import { getRedis } from "./redis";
import { defineScript, runScript } from "./redis-script";

/** Deletes the key only if we still own it. */
const RELEASE = defineScript(`
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`);

export class LockTimeoutError extends Error {
  constructor(key: string) {
    super(`Could not get lock ${key} in time`);
    this.name = "LockTimeoutError";
  }
}

/**
 * Runs `work` while holding a short Redis lock, so only one copy does it at a time.
 * The lock expires on its own (ttlMs) if the holder dies.
 */
export async function withLock<T>(
  key: string,
  work: () => Promise<T>,
  { ttlMs = 10_000, waitMs = 5_000, retryMs = 50 } = {},
): Promise<T> {
  const redis = getRedis();
  const token = randomUUID();
  const deadline = Date.now() + waitMs;
  while ((await redis.set(key, token, "PX", ttlMs, "NX")) !== "OK") {
    if (Date.now() >= deadline) throw new LockTimeoutError(key);
    await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
  try {
    return await work();
  } finally {
    await runScript(redis, RELEASE, [key], [token]).catch(() => undefined);
  }
}
