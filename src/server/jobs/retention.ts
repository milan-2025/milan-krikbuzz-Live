import type { Collection, Document, Filter } from "mongodb";
import { commentaryCollection } from "@/server/ai/commentary";
import { keys } from "@/server/lib/keys";
import { LockTimeoutError, withLock } from "@/server/lib/lock";
import { logger } from "@/server/lib/logger";
import { metrics } from "@/server/lib/metrics";
import { getDb, onlyDuplicateKeys } from "@/server/lib/mongo";
import { getRedis } from "@/server/lib/redis";
import { ballsCollection } from "@/server/services/balls";
import { getMatch } from "@/server/services/matches";
import { predictionsCollection } from "@/server/services/predictions";

/**
 * Data retention (architecture.md §11.3): the demo match runs all day, so once a day its older
 * cycles move from `balls` / `commentary` to `ballsArchive` / `commentaryArchive`. A TTL index
 * deletes archived rows after 30 days (lib/indexes.ts). `seq` never changes. `predictions` go
 * the same way (decision 11 in docs/PHASES.md): points live in `scores`, so nothing is lost.
 */

/** The current cycle and the 2 before it stay. */
export const PREVIOUS_CYCLES_KEPT = 2;
export const BATCH_SIZE = 500;
/** A short rest between batches, so clearing a big backlog never crowds out live balls. */
const BATCH_PAUSE_MS = 50;

const RUN_EVERY_S = 24 * 60 * 60;
/** Copies look this often whether a run is due, so one that failed is soon tried again. */
const CHECK_EVERY_MS = 10 * 60_000;
const FIRST_CHECK_MS = 30_000;
const RUN_TIMEOUT_MS = 10 * 60_000;
/** Longer than a run can take: a second copy never starts while one is still working. */
const LOCK_TTL_MS = RUN_TIMEOUT_MS + 60_000;

export interface ArchiveResult {
  balls: number;
  commentary: number;
  predictions: number;
  /** False when it was stopped part-way: the next run carries on. */
  complete: boolean;
}

/**
 * Moves everything older than the kept cycles. Each batch is copied first and deleted only
 * after the copy is stored, so a crash never loses a row; copying a row twice does nothing.
 */
export async function archiveOldCycles(
  matchId: string,
  signal?: AbortSignal,
): Promise<ArchiveResult> {
  const nothing: ArchiveResult = { balls: 0, commentary: 0, predictions: 0, complete: true };
  const match = await getMatch(matchId);
  if (!match) return nothing;
  const oldestKept = match.cycle - PREVIOUS_CYCLES_KEPT;
  if (oldestKept <= 1) return nothing;

  // Commentary rows carry a ball's seq, not a cycle, so both are cut at the same seq.
  const [firstKept] = await ballsCollection()
    .find({ matchId, cycle: { $gte: oldestKept } }, { projection: { seq: 1 } })
    .hint("match_cycle_innings_over")
    .sort({ seq: 1 })
    .limit(1)
    .toArray();
  // No ball in any kept cycle: something is odd, so leave everything where it is.
  if (!firstKept) return nothing;

  const db = getDb();
  const commentary = await moveBatches(
    commentaryCollection(),
    db.collection("commentaryArchive"),
    { matchId, ballSeq: { $lt: firstKept.seq } },
    "ballSeq",
    signal,
  );
  const predictions = await moveBatches(
    predictionsCollection(),
    db.collection("predictionsArchive"),
    { matchId, cycle: { $lt: oldestKept } },
    "cycle",
    signal,
  );
  const balls = await moveBatches(
    ballsCollection(),
    db.collection("ballsArchive"),
    { matchId, seq: { $lt: firstKept.seq } },
    "seq",
    signal,
  );
  return { balls, commentary, predictions, complete: !signal?.aborted };
}

async function moveBatches<T extends Document>(
  from: Collection<T>,
  archive: Collection<Document>,
  filter: Filter<T>,
  orderBy: "seq" | "ballSeq" | "cycle",
  signal?: AbortSignal,
): Promise<number> {
  let moved = 0;
  while (!signal?.aborted) {
    const docs = await from
      .find(filter)
      .sort({ [orderBy]: 1 })
      .limit(BATCH_SIZE)
      .toArray();
    if (docs.length === 0) break;
    const archivedAt = new Date();
    try {
      await archive.insertMany(
        docs.map((doc) => ({ ...doc, archivedAt })),
        { ordered: false, writeConcern: { w: "majority" } },
      );
    } catch (error) {
      // Rows an interrupted run had already copied are fine. Anything else: delete nothing.
      if (!onlyDuplicateKeys(error)) throw error;
    }
    await from.deleteMany({ _id: { $in: docs.map((doc) => doc._id) } } as Filter<T>);
    moved += docs.length;
    await new Promise((resolve) => setTimeout(resolve, BATCH_PAUSE_MS));
  }
  return moved;
}

/** Runs the archive job if none finished in the last 24 h and no other copy is at it. */
export async function runRetentionIfDue(
  matchId: string,
  signal?: AbortSignal,
): Promise<ArchiveResult | null> {
  const redis = getRedis();
  const isDone = async () => (await redis.exists(keys.retentionDone(matchId))) === 1;
  if (await isDone()) return null;
  try {
    return await withLock(
      keys.retentionLock(matchId),
      async () => {
        // Another copy may have finished between the check above and getting the lock.
        if (await isDone()) return null;
        const started = Date.now();
        const result = await archiveOldCycles(matchId, signal);
        const ms = Date.now() - started;
        logger.info({ matchId, ...result, ms }, "old cycles archived");
        if (result.complete) {
          await redis.set(keys.retentionDone(matchId), "1", "EX", RUN_EVERY_S);
          metrics().retention = {
            finishedAt: new Date().toISOString(),
            balls: result.balls,
            commentary: result.commentary,
            predictions: result.predictions,
            ms,
          };
        }
        return result;
      },
      { ttlMs: LOCK_TTL_MS, waitMs: 0 },
    );
  } catch (error) {
    if (error instanceof LockTimeoutError) return null;
    throw error;
  }
}

/** Every copy runs one of these; the lock lets only one of them do the work. */
export class RetentionJob {
  private timer: NodeJS.Timeout | undefined;
  private readonly stopping = new AbortController();
  private inFlight: Promise<void> | undefined;

  constructor(private readonly matchId: string) {}

  start(): void {
    this.schedule(FIRST_CHECK_MS);
  }

  /** Graceful shutdown: finish the batch being moved, then stop. */
  async stop(): Promise<void> {
    clearTimeout(this.timer);
    this.stopping.abort();
    await this.inFlight;
  }

  private schedule(delayMs: number): void {
    if (this.stopping.signal.aborted) return;
    // Spread out, so copies that started together don't all check at once.
    this.timer = setTimeout(
      () => {
        this.inFlight = this.check().finally(() => {
          this.inFlight = undefined;
          this.schedule(CHECK_EVERY_MS);
        });
      },
      delayMs * (1 + Math.random() * 0.2),
    );
    this.timer.unref();
  }

  private async check(): Promise<void> {
    try {
      const signal = AbortSignal.any([this.stopping.signal, AbortSignal.timeout(RUN_TIMEOUT_MS)]);
      await runRetentionIfDue(this.matchId, signal);
    } catch (error) {
      logger.error({ err: error, matchId: this.matchId }, "archiving old cycles failed");
    }
  }
}
