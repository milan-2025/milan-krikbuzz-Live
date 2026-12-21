import { getDb } from "./mongo";

/** Idempotent; runs at every boot (architecture.md §11.5 "Database changes in deploys"). */
export async function ensureIndexes(): Promise<void> {
  const db = getDb();
  await Promise.all([
    db.collection("users").createIndex({ email: 1 }, { unique: true, name: "email_unique" }),
    db
      .collection("balls")
      .createIndex({ matchId: 1, seq: 1 }, { unique: true, name: "match_seq_unique" }),
    db
      .collection("balls")
      .createIndex(
        { matchId: 1, cycle: 1, innings: 1, over: 1 },
        { name: "match_cycle_innings_over" },
      ),
  ]);
}
