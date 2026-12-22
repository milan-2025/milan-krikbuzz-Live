import type { AnyBulkWriteOperation } from "mongodb";
import type { Redis } from "ioredis";
import type { Bucket, Innings } from "@/shared/types";
import { BUCKETS } from "@/shared/scoring";
import { keys } from "@/server/lib/keys";
import { logger } from "@/server/lib/logger";
import { onlyDuplicateKeys } from "@/server/lib/mongo";
import { entryFields, StreamGroup, type StreamEntry } from "@/server/lib/stream-group";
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
  private readonly group: StreamGroup;

  constructor(private readonly options: PredictionFlusherOptions) {
    this.group = new StreamGroup(
      options.redis,
      keys.predictionStream(),
      FLUSH_GROUP,
      options.consumer,
    );
  }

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
      await this.group.ensure();
      const reclaimIdle = this.options.reclaimIdleMs ?? RECLAIM_IDLE_MS;
      written += await this.writeBatch(await this.group.reclaim(reclaimIdle, BATCH_SIZE));
      for (let i = 0; i < MAX_BATCHES_PER_TICK; i++) {
        const entries = await this.group.readNew(BATCH_SIZE);
        if (entries.length === 0) break;
        written += await this.writeBatch(entries);
        if (entries.length < BATCH_SIZE) break;
      }
    } catch (error) {
      this.group.noteError(error);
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

    await this.group.ackAndDelete(entries.map(([id]) => id));
    return operations.length;
  }
}

/** A stream entry's flat [field, value, …] list → the MongoDB document, or null if broken. */
export function toDoc(fields: string[]): PredictionDoc | null {
  const map = entryFields(fields);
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
