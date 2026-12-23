import { logger } from "@/server/lib/logger";

/**
 * Background jobs (§11.1 point 6): every job runs with try/catch, a timeout and a concurrency
 * limit. A failing job is logged and dropped; it never throws into the main process. A job's
 * promise is never awaited by its caller (§3: nothing slow between "ball stored" and "ball
 * broadcast").
 */

export interface JobContext {
  /** Aborted when the job's time is up: stop work and outside calls. */
  signal: AbortSignal;
  /** How long the job waited for a free slot. */
  queuedMs: number;
}

export type Job = (context: JobContext) => Promise<void>;

export interface JobQueueOptions {
  name: string;
  /** Jobs running at once on this copy. */
  concurrency: number;
  /** A job still running after this is abandoned (its signal aborts) and counted as timed out. */
  timeoutMs: number;
  /** Waiting jobs past this are dropped, oldest first, so a stuck provider can't pile up memory. */
  maxQueued: number;
  now?: () => number;
}

export interface JobStats {
  running: number;
  queued: number;
  done: number;
  failed: number;
  timedOut: number;
  dropped: number;
}

export class JobQueue {
  private readonly waiting: Array<{ label: string; job: Job; at: number }> = [];
  private running = 0;
  private readonly counts = { done: 0, failed: 0, timedOut: 0, dropped: 0 };
  private idleWaiters: Array<() => void> = [];
  private readonly now: () => number;

  constructor(private readonly options: JobQueueOptions) {
    this.now = options.now ?? Date.now;
  }

  get stats(): JobStats {
    return { running: this.running, queued: this.waiting.length, ...this.counts };
  }

  /** Adds a job and returns at once. Never throws. */
  enqueue(label: string, job: Job): void {
    this.waiting.push({ label, job, at: this.now() });
    while (this.waiting.length > this.options.maxQueued) {
      const dropped = this.waiting.shift()!;
      this.counts.dropped += 1;
      logger.warn(
        { queue: this.options.name, job: dropped.label },
        "job queue full, dropped a job",
      );
    }
    this.pump();
  }

  /** Resolves when nothing is running or waiting (tests, graceful shutdown). */
  idle(): Promise<void> {
    if (this.running === 0 && this.waiting.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private pump(): void {
    while (this.running < this.options.concurrency && this.waiting.length > 0) {
      const next = this.waiting.shift()!;
      this.running += 1;
      void this.run(next.label, next.job, this.now() - next.at).finally(() => {
        this.running -= 1;
        this.pump();
        if (this.running === 0 && this.waiting.length === 0) {
          for (const resolve of this.idleWaiters.splice(0)) resolve();
        }
      });
    }
  }

  private async run(label: string, job: Job, queuedMs: number): Promise<void> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), this.options.timeoutMs);
    });
    try {
      const outcome = await Promise.race([
        Promise.resolve()
          .then(() => job({ signal: controller.signal, queuedMs }))
          .then(() => "done" as const),
        timedOut,
      ]);
      if (outcome === "timeout") {
        controller.abort();
        this.counts.timedOut += 1;
        logger.warn(
          { queue: this.options.name, job: label, timeoutMs: this.options.timeoutMs },
          "job timed out",
        );
      } else {
        this.counts.done += 1;
      }
    } catch (error) {
      this.counts.failed += 1;
      logger.error({ err: error, queue: this.options.name, job: label }, "job failed");
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Lets at most `limit` calls run at once and turns the rest away straight away (no queue): for
 * work in a request, such as the chat moderation check, that must skip rather than wait.
 */
export class Limiter {
  private active = 0;
  constructor(readonly limit: number) {}

  get inUse(): number {
    return this.active;
  }

  /** A release function, or null when every slot is taken. */
  tryAcquire(): (() => void) | null {
    if (this.active >= this.limit) return null;
    this.active += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active -= 1;
    };
  }
}

/** One queue of each name per process (route handlers are bundled apart from server.ts). */
const globalForJobs = globalThis as typeof globalThis & {
  __krikbuzzJobs?: Map<string, JobQueue>;
  __krikbuzzLimiters?: Map<string, Limiter>;
};

export function jobQueue(options: JobQueueOptions): JobQueue {
  const queues = (globalForJobs.__krikbuzzJobs ??= new Map());
  let queue = queues.get(options.name);
  if (!queue) queues.set(options.name, (queue = new JobQueue(options)));
  return queue;
}

/** Every queue's numbers, for `/internal/metrics`. */
export function jobStats(): Record<string, JobStats> {
  return Object.fromEntries(
    [...(globalForJobs.__krikbuzzJobs ?? [])].map(([name, queue]) => [name, queue.stats]),
  );
}

export function limiter(name: string, limit: number): Limiter {
  const limiters = (globalForJobs.__krikbuzzLimiters ??= new Map());
  let found = limiters.get(name);
  if (!found) limiters.set(name, (found = new Limiter(limit)));
  return found;
}
