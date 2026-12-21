import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { keys } from "@/server/lib/keys";
import { createRedisConnection, getRedis } from "@/server/lib/redis";
import type { MatchDoc } from "@/server/services/matches";
import { CLOSE_SERVICE_RESTART, Hub, type HubOptions } from "@/server/ws/hub";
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
    identify: () => null,
    isShuttingDown: () => false,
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
const publish = (message: unknown) =>
  getRedis().publish(keys.matchChannel(MATCH_ID), JSON.stringify(message));

afterEach(async () => {
  for (const { hub, server, sockets } of running.splice(0)) {
    for (const socket of sockets) socket.close();
    await hub.stop();
    await new Promise((resolve) => server.close(resolve));
  }
});

describe("Hub", () => {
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
