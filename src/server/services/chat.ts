import { ObjectId, type Collection } from "mongodb";
import type { Redis } from "ioredis";
import type { ChatMessage } from "@/shared/types";
import { keys } from "@/server/lib/keys";
import { logger } from "@/server/lib/logger";
import { getDb, onlyDuplicateKeys } from "@/server/lib/mongo";
import { defineScript, runScript } from "@/server/lib/redis-script";
import { entryFields, StreamGroup, type StreamEntry } from "@/server/lib/stream-group";
import { withTimeout } from "@/server/lib/timeout";

/** §5 `chatMessages`. Only messages that passed moderation are stored. */
export interface ChatMessageDoc {
  _id: ObjectId;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: Date;
}

export function chatCollection(): Collection<ChatMessageDoc> {
  return getDb().collection<ChatMessageDoc>("chatMessages");
}

/** §12 "Data retention": chat is kept for 7 days (a TTL index on createdAt). */
export const CHAT_KEPT_SECONDS = 7 * 24 * 60 * 60;
/** §8 M5: 5 messages per 10 seconds per user per match. */
export const CHAT_RATE_LIMIT = 5;
export const CHAT_RATE_WINDOW_MS = 10_000;
/** Messages a fan sees from their stand when they connect. */
export const RECENT_CHAT = 50;
const RECENT_KEPT_SECONDS = 24 * 60 * 60;
/** If MongoDB is down for long, the stream stops growing past this (oldest dropped). */
const STREAM_MAX = 1_000_000;

/**
 * One atomic step for an approved message: publish it to the stand straight away, keep it in
 * the stand's recent list, and queue it for MongoDB. Nothing is published that isn't queued.
 */
const PUBLISH_CHAT = defineScript(`
local recent, stream = KEYS[1], KEYS[2]
local json, channel = ARGV[1], ARGV[2]
redis.call('LPUSH', recent, json)
redis.call('LTRIM', recent, 0, tonumber(ARGV[3]) - 1)
redis.call('EXPIRE', recent, ARGV[4])
redis.call('XADD', stream, 'MAXLEN', '~', ARGV[5], '*',
  'id', ARGV[6], 'matchId', ARGV[7], 'userId', ARGV[8], 'name', ARGV[9],
  'text', ARGV[10], 'createdAt', ARGV[11])
redis.call('PUBLISH', channel, json)
return 1
`);

export interface NewChatMessage {
  matchId: string;
  stand: string;
  userId: string;
  name: string;
  text: string;
}

/** Publishes an approved message to its stand and queues it for MongoDB. */
export async function publishChat(
  redis: Redis,
  input: NewChatMessage,
  now = new Date(),
): Promise<ChatMessage> {
  const message: ChatMessage = {
    id: new ObjectId().toHexString(),
    userId: input.userId,
    name: input.name,
    text: input.text,
    createdAt: now.toISOString(),
  };
  await runScript(
    redis,
    PUBLISH_CHAT,
    [keys.chatRecent(input.matchId, input.stand), keys.chatStream()],
    [
      JSON.stringify(message),
      keys.chatChannel(input.matchId, input.stand),
      RECENT_CHAT,
      RECENT_KEPT_SECONDS,
      STREAM_MAX,
      message.id,
      input.matchId,
      message.userId,
      message.name,
      message.text,
      now.getTime(),
    ],
  );
  return message;
}

/** The stand's latest messages as ready-to-send JSON, oldest first. */
export async function recentChat(redis: Redis, matchId: string, stand: string): Promise<string[]> {
  const newestFirst = await redis.lrange(keys.chatRecent(matchId, stand), 0, RECENT_CHAT - 1);
  return newestFirst.reverse();
}

export const CHAT_FLUSH_GROUP = "chat-flushers";
/** §8 M5: `insertMany` every 500 ms. */
const FLUSH_INTERVAL_MS = 500;
const BATCH_SIZE = 1_000;
const MAX_BATCHES_PER_TICK = 20;
const RECLAIM_IDLE_MS = 30_000;
const WRITE_TIMEOUT_MS = 5_000;

export interface ChatFlusherOptions {
  redis: Redis;
  /** This copy's name in the consumer group (INSTANCE_ID). */
  consumer: string;
  intervalMs?: number;
  reclaimIdleMs?: number;
}

/**
 * Writes approved messages from the Redis stream to MongoDB with `insertMany` every 500 ms, on
 * every copy (§8 M5). Each message keeps the id fans already saw as its `_id`, so writing a
 * batch twice (a retry, or a copy taking over a crashed copy's entries) adds nothing.
 */
export class ChatFlusher {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private inFlight: Promise<void> = Promise.resolve();
  private readonly group: StreamGroup;

  constructor(private readonly options: ChatFlusherOptions) {
    this.group = new StreamGroup(
      options.redis,
      keys.chatStream(),
      CHAT_FLUSH_GROUP,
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
      logger.error({ err: error }, "chat flush failed");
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

  private async writeBatch(entries: StreamEntry[]): Promise<number> {
    if (entries.length === 0) return 0;
    const docs: ChatMessageDoc[] = [];
    for (const [id, fields] of entries) {
      const doc = toChatDoc(fields);
      if (doc) docs.push(doc);
      else logger.warn({ id }, "dropping a malformed chat stream entry");
    }
    if (docs.length > 0) {
      try {
        await withTimeout(
          chatCollection().insertMany(docs, { ordered: false }),
          WRITE_TIMEOUT_MS,
          "chat insertMany",
        );
      } catch (error) {
        if (!onlyDuplicateKeys(error)) throw error;
      }
    }
    await this.group.ackAndDelete(entries.map(([id]) => id));
    return docs.length;
  }
}

/** A stream entry's flat [field, value, …] list → the MongoDB document, or null if broken. */
export function toChatDoc(fields: string[]): ChatMessageDoc | null {
  const map = entryFields(fields);
  const id = map.get("id");
  const matchId = map.get("matchId");
  const userId = map.get("userId");
  const name = map.get("name");
  const text = map.get("text");
  const createdAt = Number(map.get("createdAt"));
  if (!id || !ObjectId.isValid(id) || !matchId || !userId || !name || !text) return null;
  if (!Number.isFinite(createdAt)) return null;
  return { _id: new ObjectId(id), matchId, userId, name, text, createdAt: new Date(createdAt) };
}
