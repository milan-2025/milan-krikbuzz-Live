import { MongoClient, type Db } from "mongodb";
import { getConfig } from "./config";

const globalForMongo = globalThis as typeof globalThis & { __krikbuzzMongo?: MongoClient };

/** One MongoClient per process (route handlers are bundled separately from server.ts). */
export function getMongoClient(): MongoClient {
  if (!globalForMongo.__krikbuzzMongo) {
    const config = getConfig();
    globalForMongo.__krikbuzzMongo = new MongoClient(config.MONGODB_URI, {
      appName: `krikbuzz-${config.INSTANCE_ID}`,
      serverSelectionTimeoutMS: 5_000,
      connectTimeoutMS: 5_000,
      socketTimeoutMS: 30_000,
    });
  }
  return globalForMongo.__krikbuzzMongo;
}

/** The database named in MONGODB_URI. */
export function getDb(): Db {
  return getMongoClient().db();
}

export async function connectMongo(): Promise<void> {
  await getMongoClient().connect();
  await getDb().command({ ping: 1 });
}

export async function closeMongo(): Promise<void> {
  const client = globalForMongo.__krikbuzzMongo;
  globalForMongo.__krikbuzzMongo = undefined;
  await client?.close();
}
