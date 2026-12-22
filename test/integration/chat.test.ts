import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { keys } from "@/server/lib/keys";
import { getRedis } from "@/server/lib/redis";
import {
  CHAT_FLUSH_GROUP,
  ChatFlusher,
  chatCollection,
  publishChat,
  recentChat,
  RECENT_CHAT,
  toChatDoc,
} from "@/server/services/chat";
import {
  reportStands,
  seatFan,
  standLabel,
  STAND_REPORT_STALE_MS,
  type StandOptions,
} from "@/server/services/stands";
import { connectIntegrationServices } from "../support/integration-helpers";

connectIntegrationServices();

let matchId: string;
beforeEach(() => {
  matchId = `chat-${randomUUID().slice(0, 8)}`;
});

const copy = (instanceId: string, standSize: number, now?: number): StandOptions => ({
  redis: getRedis(),
  instanceId,
  standSize,
  now,
});

describe("standLabel", () => {
  it("names stands A … Z, then AA, AB …", () => {
    expect([1, 2, 26, 27, 28, 52, 53].map(standLabel)).toEqual([
      "A",
      "B",
      "Z",
      "AA",
      "AB",
      "AZ",
      "BA",
    ]);
  });
});

describe("seatFan (§11.4 point 5)", () => {
  it("fills a stand to CHAT_STAND_SIZE, then opens the next", async () => {
    const seats = [];
    for (let i = 0; i < 5; i++) seats.push(await seatFan(matchId, `u${i}`, true, copy("a", 2)));
    expect(seats).toEqual([
      { stand: "A", fans: 1 },
      { stand: "A", fans: 2 },
      { stand: "B", fans: 1 },
      { stand: "B", fans: 2 },
      { stand: "C", fans: 1 },
    ]);
  });

  it("puts a new fan in the least-full stand with room", async () => {
    await reportStands(
      getRedis(),
      matchId,
      "a",
      new Map([
        ["A", 9],
        ["B", 3],
        ["C", 5],
      ]),
    );
    expect(await seatFan(matchId, "new", true, copy("b", 10))).toEqual({ stand: "B", fans: 4 });
  });

  it("adds up every live copy, and forgets a copy that stopped reporting", async () => {
    const now = Date.now();
    await reportStands(getRedis(), matchId, "a", new Map([["A", 1]]), now);
    await reportStands(getRedis(), matchId, "b", new Map([["A", 1]]), now);
    expect(await seatFan(matchId, null, false, copy("c", 2, now))).toEqual({ stand: "B", fans: 0 });

    // Copy "b" went quiet: later, its fans no longer count.
    await reportStands(getRedis(), matchId, "a", new Map([["A", 1]]), now);
    const later = now + STAND_REPORT_STALE_MS + 1;
    expect(await seatFan(matchId, null, false, copy("a", 2, later))).toEqual({
      stand: "A",
      fans: 1,
    });
  });

  it("remembers a signed-in fan's stand, even once it is full; a lookup counts no one", async () => {
    expect((await seatFan(matchId, "asha", true, copy("a", 1))).stand).toBe("A");
    expect((await seatFan(matchId, "ravi", true, copy("a", 1))).stand).toBe("B");
    expect(await seatFan(matchId, "asha", false, copy("a", 1))).toEqual({ stand: "A", fans: 1 });
    expect(await seatFan(matchId, "asha", true, copy("a", 1))).toEqual({ stand: "A", fans: 2 });
    expect(await getRedis().ttl(keys.standOf(matchId, "asha"))).toBeGreaterThan(80_000);
  });

  it("does not remember fans who are not signed in", async () => {
    await seatFan(matchId, null, true, copy("a", 1));
    expect(await seatFan(matchId, null, true, copy("a", 1))).toEqual({ stand: "B", fans: 1 });
    expect(await getRedis().exists(keys.standOf(matchId, "-"))).toBe(0);
  });
});

describe("publishChat", () => {
  it("publishes to the stand channel, keeps the recent list and queues it for MongoDB", async () => {
    const listener = getRedis().duplicate();
    const heard: string[] = [];
    listener.on("message", (_channel: string, message: string) => heard.push(message));
    await listener.subscribe(keys.chatChannel(matchId, "C"));
    try {
      const message = await publishChat(getRedis(), {
        matchId,
        stand: "C",
        userId: "u1",
        name: "Asha",
        text: "What a catch!",
      });
      expect(message).toMatchObject({ userId: "u1", name: "Asha", text: "What a catch!" });
      expect(message.id).toMatch(/^[0-9a-f]{24}$/);
      await expect.poll(() => heard).toEqual([JSON.stringify(message)]);
      expect(await recentChat(getRedis(), matchId, "C")).toEqual([JSON.stringify(message)]);
      expect(await recentChat(getRedis(), matchId, "D")).toEqual([]);
    } finally {
      listener.disconnect();
    }
  });

  it("keeps only the latest RECENT_CHAT messages per stand, oldest first", async () => {
    for (let i = 0; i < RECENT_CHAT + 5; i++) {
      await publishChat(getRedis(), { matchId, stand: "A", userId: "u", name: "N", text: `m${i}` });
    }
    const recent = (await recentChat(getRedis(), matchId, "A")).map(
      (json) => (JSON.parse(json) as { text: string }).text,
    );
    expect(recent).toHaveLength(RECENT_CHAT);
    expect(recent[0]).toBe("m5");
    expect(recent.at(-1)).toBe(`m${RECENT_CHAT + 4}`);
  });
});

describe("ChatFlusher (§8 M5: insertMany in batches)", () => {
  const consumer = `chat-it-${process.pid}`;

  beforeEach(async () => {
    // Start from an empty stream, so other files' leftovers don't count here.
    await getRedis().del(keys.chatStream());
  });

  it("writes queued messages to chatMessages with the id fans saw, then clears the stream", async () => {
    const sent = [];
    for (const text of ["one", "two", "three"]) {
      sent.push(
        await publishChat(getRedis(), { matchId, stand: "A", userId: "u1", name: "Asha", text }),
      );
    }
    const flusher = new ChatFlusher({ redis: getRedis(), consumer });
    expect(await flusher.flush()).toBe(3);

    const docs = await chatCollection().find({ matchId }).sort({ createdAt: 1, _id: 1 }).toArray();
    expect(docs.map((d) => d._id.toHexString())).toEqual(sent.map((m) => m.id));
    expect(docs[0]).toMatchObject({ matchId, userId: "u1", name: "Asha", text: "one" });
    expect(docs[0]!.createdAt.toISOString()).toBe(sent[0]!.createdAt);
    expect(Object.keys(docs[0]!).sort()).toEqual(
      ["_id", "createdAt", "matchId", "name", "text", "userId"].sort(),
    );
    expect(await getRedis().xlen(keys.chatStream())).toBe(0);
  });

  it("takes over a crashed copy's unacknowledged batch, without writing anything twice", async () => {
    const message = await publishChat(getRedis(), {
      matchId,
      stand: "A",
      userId: "u1",
      name: "Asha",
      text: "hello",
    });
    // A copy reads the entry, writes it to MongoDB, and dies before acknowledging it.
    await getRedis()
      .xgroup("CREATE", keys.chatStream(), CHAT_FLUSH_GROUP, "0", "MKSTREAM")
      .catch(() => undefined);
    await getRedis().xreadgroup(
      "GROUP",
      CHAT_FLUSH_GROUP,
      "crashed",
      "COUNT",
      10,
      "STREAMS",
      keys.chatStream(),
      ">",
    );
    await chatCollection().insertOne(
      toChatDoc([
        "id",
        message.id,
        "matchId",
        matchId,
        "userId",
        "u1",
        "name",
        "Asha",
        "text",
        "hello",
        "createdAt",
        String(Date.parse(message.createdAt)),
      ])!,
    );

    const flusher = new ChatFlusher({ redis: getRedis(), consumer, reclaimIdleMs: 0 });
    await flusher.flush();
    expect(await chatCollection().countDocuments({ matchId })).toBe(1);
    expect(await getRedis().xlen(keys.chatStream())).toBe(0);
  });

  it("drops a malformed entry instead of retrying it forever", async () => {
    await getRedis().xadd(keys.chatStream(), "*", "id", "not-an-id", "matchId", matchId);
    const flusher = new ChatFlusher({ redis: getRedis(), consumer });
    expect(await flusher.flush()).toBe(0);
    expect(await getRedis().xlen(keys.chatStream())).toBe(0);
  });

  it("has the TTL (7 days) and recent-per-match indexes", async () => {
    const indexes = await chatCollection().indexes();
    expect(indexes.find((i) => i.name === "ttl_7_days")).toMatchObject({
      key: { createdAt: 1 },
      expireAfterSeconds: 7 * 24 * 60 * 60,
    });
    expect(indexes.find((i) => i.name === "match_recent")?.key).toEqual({
      matchId: 1,
      createdAt: -1,
    });
  });

  it("reads a match's recent chat with the index", async () => {
    const plan = await chatCollection()
      .find({ matchId })
      .sort({ createdAt: -1 })
      .limit(50)
      .explain("queryPlanner");
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain("match_recent");
  });
});
