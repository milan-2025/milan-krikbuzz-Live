import { randomUUID } from "node:crypto";
import { AppError } from "./errors";
import { logger } from "./logger";
import { getRedis } from "./redis";
import { defineScript, runScript } from "./redis-script";

/**
 * Sliding window in a Redis sorted set of timestamps, so it works across all app copies.
 * Returns {1, 0} when allowed, or {0, msUntilASlotFrees} when the limit is hit.
 */
const SLIDING_WINDOW = defineScript(`
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
if redis.call('ZCARD', key) >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  return {0, tonumber(oldest[2]) + window - now}
end
redis.call('ZADD', key, now, ARGV[4])
redis.call('PEXPIRE', key, window)
return {1, 0}
`);

export interface RateLimit {
  /** Redis key, e.g. `rl:login:<ip>`. */
  key: string;
  limit: number;
  windowMs: number;
  message: string;
  /** If Redis is down, let the request through (logged) instead of failing it. */
  failOpen?: boolean;
}

/** Throws `429 rate_limited` with a Retry-After (seconds) when the limit is reached. */
export async function enforceRateLimit(rule: RateLimit): Promise<void> {
  let result: unknown;
  try {
    result = await runScript(
      getRedis(),
      SLIDING_WINDOW,
      [rule.key],
      [Date.now(), rule.windowMs, rule.limit, randomUUID()],
    );
  } catch (error) {
    if (!rule.failOpen) throw error;
    logger.warn({ err: error, key: rule.key }, "rate limit check failed, allowing request");
    return;
  }
  const [allowed, retryAfterMs] = result as [number, number];
  if (allowed !== 1) {
    throw new AppError("rate_limited", rule.message, {
      retryAfter: Math.max(1, Math.ceil(retryAfterMs / 1000)),
    });
  }
}
