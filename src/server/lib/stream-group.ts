import type { Redis } from "ioredis";

export type StreamEntry = [id: string, fields: string[]];

/**
 * One copy's view of a Redis stream consumer group, shared by the flushers that move data from
 * Redis to MongoDB in batches (predictions, chat). The group hands each entry to one copy; an
 * entry is acknowledged (and deleted) only after MongoDB has it, and entries a crashed copy read
 * but never acknowledged are taken over by another copy.
 */
export class StreamGroup {
  private ready = false;

  constructor(
    private readonly redis: Redis,
    readonly stream: string,
    readonly group: string,
    /** This copy's name in the group (INSTANCE_ID: stable across restarts). */
    private readonly consumer: string,
  ) {}

  async ensure(): Promise<void> {
    if (this.ready) return;
    try {
      // "0": also picks up entries added before the group existed.
      await this.redis.xgroup("CREATE", this.stream, this.group, "0", "MKSTREAM");
    } catch (error) {
      if (!(error instanceof Error && error.message.includes("BUSYGROUP"))) throw error;
    }
    this.ready = true;
  }

  /** Call when a command failed: a NOGROUP error (stream deleted) makes the next tick recreate it. */
  noteError(error: unknown): void {
    if (error instanceof Error && error.message.includes("NOGROUP")) this.ready = false;
  }

  /** Entries another consumer read but has not acknowledged for `idleMs`. */
  async reclaim(idleMs: number, count: number): Promise<StreamEntry[]> {
    const reply = (await this.redis.xautoclaim(
      this.stream,
      this.group,
      this.consumer,
      idleMs,
      "0-0",
      "COUNT",
      count,
    )) as [string, StreamEntry[], ...unknown[]];
    return reply[1] ?? [];
  }

  async readNew(count: number): Promise<StreamEntry[]> {
    const reply = (await this.redis.xreadgroup(
      "GROUP",
      this.group,
      this.consumer,
      "COUNT",
      count,
      "STREAMS",
      this.stream,
      ">",
    )) as Array<[stream: string, entries: StreamEntry[]]> | null;
    return reply?.[0]?.[1] ?? [];
  }

  async ackAndDelete(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.redis
      .multi()
      .xack(this.stream, this.group, ...ids)
      .xdel(this.stream, ...ids)
      .exec();
  }
}

/** A stream entry's flat [field, value, …] list as a map. */
export function entryFields(fields: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (let i = 0; i + 1 < fields.length; i += 2) map.set(fields[i]!, fields[i + 1]!);
  return map;
}
