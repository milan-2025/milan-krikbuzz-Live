import { MongoBulkWriteError, MongoClient, type Db } from "mongodb";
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
      // §11.3: 6–8 copies share one MongoDB, so each keeps to 50 connections.
      maxPoolSize: 50,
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

const DUPLICATE_KEY = 11000;

/**
 * True when an unordered bulk write failed only on rows that already exist: a flusher writing
 * the same batch twice (after a retry or a takeover) has nothing left to do.
 */
export function onlyDuplicateKeys(error: unknown): boolean {
  if (!(error instanceof MongoBulkWriteError)) return false;
  const writeErrors = Array.isArray(error.writeErrors) ? error.writeErrors : [error.writeErrors];
  return writeErrors.length > 0 && writeErrors.every((e) => e.code === DUPLICATE_KEY);
}
