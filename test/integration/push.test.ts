import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobQueue } from "@/server/jobs/queue";
import { keys } from "@/server/lib/keys";
import { getRedis } from "@/server/lib/redis";
import {
  pushCollection,
  saveSubscription,
  sendToMatch,
  setPushSender,
  type PushSender,
} from "@/server/services/push";
import { DEMO_MATCH_ID } from "@/server/services/matches";
import { DESERT_HAWKS, MONSOON_KINGS } from "@/server/sim/rosters";
import { bowlNext } from "@/server/sim/writer";
import { connectIntegrationServices, createMatch } from "../support/integration-helpers";

connectIntegrationServices();

const WICKET = { runsBat: 0, extras: { type: null, runs: 0 }, wicket: { kind: "bowled" } } as const;
const DOT = { runsBat: 0, extras: { type: null, runs: 0 }, wicket: null } as const;

const idle = () =>
  jobQueue({ name: "push", concurrency: 1, timeoutMs: 120_000, maxQueued: 3 }).idle();

const endpoint = (n: number | string) => `https://fcm.googleapis.com/fcm/send/test-${n}`;
const subscribe = (matchId: string, n: number | string, userId: string | null = null) =>
  saveSubscription(
    { matchId, subscription: { endpoint: endpoint(n), keys: { p256dh: "p", auth: "a" } } },
    userId,
  );

let sent: Array<{ endpoint: string; payload: { title: string; body: string; url: string } }>;
let fail: (endpoint: string) => number | null;

beforeEach(async () => {
  sent = [];
  fail = () => null;
  const fake: PushSender = async (sub, payload) => {
    const status = fail(sub.endpoint);
    if (status) throw Object.assign(new Error(`push ${status}`), { statusCode: status });
    sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
  };
  setPushSender(fake);
  await pushCollection().deleteMany({});
  const throttles = await getRedis().keys(keys.pushThrottle("*"));
  if (throttles.length) await getRedis().del(...throttles);
});
afterEach(() => setPushSender(undefined));

describe("wicket push (§13.11 Extra 1)", () => {
  it("keeps one row per browser: subscribing again moves it to the new match", async () => {
    await subscribe("m1", 1, "fan-1");
    await subscribe("m2", 1);
    const rows = await pushCollection()
      .find({ endpoint: endpoint(1) })
      .toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ matchId: "m2", userId: "fan-1", keys: { p256dh: "p" } });
  });

  it("sends one alert per subscriber when a wicket falls, and nothing for other balls", async () => {
    const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 2);
    await subscribe(matchId, "a");
    await subscribe(matchId, "b");
    await subscribe("other-match", "c");

    await bowlNext(matchId, DOT);
    await idle();
    expect(sent).toEqual([]);

    await bowlNext(matchId, WICKET);
    await idle();
    expect(sent.map((s) => s.endpoint).sort()).toEqual([endpoint("a"), endpoint("b")]);
    expect(sent[0]!.payload).toMatchObject({ title: "Krikbuzz Live", url: `/match/${matchId}` });
    // "WICKET! Sharma b Anderson 45(32) — IND 104/3 (12.4)"
    expect(sent[0]!.payload.body).toMatch(/^WICKET! \S+ b \S+ 0\(2\) — [A-Z]{3} 0\/1 \(0\.2\)$/u);
  });

  it("deletes subscriptions the push service says are gone, and keeps the rest", async () => {
    await subscribe("m-gone", 1);
    await subscribe("m-gone", 2);
    await subscribe("m-gone", 3);
    fail = (e) => (e === endpoint(1) ? 410 : e === endpoint(2) ? 404 : null);
    const result = await sendToMatch("m-gone", {
      title: "t",
      body: "b",
      url: "/",
      tag: "x",
    });
    expect(result).toMatchObject({ sent: 1, removed: 2, failed: 0 });
    expect(await pushCollection().countDocuments({ matchId: "m-gone" })).toBe(1);
  });

  it("keeps a subscription after other errors (e.g. the service is down)", async () => {
    await subscribe("m-err", 1);
    fail = () => 503;
    expect(await sendToMatch("m-err", { title: "t", body: "b", url: "/", tag: "x" })).toMatchObject(
      { sent: 0, failed: 1, removed: 0 },
    );
    expect(await pushCollection().countDocuments({ matchId: "m-err" })).toBe(1);
  });

  it("on the looping demo, sends each subscriber at most one alert per 2 minutes", async () => {
    await subscribe(DEMO_MATCH_ID, 1);
    const message = { title: "t", body: "b", url: "/", tag: "x" };
    expect(await sendToMatch(DEMO_MATCH_ID, message)).toMatchObject({ sent: 1, throttled: 0 });
    expect(await sendToMatch(DEMO_MATCH_ID, message)).toMatchObject({ sent: 0, throttled: 1 });
    await subscribe(DEMO_MATCH_ID, 2); // a new subscriber still gets the next one
    expect(await sendToMatch(DEMO_MATCH_ID, message)).toMatchObject({ sent: 1, throttled: 1 });

    // Other matches are not limited.
    await subscribe("m-busy", 9);
    await sendToMatch("m-busy", message);
    expect(await sendToMatch("m-busy", message)).toMatchObject({ sent: 1, throttled: 0 });
  });

  it("sends to many subscribers in batches", async () => {
    const matchId = "m-many";
    await pushCollection().insertMany(
      Array.from({ length: 450 }, (_, i) => ({
        matchId,
        endpoint: endpoint(`many-${i}`),
        keys: { p256dh: "p", auth: "a" },
        createdAt: new Date(),
      })),
    );
    const result = await sendToMatch(matchId, { title: "t", body: "b", url: "/", tag: "x" });
    expect(result.sent).toBe(450);
    expect(new Set(sent.map((s) => s.endpoint)).size).toBe(450);
  });

  it("does nothing when push is not set up (no VAPID keys)", async () => {
    setPushSender(null);
    await subscribe("m-off", 1);
    expect(await sendToMatch("m-off", { title: "t", body: "b", url: "/", tag: "x" })).toEqual({
      sent: 0,
      failed: 0,
      removed: 0,
      throttled: 0,
    });
  });
});
