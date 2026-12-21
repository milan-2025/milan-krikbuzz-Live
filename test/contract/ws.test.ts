import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { adminToken, baseUrl, fanToken, getJson, postJson } from "../support/http";
import { isBall, isPong, isStatus, refusedUpgrade, TestSocket } from "../support/ws-client";

let admin: string;
const open: TestSocket[] = [];

const connect = async (query: Record<string, string | number>) => {
  const socket = await TestSocket.open(baseUrl(), query);
  open.push(socket);
  return socket;
};

/** Bowls one ball straight away through the admin control; returns its seq. */
const bowl = async () => {
  const { status, body } = await postJson<{ ball: { seq: number } }>(
    "/api/matches/demo/simulate",
    { action: "next" },
    { token: admin },
  );
  expect(status).toBe(200);
  return body.ball.seq;
};

const lastSeq = async () => {
  const { body } = await getJson<{ balls: Array<{ seq: number }> }>("/api/matches/demo/balls");
  return body.balls.at(-1)?.seq ?? 0;
};

beforeAll(async () => {
  admin = await adminToken();
});

afterEach(() => {
  for (const socket of open.splice(0)) socket.close();
});

describe("GET /ws — refused upgrades use the API error shape", () => {
  it.each([
    ["no matchId", {}],
    ["a negative since", { matchId: "demo", since: -1 }],
    ["a non-number since", { matchId: "demo", since: "abc" }],
  ])("400 validation_error for %s", async (_name, query) => {
    const { status, body } = await refusedUpgrade(baseUrl(), query);
    expect(status).toBe(400);
    expect(body).toEqual({ error: { code: "validation_error", message: expect.any(String) } });
  });

  it("404 not_found for an unknown match", async () => {
    const { status, body } = await refusedUpgrade(baseUrl(), { matchId: "no-such-match" });
    expect(status).toBe(404);
    expect(body).toEqual({ error: { code: "not_found", message: expect.any(String) } });
  });
});

describe("GET /ws — live messages", () => {
  it("sends the match status right after connecting", async () => {
    const socket = await connect({ matchId: "demo" });
    const status = await socket.waitFor(isStatus);
    expect(status).toEqual({
      type: "status",
      status: expect.stringMatching(/^(live|innings_break|completed)$/),
      cycle: expect.any(Number),
      innings: expect.any(Number),
    });
    expect(status).not.toHaveProperty("seq"); // only ball messages carry seq
  });

  it("delivers every new ball in order, with no gaps and no duplicates", async () => {
    const socket = await connect({ matchId: "demo", since: await lastSeq() });
    await socket.waitFor(isStatus);
    const seqs = [await bowl(), await bowl(), await bowl()];
    await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === seqs[2]);

    // The simulator may add its own balls meanwhile; whatever arrives must be consecutive.
    const received = socket.balls().map((ball) => ball.seq);
    expect(received).toEqual(expect.arrayContaining(seqs));
    received.forEach((seq, i) => {
      if (i > 0) expect(seq).toBe(received[i - 1]! + 1);
    });
  });

  it("sends the same ball JSON as GET /balls", async () => {
    const before = await lastSeq();
    const socket = await connect({ matchId: "demo", since: before });
    await socket.waitFor(isStatus);
    const seq = await bowl();
    const live = await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === seq);
    const { body } = await getJson<{ balls: unknown[] }>(
      `/api/matches/demo/balls?since=${seq - 1}`,
    );
    expect(body.balls[0]).toEqual(live);
  });

  it("never sends a ball with seq <= since", async () => {
    const since = (await lastSeq()) + 2;
    const socket = await connect({ matchId: "demo", since });
    await socket.waitFor(isStatus);
    const seqs = [await bowl(), await bowl(), await bowl(), await bowl()];
    await socket.waitFor((m): m is typeof m => isBall(m) && m.seq === seqs[3]);
    expect(Math.min(...socket.balls().map((b) => b.seq))).toBeGreaterThan(since);
  });

  it("sends each ball to every connected fan", async () => {
    const since = await lastSeq();
    const fans = await Promise.all([1, 2, 3].map(() => connect({ matchId: "demo", since })));
    await Promise.all(fans.map((fan) => fan.waitFor(isStatus)));
    const seq = await bowl();
    const got = await Promise.all(
      fans.map((fan) => fan.waitFor((m): m is typeof m => isBall(m) && m.seq === seq)),
    );
    expect(got[1]).toEqual(got[0]);
    expect(got[2]).toEqual(got[0]);
  });
});

describe("GET /ws — client messages", () => {
  it('answers {"type":"ping"} with {"type":"pong"}', async () => {
    const socket = await connect({ matchId: "demo" });
    socket.send({ type: "ping" });
    expect(await socket.waitFor(isPong)).toEqual({ type: "pong" });
  });

  it("ignores messages that are not JSON and stays open", async () => {
    const socket = await connect({ matchId: "demo" });
    socket.send("hello?");
    socket.send({ type: "unknown" });
    socket.send({ type: "ping" });
    await socket.waitFor(isPong);
    expect(socket.closeCode).toBeNull();
  });

  it("closes the socket (1009) when a client sends more than 4 KB", async () => {
    const socket = await connect({ matchId: "demo" });
    socket.send("x".repeat(5 * 1024));
    expect(await socket.waitForClose()).toBe(1009);
  });

  it("accepts a valid token, and still connects with an invalid one", async () => {
    const withToken = await connect({ matchId: "demo", token: await fanToken() });
    const badToken = await connect({ matchId: "demo", token: "not-a-jwt" });
    await withToken.waitFor(isStatus);
    await badToken.waitFor(isStatus);
  });
});
