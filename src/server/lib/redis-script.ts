import { createHash } from "node:crypto";
import type { Redis } from "ioredis";

export interface RedisScript {
  source: string;
  sha: string;
}

export function defineScript(source: string): RedisScript {
  return { source, sha: createHash("sha1").update(source).digest("hex") };
}

/** Runs a Lua script by its SHA, loading it once if Redis does not have it yet. */
export async function runScript(
  redis: Redis,
  script: RedisScript,
  keys: string[],
  args: Array<string | number>,
): Promise<unknown> {
  try {
    return await redis.evalsha(script.sha, keys.length, ...keys, ...args);
  } catch (error) {
    if (error instanceof Error && error.message.includes("NOSCRIPT")) {
      return redis.eval(script.source, keys.length, ...keys, ...args);
    }
    throw error;
  }
}
