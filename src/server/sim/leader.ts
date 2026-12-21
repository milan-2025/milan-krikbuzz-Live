import type { Redis } from "ioredis";
import { logger } from "@/server/lib/logger";
import { defineScript, runScript } from "@/server/lib/redis-script";

/** Extends the lock only if we still hold it. */
const RENEW = defineScript(`
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
return 0
`);

const RELEASE = defineScript(`
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`);

export interface LeaderOptions {
  redis: Redis;
  key: string;
  /** Unique per process. */
  instanceId: string;
  /** Lock lifetime: how long a dead leader blocks the others (§9.2: 10s). */
  ttlMs?: number;
  /** How often the leader renews and the others try to take over (§9.2: 3s). */
  renewMs?: number;
  onElected: () => void;
  onDemoted: () => void;
}

/**
 * Exactly one holder across all app copies (architecture.md §9.2):
 * `SET key <instanceId> NX PX 10000`, renewed every 3s. If the leader dies, the key expires and
 * another copy takes it within about 10s.
 */
export class LeaderElection {
  private readonly ttlMs: number;
  private readonly renewMs: number;
  private timer: NodeJS.Timeout | undefined;
  private leader = false;
  private lastRenewedAt = 0;
  private stopped = false;

  constructor(private readonly options: LeaderOptions) {
    this.ttlMs = options.ttlMs ?? 10_000;
    this.renewMs = options.renewMs ?? 3_000;
  }

  get isLeader(): boolean {
    return this.leader;
  }

  start(): void {
    this.stopped = false;
    void this.beat();
  }

  /** Stops campaigning. With `release`, hands the lock over straight away (graceful shutdown). */
  async stop({ release = true } = {}): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    const wasLeader = this.leader;
    this.setLeader(false);
    if (wasLeader && release) {
      await runScript(
        this.options.redis,
        RELEASE,
        [this.options.key],
        [this.options.instanceId],
      ).catch((error: unknown) => logger.warn({ err: error }, "could not release leader lock"));
    }
  }

  private async beat(): Promise<void> {
    try {
      if (this.leader) {
        const renewed = await runScript(
          this.options.redis,
          RENEW,
          [this.options.key],
          [this.options.instanceId, this.ttlMs],
        );
        if (renewed === 1) this.lastRenewedAt = Date.now();
        else this.setLeader(false);
      } else {
        const taken = await this.options.redis.set(
          this.options.key,
          this.options.instanceId,
          "PX",
          this.ttlMs,
          "NX",
        );
        if (taken === "OK") {
          this.lastRenewedAt = Date.now();
          this.setLeader(true);
        }
      }
    } catch (error) {
      logger.warn({ err: error, key: this.options.key }, "leader heartbeat failed");
      // Without Redis we can't renew. Step down once the lock would have expired anyway,
      // so two leaders can never run at once.
      if (this.leader && Date.now() - this.lastRenewedAt >= this.ttlMs) this.setLeader(false);
    }
    if (!this.stopped) this.timer = setTimeout(() => void this.beat(), this.renewMs);
  }

  private setLeader(leader: boolean): void {
    if (leader === this.leader) return;
    this.leader = leader;
    logger.info(
      { key: this.options.key, instanceId: this.options.instanceId, leader },
      leader ? "elected leader" : "no longer leader",
    );
    try {
      if (leader) this.options.onElected();
      else this.options.onDemoted();
    } catch (error) {
      logger.error({ err: error }, "leader callback failed");
    }
  }
}
