import { CHAT_KEPT_SECONDS } from "@/server/services/chat";
import { getDb } from "./mongo";

/** §11.3 "Data retention": archived rows are kept 30 days, then deleted. */
export const ARCHIVE_KEPT_SECONDS = 30 * 24 * 60 * 60;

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
    // One prediction per fan per over (§5): the safety net behind HSETNX.
    db
      .collection("predictions")
      .createIndex(
        { matchId: 1, cycle: 1, innings: 1, over: 1, userId: 1 },
        { unique: true, name: "one_per_fan_per_over" },
      ),
    // `scores`: one row per fan per match, and the leaderboard order.
    db
      .collection("scores")
      .createIndex({ matchId: 1, userId: 1 }, { unique: true, name: "one_per_fan" }),
    db.collection("scores").createIndex({ matchId: 1, points: -1 }, { name: "match_points" }),
    // `commentary`: one line per ball (§5), so a job that runs twice can't store two.
    db
      .collection("commentary")
      .createIndex({ matchId: 1, ballSeq: 1 }, { unique: true, name: "one_per_ball" }),
    // `inningsSummaries`: one per innings of each cycle (§5, §8 G2), so a job run twice stores one.
    db
      .collection("inningsSummaries")
      .createIndex({ matchId: 1, cycle: 1, innings: 1 }, { unique: true, name: "one_per_innings" }),
    // `pushSubscriptions`: one row per browser endpoint (§5), read per match for a wicket push.
    db
      .collection("pushSubscriptions")
      .createIndex({ endpoint: 1 }, { unique: true, name: "endpoint_unique" }),
    db.collection("pushSubscriptions").createIndex({ matchId: 1 }, { name: "by_match" }),
    // `chatMessages`: newest first per match, and deleted after 7 days (§12 "Data retention").
    db
      .collection("chatMessages")
      .createIndex({ matchId: 1, createdAt: -1 }, { name: "match_recent" }),
    db
      .collection("chatMessages")
      .createIndex({ createdAt: 1 }, { expireAfterSeconds: CHAT_KEPT_SECONDS, name: "ttl_7_days" }),
    ...["ballsArchive", "commentaryArchive", "predictionsArchive"].map((name) =>
      db
        .collection(name)
        .createIndex(
          { archivedAt: 1 },
          { expireAfterSeconds: ARCHIVE_KEPT_SECONDS, name: "ttl_30_days" },
        ),
    ),
  ]);
}
