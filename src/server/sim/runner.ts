import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import { keys } from "@/server/lib/keys";
import { retryPendingScoring } from "@/server/services/scoring";
import { logger } from "@/server/lib/logger";
import { breakUntil, getIntervalMs, isPaused } from "./controls";
import { LeaderElection } from "./leader";
import { bowlNext } from "./writer";

export interface SimRunnerOptions {
  redis: Redis;
  matchId: string;
  instanceId: string;
  ttlMs?: number;
  renewMs?: number;
}

/**
 * Runs the ball loop for one match, but only while this copy is the elected leader (§9.2).
 * A failing tick is logged and the loop carries on; it never throws into the process.
 */
export class SimRunner {
  private readonly election: LeaderElection;
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private inFlight: Promise<void> | undefined;

  constructor(private readonly options: SimRunnerOptions) {
    this.election = new LeaderElection({
      redis: options.redis,
      key: keys.simLeader(options.matchId),
      // Unique even when several copies share an INSTANCE_ID (e.g. local dev).
      instanceId: `${options.instanceId}:${process.pid}:${randomUUID().slice(0, 8)}`,
      ttlMs: options.ttlMs,
      renewMs: options.renewMs,
      onElected: () => this.startLoop(),
      onDemoted: () => this.stopLoop(),
    });
  }

  get isLeader(): boolean {
    return this.election.isLeader;
  }

  start(): void {
    this.election.start();
  }

  /** Graceful shutdown: finish the ball being written, then hand the lock over. */
  async stop({ release = true } = {}): Promise<void> {
    this.stopLoop();
    await this.inFlight;
    await this.election.stop({ release });
  }

  private startLoop(): void {
    if (this.running) return;
    this.running = true;
    this.schedule(0);
  }

  private stopLoop(): void {
    this.running = false;
    clearTimeout(this.timer);
  }

  private schedule(delayMs: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      this.inFlight = this.tick().finally(() => {
        this.inFlight = undefined;
      });
    }, delayMs);
  }

  private async tick(): Promise<void> {
    const startedAt = Date.now();
    let interval = 2500;
    try {
      interval = await getIntervalMs(this.options.matchId);
      // Decision 10: nothing is bowled during the break after an innings.
      const waiting =
        (await isPaused(this.options.matchId)) || (await breakUntil(this.options.matchId)) !== null;
      if (!waiting && this.election.isLeader) {
        await bowlNext(this.options.matchId);
      }
      if (this.election.isLeader) {
        // In the background, so a slow retry never delays the next ball.
        retryPendingScoring(this.options.matchId).catch((error: unknown) =>
          logger.error({ err: error }, "checking pending over scores failed"),
        );
      }
    } catch (error) {
      logger.error({ err: error, matchId: this.options.matchId }, "simulator tick failed");
    }
    this.schedule(Math.max(0, interval - (Date.now() - startedAt)));
  }
}
