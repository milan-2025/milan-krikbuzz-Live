import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { BallMessage } from "@/shared/types";
import { adminToken, baseUrl, baseUrlB, getJson } from "../support/http";
import { isBall, isStatus, TestSocket } from "../support/ws-client";

type Ball = BallMessage;

let admin: string;
const open: TestSocket[] = [];

const connect = async (url: string, query: Record<string, string | number>) => {
  const socket = await TestSocket.open(url, query);
  open.push(socket);
  return socket;
};

/** Bowls one ball now through the admin control on the given copy; returns its seq. */
const bowl = async (url = baseUrl()) => {
  const res = await fetch(`${url}/api/matches/demo/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${admin}` },
    body: JSON.stringify({ action: "next" }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { ball: Ball }).ball.seq;
};

const storedBalls = async (since = 0) =>
  (await getJson<{ balls: Ball[] }>(`/api/matches/demo/balls?since=${since}`)).body.balls;

const ballWithSeq =
  (seq: number) =>
  (m: Parameters<typeof isBall>[0]): m is Ball =>
    isBall(m) && m.seq === seq;

/** Every seq from `first` on, each exactly one more than the one before. */
function expectConsecutiveFrom(seqs: number[], first: number) {
  expect(seqs[0]).toBe(first);
  seqs.forEach((seq, i) => expect(seq).toBe(first + i));
}

beforeAll(async () => {
  admin = await adminToken();
  // Make sure there is some history to catch up on.
  for (let i = 0; i < 8; i++) await bowl();
});

afterEach(() => {
  for (const socket of open.splice(0)) socket.close();
});

describe("GET /ws?since= — reconnect + catch-up (§7)", () => {
  it("sends every missed ball after since, in order, then carries on live", async () => {
    const latest = (await storedBalls()).at(-1)!.seq;
    const since = latest - 7;
    const socket = await connect(baseUrl(), { matchId: "demo", since });
    await socket.waitFor(ballWithSeq(latest));
    // The match's status before any ball. Chat's `stand` is prepared beside it and may come first.
    const feed = socket.messages.filter((m) => m.type === "status" || m.type === "ball");
    expect(feed[0]?.type).toBe("status");

    const next = await bowl();
    await socket.waitFor(ballWithSeq(next));
    expectConsecutiveFrom(
      socket.balls().map((b) => b.seq),
      since + 1,
    );
  });

  it("with since=0 sends the whole history, the same JSON as GET /balls", async () => {
    const stored = await storedBalls();
    const socket = await connect(baseUrl(), { matchId: "demo", since: 0 });
    await socket.waitFor(ballWithSeq(stored.at(-1)!.seq));
    expect(socket.balls().slice(0, stored.length)).toEqual(stored);
  });

  it("loses nothing when balls are written while fans are catching up", async () => {
    const since = (await storedBalls()).at(-1)!.seq - 5;
    // Fans connect while new balls are being written at the same moment.
    const [fans, bowled] = await Promise.all([
      Promise.all([1, 2, 3, 4].map(() => connect(baseUrl(), { matchId: "demo", since }))),
      (async () => [await bowl(), await bowl(), await bowl()])(),
    ]);
    const last = bowled.at(-1)!;
    for (const fan of fans) {
      await fan.waitFor(ballWithSeq(last));
      expectConsecutiveFrom(
        fan.balls().map((b) => b.seq),
        since + 1,
      );
    }
  });

  it("a fan already up to date gets only the status, then live balls", async () => {
    const latest = (await storedBalls()).at(-1)!.seq;
    const socket = await connect(baseUrl(), { matchId: "demo", since: latest });
    await socket.waitFor(isStatus);
    const next = await bowl();
    await socket.waitFor(ballWithSeq(next));
    expectConsecutiveFrom(
      socket.balls().map((b) => b.seq),
      latest + 1,
    );
  });
});

describe.skipIf(!baseUrlB())("two app copies (§7 Scaling the hub)", () => {
  it("a ball written through copy A reaches a fan connected to copy B", async () => {
    const latest = (await storedBalls()).at(-1)!.seq;
    const onB = await connect(baseUrlB(), { matchId: "demo", since: latest });
    await onB.waitFor(isStatus);
    const seq = await bowl(baseUrl());
    const got = await onB.waitFor(ballWithSeq(seq));
    expect(got).toEqual((await storedBalls(seq - 1))[0]);
  });

  it("and the other way round, B to A", async () => {
    const latest = (await storedBalls()).at(-1)!.seq;
    const onA = await connect(baseUrl(), { matchId: "demo", since: latest });
    await onA.waitFor(isStatus);
    const seq = await bowl(baseUrlB());
    await onA.waitFor(ballWithSeq(seq));
  });

  it("a fan reconnecting to the other copy catches up with no gap", async () => {
    const since = (await storedBalls()).at(-1)!.seq;
    const onA = await connect(baseUrl(), { matchId: "demo", since });
    const first = await bowl();
    await onA.waitFor(ballWithSeq(first));
    onA.close(); // the fan's copy goes away …

    const missed = [await bowl(), await bowl()];
    // … and the load balancer sends them to copy B with their last seq.
    const lastSeen = onA.balls().at(-1)!.seq;
    const onB = await connect(baseUrlB(), { matchId: "demo", since: lastSeen });
    await onB.waitFor(ballWithSeq(missed[1]!));
    expectConsecutiveFrom(
      onB.balls().map((b) => b.seq),
      lastSeen + 1,
    );
  });
});

describe("REST and WS agree", () => {
  it("GET /balls?since= returns exactly what a socket backfills", async () => {
    const since = (await storedBalls()).at(-1)!.seq - 3;
    const { body } = await getJson<{ balls: Ball[] }>(`/api/matches/demo/balls?since=${since}`);
    const socket = await connect(baseUrl(), { matchId: "demo", since });
    await socket.waitFor(ballWithSeq(body.balls.at(-1)!.seq));
    expect(socket.balls().slice(0, body.balls.length)).toEqual(body.balls);
  });
});
