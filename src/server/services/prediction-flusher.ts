import { MongoBulkWriteError, type AnyBulkWriteOperation } from "mongodb";
import type { Redis } from "ioredis";
import type { Bucket, Innings } from "@/shared/types";
import { BUCKETS } from "@/shared/scoring";
import { keys } from "@/server/lib/keys";
import { logger } from "@/server/lib/logger";
import { withTimeout } from "@/server/lib/timeout";
import { predictionsCollection, type PredictionDoc } from "./predictions";
import { applyOverResult, parseOverResult, type OverRef } from "./scoring";

export const FLUSH_GROUP = "flushers";
const FLUSH_INTERVAL_MS = 1_000;
const BATCH_SIZE = 1_000;
/** Batches per tick, so a big backlog drains quickly without starving the event loop. */
const MAX_BATCHES_PER_TICK = 20;
/** Entries a crashed copy read but never acknowledged are taken over after this long. */
const RECLAIM_IDLE_MS = 30_000;
const WRITE_TIMEOUT_MS = 5_000;
const DUPLICATE_KEY = 11000;

type StreamEntry = [id: string, fields: string[]];

export interface PredictionFlusherOptions {
  redis: Redis;
  /** This copy's name in the consumer group (INSTANCE_ID: stable across restarts). */
  consumer: string;
  intervalMs?: number;
  reclaimIdleMs?: number;
}

/**
 * Writes accepted predictions from the Redis stream to MongoDB with `bulkWrite` upserts every
 * second (§8 M4). Runs on every copy: the consumer group hands each entry to one copy, and an
 * entry is acknowledged (and deleted) only after MongoDB has it. If a copy dies mid-batch,
 * another copy reclaims its entries; the upserts make a second write harmless.
 */
export class PredictionFlusher {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private inFlight: Promise<void> = Promise.resolve();
  private groupReady = false;

  constructor(private readonly options: PredictionFlusherOptions) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule();
  }

  /** Graceful shutdown: finish the batch in hand, then flush what is left (§11.1 point 7). */
  async stop(): Promise<void> {
    this.running = false;
    clearTimeout(this.timer);
    await this.inFlight;
    await this.flush();
  }

  /** Drains the stream (up to MAX_BATCHES_PER_TICK batches). Returns how many were written. */
  async flush(): Promise<number> {
    let written = 0;
    try {
      await this.ensureGroup();
      written += await this.writeBatch(await this.reclaim());
      for (let i = 0; i < MAX_BATCHES_PER_TICK; i++) {
        const entries = await this.readNew();
        if (entries.length === 0) break;
        written += await this.writeBatch(entries);
        if (entries.length < BATCH_SIZE) break;
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("NOGROUP")) this.groupReady = false;
      // Not acknowledged, so nothing is lost: the next tick (or another copy) retries.
      logger.error({ err: error }, "prediction flush failed");
    }
    return written;
  }

  private schedule(): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.inFlight = this.flush().then(
        () => this.schedule(),
        () => this.schedule(),
      );
    }, this.options.intervalMs ?? FLUSH_INTERVAL_MS);
  }

  private async ensureGroup(): Promise<void> {
    if (this.groupReady) return;
    try {
      // "0": also picks up entries added before the group existed.
      await this.options.redis.xgroup(
        "CREATE",
        keys.predictionStream(),
        FLUSH_GROUP,
        "0",
        "MKSTREAM",
      );
    } catch (error) {
      if (!(error instanceof Error && error.message.includes("BUSYGROUP"))) throw error;
    }
    this.groupReady = true;
  }

  private async reclaim(): Promise<StreamEntry[]> {
    const reply = (await this.options.redis.xautoclaim(
      keys.predictionStream(),
      FLUSH_GROUP,
      this.options.consumer,
      this.options.reclaimIdleMs ?? RECLAIM_IDLE_MS,
      "0-0",
      "COUNT",
      BATCH_SIZE,
    )) as [string, StreamEntry[], ...unknown[]];
    return reply[1] ?? [];
  }

  private async readNew(): Promise<StreamEntry[]> {
    const reply = (await this.options.redis.xreadgroup(
      "GROUP",
      FLUSH_GROUP,
      this.options.consumer,
      "COUNT",
      BATCH_SIZE,
      "STREAMS",
      keys.predictionStream(),
      ">",
    )) as Array<[stream: string, entries: StreamEntry[]]> | null;
    return reply?.[0]?.[1] ?? [];
  }

  /**
   * Rows written after their over was scored (or voided) would stay "open". Checked AFTER the
   * write: scoring sets the result before it updates rows, so one side always catches them.
   */
  private async settleScoredOvers(overs: OverRef[]): Promise<void> {
    if (overs.length === 0) return;
    const raw = await this.options.redis.mget(
      ...overs.map((o) => keys.overResult(o.matchId, o.cycle, o.innings, o.over)),
    );
    for (const [i, ref] of overs.entries()) {
      const result = parseOverResult(raw[i] ?? null);
      if (result) await applyOverResult(ref, result);
    }
  }

  private async writeBatch(entries: StreamEntry[]): Promise<number> {
    if (entries.length === 0) return 0;
    const operations: AnyBulkWriteOperation<PredictionDoc>[] = [];
    const overs = new Map<string, OverRef>();
    for (const [id, fields] of entries) {
      const doc = toDoc(fields);
      if (!doc) {
        logger.warn({ id }, "dropping a malformed prediction stream entry");
        continue;
      }
      overs.set(`${doc.matchId}:${doc.cycle}:${doc.innings}:${doc.over}`, doc);
      const { matchId, cycle, innings, over, userId } = doc;
      operations.push({
        updateOne: {
          filter: { matchId, cycle, innings, over, userId },
          // Insert only: never overwrite a prediction that scoring has already updated.
          update: { $setOnInsert: doc },
          upsert: true,
        },
      });
    }

    if (operations.length > 0) {
      try {
        await withTimeout(
          predictionsCollection().bulkWrite(operations, { ordered: false }),
          WRITE_TIMEOUT_MS,
          "prediction bulkWrite",
        );
      } catch (error) {
        // Two upserts of the same new row can race on the unique index: the row is there.
        if (!onlyDuplicateKeys(error)) throw error;
      }
      await this.settleScoredOvers([...overs.values()]);
    }

    const ids = entries.map(([id]) => id);
    await this.options.redis
      .multi()
      .xack(keys.predictionStream(), FLUSH_GROUP, ...ids)
      .xdel(keys.predictionStream(), ...ids)
      .exec();
    return operations.length;
  }
}

function onlyDuplicateKeys(error: unknown): boolean {
  if (!(error instanceof MongoBulkWriteError)) return false;
  const writeErrors = Array.isArray(error.writeErrors) ? error.writeErrors : [error.writeErrors];
  return writeErrors.length > 0 && writeErrors.every((e) => e.code === DUPLICATE_KEY);
}

/** A stream entry's flat [field, value, …] list → the MongoDB document, or null if broken. */
export function toDoc(fields: string[]): PredictionDoc | null {
  const map = new Map<string, string>();
  for (let i = 0; i + 1 < fields.length; i += 2) map.set(fields[i]!, fields[i + 1]!);
  const cycle = Number(map.get("cycle"));
  const innings = Number(map.get("innings"));
  const over = Number(map.get("over"));
  const createdAt = Number(map.get("createdAt"));
  const matchId = map.get("matchId");
  const userId = map.get("userId");
  const bucket = map.get("bucket");
  if (
    !matchId ||
    !userId ||
    !BUCKETS.includes(bucket as Bucket) ||
    !Number.isInteger(cycle) ||
    (innings !== 1 && innings !== 2) ||
    !Number.isInteger(over) ||
    !Number.isFinite(createdAt)
  ) {
    return null;
  }
  return {
    matchId,
    cycle,
    innings: innings as Innings,
    over,
    userId,
    bucket: bucket as Bucket,
    status: "open",
    points: null,
    createdAt: new Date(createdAt),
  };
}
