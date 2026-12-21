import { Redis } from "ioredis";
import { getConfig } from "./config";
import { logger } from "./logger";

const globalForRedis = globalThis as typeof globalThis & { __krikbuzzRedis?: Redis };

function createClient(name: string): Redis {
  const client = new Redis(getConfig().REDIS_URL, {
    connectionName: `krikbuzz-${getConfig().INSTANCE_ID}-${name}`,
    lazyConnect: true,
    connectTimeout: 5_000,
    commandTimeout: 2_000,
    maxRetriesPerRequest: 2,
    // Keep reconnecting forever, backing off to at most 2s between tries.
    retryStrategy: (times) => Math.min(times * 200, 2_000),
  });
  client.on("error", (error) => logger.warn({ err: error, client: name }, "redis error"));
  return client;
}

/**
 * A separate connection the caller owns and closes, e.g. the WS hub's pub/sub subscriber
 * (ioredis needs separate connections for publishing and subscribing, §7).
 */
export function createRedisConnection(name: string): Redis {
  return createClient(name);
}

/** The shared Redis client for commands (one per process). */
export function getRedis(): Redis {
  return (globalForRedis.__krikbuzzRedis ??= createClient("cmd"));
}

export async function connectRedis(): Promise<void> {
  const client = getRedis();
  if (client.status === "wait") await client.connect();
  await client.ping();
}

export async function closeRedis(): Promise<void> {
  const client = globalForRedis.__krikbuzzRedis;
  globalForRedis.__krikbuzzRedis = undefined;
  await client?.quit().catch(() => client.disconnect());
}
