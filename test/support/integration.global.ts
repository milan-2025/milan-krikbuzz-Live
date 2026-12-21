import { Redis } from "ioredis";
import { MongoClient } from "mongodb";
import { INTEGRATION_ENV } from "./integration-env";

/** Integration tests start from an empty database and Redis DB of their own. */
export default async function setup(): Promise<void> {
  const mongo = new MongoClient(INTEGRATION_ENV.MONGODB_URI, { serverSelectionTimeoutMS: 5_000 });
  const redis = new Redis(INTEGRATION_ENV.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
  try {
    await mongo.connect();
    await mongo.db().dropDatabase();
    await redis.connect();
    await redis.flushdb();
  } catch (error) {
    throw new Error(
      `Could not reach MongoDB/Redis (${String(error)}). Start Docker Desktop, then: ` +
        "docker compose -f docker-compose.dev.yml up -d --wait",
    );
  } finally {
    await mongo.close();
    redis.disconnect();
  }
}
