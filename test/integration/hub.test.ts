import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ServerMessage } from "@/shared/types";
import { keys } from "@/server/lib/keys";
import { createRedisConnection, getRedis } from "@/server/lib/redis";
import { publishChat, recentChat } from "@/server/services/chat";
import type { MatchDoc } from "@/server/services/matches";
import { reportStands, seatFan, STAND_REPORT_EVERY_MS } from "@/server/services/stands";
import {
  CLOSE_CATCH_UP_FAILED,
  CLOSE_SERVICE_RESTART,
  Hub,
  MAX_CATCH_UP_BUFFER,
  type HubOptions,
} from "@/server/ws/hub";
import { DESERT_HAWKS, MONSOON_KINGS } from "@/server/sim/rosters";
import { connectIntegrationServices } from "../support/integration-helpers";
import { isBall, isStatus, refusedUpgrade, TestSocket } from "../support/ws-client";

connectIntegrationServices();

const MATCH_ID = `hub-${process.pid}`;
const match: MatchDoc = {
  _id: MATCH_ID,
  title: "Hub test",
  teamA: MONSOON_KINGS,
  teamB: DESERT_HAWKS,
  format: "T20",
  oversPerInnings: 20,
  status: "live",
  cycle: 4,
  currentInnings: 2,
  lastSeq: 0,
  createdAt: new Date(),
};

const running: Array<{ hub: Hub; server: Server; sockets: TestSocket[] }> = [];

async function startHub(overrides: Partial<HubOptions> = {}) {
  const hub = new Hub({
    subscriber: createRedisConnection("test-sub"),
    findMatch: async (id) => (id === MATCH_ID ? match : null),
    ballPages: async function* () {},
    identify: () => null,
    isShuttingDown: () => false,
    // Most tests watch balls only: fans are never seated, so no `stand` message. The chat
    // tests opt in with withStands().
    seat: () => new Promise<never>(() => {}),
    recentChat: async () => [],
    reportStands: async () => {},
    maxConnections: 100,
    acceptRatePerSec: 100,
    ...overrides,
  });
  await hub.start();
  const server = createServer((_req, res) => res.writeHead(404).end());
  server.on("upgrade", (req, socket, head) => void hub.handleUpgrade(req, socket, head));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const entry = { hub, server, sockets: [] as TestSocket[] };
  running.push(entry);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const connect = async (query: Record<string, string | number> = { matchId: MATCH_ID }) => {
    const socket = await TestSocket.open(url, query);
    entry.sockets.push(socket);
    return socket;
  };
  return { hub, url, connect };
}

const ball = (seq: number) => ({ type: "ball", seq, matchId: MATCH_ID });
const ballJson = (seq: number) => JSON.stringify(ball(seq));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A promise the test resolves by hand, to hold a backfill in the middle. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}
const publish = (message: unknown) =>
  getRedis().publish(keys.matchChannel(MATCH_ID), JSON.stringify(message));

afterEach(async () => {
  for (const { hub, server, sockets } of running.splice(0)) {
    for (const socket of sockets) socket.close();
    await hub.stop();
    await new Promise((resolve) => server.close(resolve));
  }
});

describe("Hub catch-up (§7: subscribe → buffer → backfill → flush → live)", () => {
  it("backfills stored balls after since, then goes live", async () => {
    const { connect } = await startHub({
      ballPages: async function* (_match, since) {
        yield [1, 2, 3].filter((seq) => seq > since).map(ballJson);
      },
    });
    const socket = await connect({ matchId: MATCH_ID, since: 1 });
    await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === 3);
    await publish(ball(4));
    await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === 4);
    expect(socket.messages.map((m) => (isBall(m) ? m.seq : m.type))).toEqual(["status", 2, 3, 4]);
  });

  it("keeps live messages that arrive during backfill and sends each ball once, in order", async () => {
    const held = gate();
    const { connect } = await startHub({
      ballPages: async function* () {
        yield [ballJson(1), ballJson(2)];
        await held.opened;
        yield [ballJson(3)]; // stored meanwhile, and also published live: a duplicate
      },
    });
    const socket = await connect({ matchId: MATCH_ID, since: 0 });
    await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === 2);

    await publish(ball(2));
    await publish(ball(3));
    await publish({ type: "commentary", ballSeq: 3, text: "Driven for three." });
    await publish(ball(4));
    await sleep(300); // let the hub put them in the buffer
    expect(socket.balls().map((b) => b.seq)).toEqual([1, 2]); // nothing live yet

    held.open();
    await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === 4);
    await publish(ball(5));
    await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === 5);
    expect(socket.messages.map((m) => (isBall(m) ? m.seq : m.type))).toEqual([
      "status",
      1,
      2,
      3,
      "commentary",
      4,
      5,
    ]);
  });

  it("drops a socket whose catch-up buffer overflows (the client reconnects)", async () => {
    const held = gate();
    const { connect } = await startHub({
      ballPages: async function* () {
        await held.opened;
      },
    });
    const socket = await connect();
    await socket.waitFor(isStatus);
    const pipeline = getRedis().pipeline();
    for (let seq = 1; seq <= MAX_CATCH_UP_BUFFER + 1; seq++) {
      pipeline.publish(keys.matchChannel(MATCH_ID), ballJson(seq));
    }
    await pipeline.exec();
    expect(await socket.waitForClose()).toBe(1006); // terminated, no close frame
    held.open();
  });

  it("closes with 1011 when the backfill fails, so the client retries", async () => {
    const { connect } = await startHub({
      ballPages: async function* () {
        throw new Error("MongoDB is down");
      },
    });
    const socket = await connect();
    expect(await socket.waitForClose()).toBe(CLOSE_CATCH_UP_FAILED);
  });
});

describe("Hub", () => {
  it("during a break, the status on connect says when play resumes (decision 10)", async () => {
    const at = Date.parse("2026-12-22T10:00:30.000Z");
    const { connect } = await startHub({
      findMatch: async (id) => (id === MATCH_ID ? { ...match, status: "innings_break" } : null),
      breakUntil: async () => at,
    });
    expect(await (await connect()).waitFor(isStatus)).toEqual({
      type: "status",
      status: "innings_break",
      cycle: 4,
      innings: 2,
      resumesAt: "2026-12-22T10:00:30.000Z",
    });
  });

  it("sends the status on connect, then balls published to match:<id> on Redis", async () => {
    const { connect } = await startHub();
    const socket = await connect();
    expect(await socket.waitFor(isStatus)).toEqual({
      type: "status",
      status: "live",
      cycle: 4,
      innings: 2,
    });
    await publish(ball(1));
    await publish({ type: "commentary", ballSeq: 1, text: "Pushed to cover." });
    await publish(ball(2));
    await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === 2);
    expect(socket.messages.map((m) => m.type)).toEqual(["status", "ball", "commentary", "ball"]);
  });

  it("drops balls at or below the last one sent, so nothing is sent twice", async () => {
    const { connect } = await startHub();
    const socket = await connect({ matchId: MATCH_ID, since: 5 });
    await socket.waitFor(isStatus);
    for (const seq of [4, 5, 6, 6, 3, 7]) await publish(ball(seq));
    await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === 7);
    expect(socket.balls().map((b) => b.seq)).toEqual([6, 7]);
  });

  it("refuses upgrades with 503 + Retry-After when the copy is full", async () => {
    const { url, connect } = await startHub({ maxConnections: 2 });
    await connect();
    await connect();
    const refused = await refusedUpgrade(url, { matchId: MATCH_ID });
    expect(refused).toEqual({
      status: 503,
      retryAfter: "1",
      body: { error: { code: "service_unavailable", message: expect.any(String) } },
    });
  });

  it("frees a slot when a socket closes", async () => {
    const { connect, hub } = await startHub({ maxConnections: 1 });
    const first = await connect();
    first.close();
    await expect.poll(() => hub.size).toBe(0);
    await connect();
  });

  it("refuses upgrades with 503 above the accept rate", async () => {
    const { url, connect } = await startHub({ acceptRatePerSec: 2 });
    await connect();
    await connect();
    expect((await refusedUpgrade(url, { matchId: MATCH_ID })).status).toBe(503);
  });

  it("refuses upgrades with 503 while shutting down", async () => {
    const { url } = await startHub({ isShuttingDown: () => true });
    expect((await refusedUpgrade(url, { matchId: MATCH_ID })).status).toBe(503);
  });

  it("closes open sockets with 1012 (service restart) on stop", async () => {
    const { hub, connect } = await startHub();
    const sockets = await Promise.all([connect(), connect(), connect()]);
    const closed = Promise.all(sockets.map((socket) => socket.waitForClose(8_000)));
    await hub.stop();
    expect(await closed).toEqual([
      CLOSE_SERVICE_RESTART,
      CLOSE_SERVICE_RESTART,
      CLOSE_SERVICE_RESTART,
    ]);
  });
});

describe("Hub chat stands (§11.4 point 5)", () => {
  let copy = 0;
  /** Real Redis stands for this hub, as server.ts wires them, under a fresh copy name. */
  const withStands = (standSize: number, instanceId = `hub-copy-${process.pid}-${++copy}`) =>
    ({
      seat: (matchId, userId) =>
        seatFan(matchId, userId, true, { redis: getRedis(), instanceId, standSize }),
      recentChat: (matchId, stand) => recentChat(getRedis(), matchId, stand),
      reportStands: (matchId, counts) => reportStands(getRedis(), matchId, instanceId, counts),
      identify: (token) => (token.startsWith("user-") ? token : null),
    }) satisfies Partial<HubOptions>;

  const isStand = (m: ServerMessage): m is Extract<ServerMessage, { type: "stand" }> =>
    m.type === "stand";
  const isChat = (m: ServerMessage): m is Extract<ServerMessage, { type: "chat" }> =>
    m.type === "chat";
  const say = (stand: string, text: string, userId = "user-x") =>
    publishChat(getRedis(), { matchId: MATCH_ID, stand, userId, name: "Asha", text });

  beforeEach(async () => {
    const redis = getRedis();
    const stale = await redis.keys(`*${MATCH_ID}*`);
    if (stale.length > 0) await redis.del(...stale);
  });

  it("seats fans in stand A, counting them, and tells each fan right after connecting", async () => {
    const { connect } = await startHub(withStands(10));
    const first = await connect();
    expect(await first.waitFor(isStand)).toEqual({ type: "stand", stand: "A", fans: 1 });
    const second = await connect();
    expect(await second.waitFor(isStand)).toEqual({ type: "stand", stand: "A", fans: 2 });
  });

  it("opens stand B when A is full, and a signed-in fan keeps their stand after reconnecting", async () => {
    const { connect } = await startHub(withStands(1));
    const asha = await connect({ matchId: MATCH_ID, token: "user-asha" });
    expect((await asha.waitFor(isStand)).stand).toBe("A");
    const ravi = await connect({ matchId: MATCH_ID, token: "user-ravi" });
    expect((await ravi.waitFor(isStand)).stand).toBe("B");

    asha.close();
    const back = await connect({ matchId: MATCH_ID, token: "user-asha" });
    expect((await back.waitFor(isStand)).stand).toBe("A");
  });

  it("sends chat only to its stand, in 500 ms batches, as { type, stand, messages }", async () => {
    const { connect } = await startHub(withStands(1));
    const inA = await connect();
    await inA.waitFor(isStand);
    const inB = await connect();
    expect((await inB.waitFor(isStand)).stand).toBe("B");

    const sent = await Promise.all([say("A", "one"), say("A", "two"), say("A", "three")]);
    const batch = await inA.waitFor(isChat);
    expect(batch.stand).toBe("A");
    expect(batch.messages).toEqual(sent);
    await sleep(800);
    expect(inA.messages.filter(isChat)).toHaveLength(1);
    expect(inB.messages.filter(isChat)).toHaveLength(0);
  });

  it("sends the stand's recent messages, oldest first, to a fan who connects", async () => {
    const { connect } = await startHub(withStands(10));
    const earlier = [await say("A", "first"), await say("A", "second")];
    const socket = await connect();
    await socket.waitFor(isStand);
    expect((await socket.waitFor(isChat)).messages).toEqual(earlier);
  });

  it("counts fans across copies, and a fan who leaves drops out at the next report", async () => {
    const a = await startHub(withStands(10));
    const b = await startHub(withStands(10));
    const onA = await a.connect();
    await onA.waitFor(isStand);
    const onB = await b.connect();
    expect(await onB.waitFor(isStand)).toMatchObject({ stand: "A", fans: 2 });

    // The report every 5s replaces each copy's counts with the sockets it really has.
    onA.close();
    await sleep(STAND_REPORT_EVERY_MS + 1_000);
    const next = await b.connect();
    expect(await next.waitFor(isStand)).toMatchObject({ stand: "A", fans: 2 });
  });

  it("doesn't count a fan's previous visit when they refresh the page", async () => {
    const instance = await startHub(withStands(10));
    let page = await instance.connect();
    expect(await page.waitFor(isStand)).toMatchObject({ fans: 1 });
    for (let refresh = 0; refresh < 3; refresh++) {
      page.close();
      await sleep(400);
      page = await instance.connect();
      expect(await page.waitFor(isStand)).toMatchObject({ stand: "A", fans: 1 });
    }

    // Also when somebody else is watching: the room itself then stays open.
    const friend = await instance.connect();
    expect(await friend.waitFor(isStand)).toMatchObject({ fans: 2 });
    page.close();
    await sleep(400);
    page = await instance.connect();
    expect(await page.waitFor(isStand)).toMatchObject({ fans: 2 });
  });

  it("still sends balls when seating fails", async () => {
    const { connect } = await startHub({
      seat: () => Promise.reject(new Error("redis down")),
      ballPages: async function* () {
        yield [ballJson(1)];
      },
    });
    const socket = await connect();
    await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === 1);
    await publish(ball(2));
    await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === 2);
    expect(socket.messages.some(isStand)).toBe(false);
  });
});
