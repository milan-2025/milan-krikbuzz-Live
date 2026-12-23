import { createHash } from "node:crypto";
import type { Collection } from "mongodb";
import { sendNotification } from "web-push";
import { surname, type Scoreboard } from "@/shared/scoreboard";
import type { BallMessage } from "@/shared/types";
import type { PushSubscribeInput } from "@/shared/schemas";
import { jobQueue } from "@/server/jobs/queue";
import { getConfig } from "@/server/lib/config";
import { keys } from "@/server/lib/keys";
import { logger } from "@/server/lib/logger";
import { getDb } from "@/server/lib/mongo";
import { getRedis } from "@/server/lib/redis";
import { withTimeout } from "@/server/lib/timeout";
import { DEMO_MATCH_ID } from "./matches";

/**
 * Wicket push notifications (§13.11 Extra 1). On a wicket the leader enqueues ONE job; it sends
 * to the match's subscribers in batches, a few at a time, never blocking the feed. Subscriptions
 * the push service says are gone (404/410) are deleted. On the looping demo match each
 * subscriber gets at most one wicket push per 2 minutes.
 */

export interface PushSubscriptionDoc {
  userId?: string;
  matchId: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  createdAt: Date;
}

/** Demo match: at most one wicket push per subscriber per 2 minutes. */
export const DEMO_PUSH_EVERY_MS = 2 * 60_000;
/** Subscribers read and sent per batch. */
export const PUSH_BATCH = 200;
/** Sends in flight at once, per batch. */
export const PUSH_CONCURRENCY = 25;
/** One send (the push service's reply) may take this long. */
export const PUSH_SEND_TIMEOUT_MS = 5_000;
/** The whole fan-out of one wicket. Later wickets drop older queued ones (maxQueued). */
const PUSH_JOB_TIMEOUT_MS = 120_000;
/** A wicket alert is no use later than this: the push service may drop it after. */
const PUSH_TTL_SECONDS = 120;

export function pushCollection(): Collection<PushSubscriptionDoc> {
  return getDb().collection<PushSubscriptionDoc>("pushSubscriptions");
}

/** Saves (or moves to this match) one browser's subscription. One row per endpoint. */
export async function saveSubscription(
  input: PushSubscribeInput,
  userId: string | null,
  now = new Date(),
): Promise<void> {
  const { endpoint, keys: subKeys } = input.subscription;
  await pushCollection().updateOne(
    { endpoint },
    {
      $set: {
        matchId: input.matchId,
        keys: { p256dh: subKeys.p256dh, auth: subKeys.auth },
        ...(userId ? { userId } : {}),
      },
      $setOnInsert: { endpoint, createdAt: now },
    },
    { upsert: true },
  );
}

/** "WICKET! Sharma b Anderson 45(32) — IND 104/3 (12.4)" (§13.11 Extra 1). */
export function wicketPushText(ball: BallMessage, scoreboard: Scoreboard): string | null {
  if (!ball.wicket) return null;
  const card = scoreboard.cards.find((c) => c.innings === ball.innings);
  const batter = card?.batters.find((b) => b.id === ball.wicket!.playerOutId);
  if (!card || !batter) return null;
  const { runs, wickets, overs } = ball.scoreboard;
  return `WICKET! ${surname(batter.name)} ${batter.dismissal ?? "out"} ${batter.runs}(${batter.balls}) — ${card.battingTeam} ${runs}/${wickets} (${overs})`;
}

export interface PushMessage {
  title: string;
  body: string;
  /** Opened when the notification is tapped. */
  url: string;
  /** Same tag = the newer alert replaces the older one on the phone. */
  tag: string;
}

/** How a notification is sent. Tests swap in a fake; the real one uses `web-push`. */
export type PushSender = (
  subscription: Pick<PushSubscriptionDoc, "endpoint" | "keys">,
  payload: string,
) => Promise<void>;

/** Errors from a sender carry the push service's HTTP status (web-push's WebPushError does). */
function statusOf(error: unknown): number | null {
  const code = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof code === "number" ? code : null;
}

function webPushSender(): PushSender | null {
  const config = getConfig();
  if (!config.VAPID_PUBLIC_KEY || !config.VAPID_PRIVATE_KEY || !config.VAPID_SUBJECT) return null;
  const vapidDetails = {
    subject: config.VAPID_SUBJECT,
    publicKey: config.VAPID_PUBLIC_KEY,
    privateKey: config.VAPID_PRIVATE_KEY,
  };
  return async (subscription, payload) => {
    await withTimeout(
      sendNotification(subscription, payload, {
        vapidDetails,
        TTL: PUSH_TTL_SECONDS,
        urgency: "high",
        timeout: PUSH_SEND_TIMEOUT_MS,
      }),
      PUSH_SEND_TIMEOUT_MS + 1_000,
      "web push send",
    );
  };
}

const globalForPush = globalThis as typeof globalThis & {
  __krikbuzzPushSender?: PushSender | null;
};

/** The sender in use; null when no VAPID keys are set (push is then simply off). */
function pushSender(): PushSender | null {
  if (globalForPush.__krikbuzzPushSender === undefined) {
    globalForPush.__krikbuzzPushSender = webPushSender();
  }
  return globalForPush.__krikbuzzPushSender;
}

/** Tests only: send through a fake (or `undefined` to go back to the real one). */
export function setPushSender(sender: PushSender | null | undefined): void {
  globalForPush.__krikbuzzPushSender = sender;
}

function endpointId(endpoint: string): string {
  return createHash("sha256").update(endpoint).digest("hex").slice(0, 32);
}

/** The demo's "one per 2 minutes": claims a slot per subscriber, returns those that got one. */
async function claimSlots(
  matchId: string,
  subs: PushSubscriptionDoc[],
): Promise<PushSubscriptionDoc[]> {
  if (matchId !== DEMO_MATCH_ID || subs.length === 0) return subs;
  const pipeline = getRedis().pipeline();
  for (const sub of subs) {
    pipeline.set(keys.pushThrottle(endpointId(sub.endpoint)), "1", "PX", DEMO_PUSH_EVERY_MS, "NX");
  }
  const replies = (await withTimeout(pipeline.exec(), 2_000, "push throttle")) ?? [];
  return subs.filter((_, i) => replies[i]?.[1] === "OK");
}

export interface FanOutResult {
  sent: number;
  failed: number;
  removed: number;
  throttled: number;
}

/** Sends one message to every subscriber of a match. Never throws for a single bad send. */
export async function sendToMatch(
  matchId: string,
  message: PushMessage,
  signal?: AbortSignal,
): Promise<FanOutResult> {
  const result: FanOutResult = { sent: 0, failed: 0, removed: 0, throttled: 0 };
  const sender = pushSender();
  if (!sender) return result;
  const payload = JSON.stringify(message);
  const cursor = pushCollection().find({ matchId }).batchSize(PUSH_BATCH);
  try {
    let batch: PushSubscriptionDoc[] = [];
    const flush = async () => {
      const subs = await claimSlots(matchId, batch);
      result.throttled += batch.length - subs.length;
      batch = [];
      const gone: string[] = [];
      for (let i = 0; i < subs.length && !signal?.aborted; i += PUSH_CONCURRENCY) {
        await Promise.all(
          subs.slice(i, i + PUSH_CONCURRENCY).map(async (sub) => {
            try {
              await sender({ endpoint: sub.endpoint, keys: sub.keys }, payload);
              result.sent += 1;
            } catch (error) {
              const status = statusOf(error);
              if (status === 404 || status === 410) gone.push(sub.endpoint);
              else {
                result.failed += 1;
                // Once per wicket is enough. 401/403: the VAPID keys don't match the subscription.
                if (result.failed === 1)
                  logger.warn({ matchId, status }, "a wicket push was refused");
              }
            }
          }),
        );
      }
      if (gone.length > 0) {
        await pushCollection().deleteMany({ endpoint: { $in: gone } });
        result.removed += gone.length;
      }
    };
    for await (const sub of cursor) {
      if (signal?.aborted) break;
      batch.push(sub);
      if (batch.length >= PUSH_BATCH) await flush();
    }
    if (batch.length > 0 && !signal?.aborted) await flush();
  } finally {
    await cursor.close().catch(() => {});
  }
  return result;
}

/**
 * Called by the leader after a ball is stored and broadcast. Returns at once: the sends run as a
 * background job (§3 step 5, §11.1 point 6).
 */
export function enqueueWicketPush(ball: BallMessage, scoreboard: Scoreboard): void {
  const text = wicketPushText(ball, scoreboard);
  if (!text || !pushSender()) return;
  const message: PushMessage = {
    title: "Krikbuzz Live",
    body: text,
    url: `/match/${ball.matchId}`,
    tag: `wicket:${ball.matchId}`,
  };
  jobQueue({
    name: "push",
    concurrency: 1,
    timeoutMs: PUSH_JOB_TIMEOUT_MS,
    maxQueued: 3,
  }).enqueue(`wicket push ${ball.matchId}#${ball.seq}`, async ({ signal }) => {
    const result = await sendToMatch(ball.matchId, message, signal);
    logger.info({ matchId: ball.matchId, seq: ball.seq, ...result }, "wicket push sent");
  });
}
