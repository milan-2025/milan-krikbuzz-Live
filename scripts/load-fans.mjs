// Test fans for the load tests (README.md, "Load tests"). They have no account: only signed tokens,
// with ids that start with 10ad10ad10ad, so they are easy to find and delete again.
// It runs inside an app copy, so the secret that signs tokens never leaves the server:
//
//   docker compose exec -T app-a node --input-type=module - tokens 50000 < load-fans.mjs > tokens.txt
//   docker compose exec -T app-a node --input-type=module - count   < load-fans.mjs
//   docker compose exec -T app-a node --input-type=module - cleanup < load-fans.mjs
import { Redis } from "ioredis";
import jwt from "jsonwebtoken";
import { MongoClient } from "mongodb";

const PREFIX = "10ad10ad10ad";
const MAX_FANS = 200_000;
const [mode, amount] = process.argv.slice(2);

function printTokens(count) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_FANS) {
    throw new Error(`how many? tokens 1–${MAX_FANS}`);
  }
  const lines = Array.from({ length: count }, (_, i) =>
    jwt.sign({ role: "fan", name: `Load Fan ${i + 1}` }, process.env.JWT_SECRET, {
      algorithm: "HS256",
      expiresIn: "1d",
      subject: PREFIX + i.toString(16).padStart(12, "0"),
    }),
  );
  process.stdout.write(`${lines.join("\n")}\n`);
}

/** Guesses that reached MongoDB, per over. Compare it with guesses_saved in the k6 summary. */
async function count(db) {
  const overs = await db
    .collection("predictions")
    .aggregate([
      { $match: { userId: { $regex: `^${PREFIX}` } } },
      {
        $group: {
          _id: { cycle: "$cycle", innings: "$innings", over: "$over" },
          stored: { $sum: 1 },
          scored: { $sum: { $cond: [{ $eq: ["$status", "scored"] }, 1, 0] } },
        },
      },
      { $sort: { "_id.cycle": 1, "_id.innings": 1, "_id.over": 1 } },
    ])
    .toArray();
  for (const { _id, stored, scored } of overs) {
    const over = `match ${_id.cycle}, innings ${_id.innings}, over ${_id.over + 1}`;
    console.log(`${over}: ${stored} guesses in MongoDB, ${scored} scored`);
  }
  if (overs.length === 0) console.log("no guesses by test fans");
}

async function cleanup(db, redis) {
  for (const name of ["predictions", "predictionsArchive", "scores", "chatMessages"]) {
    const { deletedCount } = await db
      .collection(name)
      .deleteMany({ userId: { $regex: `^${PREFIX}` } });
    console.log(`${name}: deleted ${deletedCount}`);
  }
  let removed = 0;
  for (const pattern of ["lb:*", "pred:*", "over:scored:*"]) {
    for await (const names of redis.scanStream({ match: pattern, count: 1000 })) {
      for (const key of names) removed += await removeFans(redis, key);
    }
  }
  console.log(`redis: removed ${removed} entries`);
}

/** Takes the test fans out of one sorted set, hash or set; leaves every other key alone. */
async function removeFans(redis, key) {
  const kind = {
    zset: { scan: "zscanStream", remove: "zrem", pairs: true },
    hash: { scan: "hscanStream", remove: "hdel", pairs: true },
    set: { scan: "sscanStream", remove: "srem", pairs: false },
  }[await redis.type(key)];
  if (!kind) return 0;
  let removed = 0;
  for await (const found of redis[kind.scan](key, { match: `${PREFIX}*`, count: 1000 })) {
    const fans = kind.pairs ? found.filter((_, i) => i % 2 === 0) : found;
    if (fans.length) removed += await redis[kind.remove](key, ...fans);
  }
  return removed;
}

if (mode === "tokens") {
  printTokens(Number(amount));
} else if (mode === "count" || mode === "cleanup") {
  const mongo = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
  const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 2 });
  try {
    if (mode === "count") await count(mongo.db());
    else await cleanup(mongo.db(), redis);
  } finally {
    await mongo.close();
    redis.disconnect();
  }
} else {
  throw new Error("use: tokens <how many> | count | cleanup");
}
