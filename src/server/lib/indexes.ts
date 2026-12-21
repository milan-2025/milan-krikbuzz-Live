import { getDb } from "./mongo";

/** Idempotent; runs at every boot (architecture.md §11.5 "Database changes in deploys"). */
export async function ensureIndexes(): Promise<void> {
  const db = getDb();
  await db.collection("users").createIndex({ email: 1 }, { unique: true, name: "email_unique" });
}
