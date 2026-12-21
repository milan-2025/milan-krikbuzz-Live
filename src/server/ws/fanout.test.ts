import { describe, expect, it } from "vitest";
import { AcceptRate } from "./admission";
import { fanout, MAX_BUFFERED_BYTES, type FanoutTarget } from "./fanout";

class FakeSocket implements FanoutTarget {
  received: string[] = [];
  terminated = false;
  constructor(
    public bufferedAmount = 0,
    private readonly broken = false,
  ) {}
  send(data: string): void {
    if (this.broken) throw new Error("socket is broken");
    this.received.push(data);
  }
  terminate(): void {
    this.terminated = true;
  }
}

const identity = (socket: FakeSocket) => socket;

describe("fanout", () => {
  it("sends the same string to every socket", async () => {
    const sockets = Array.from({ length: 5 }, () => new FakeSocket());
    const data = JSON.stringify({ type: "ball", seq: 1 });
    await fanout(sockets, data, { socketOf: identity });
    for (const socket of sockets) {
      expect(socket.received).toHaveLength(1);
      expect(socket.received[0]).toBe(data); // the very same string, serialized once
    }
  });

  it("yields to the event loop between chunks", async () => {
    const sockets = Array.from({ length: 25 }, () => new FakeSocket());
    const sentBeforeYield: number[] = [];
    const done = fanout(sockets, "x", { socketOf: identity, chunkSize: 10 });
    // Everything in the first chunk is sent synchronously, the rest only after a setImmediate.
    sentBeforeYield.push(sockets.filter((s) => s.received.length > 0).length);
    await done;
    expect(sentBeforeYield).toEqual([10]);
    expect(sockets.every((s) => s.received.length === 1)).toBe(true);
  });

  it("drops a socket with more than 1 MB queued and still serves the others", async () => {
    const slow = new FakeSocket(MAX_BUFFERED_BYTES + 1);
    const fast = new FakeSocket();
    const dropped: FakeSocket[] = [];
    await fanout([slow, fast], "x", { socketOf: identity, dropped: (s) => dropped.push(s) });
    expect(slow.terminated).toBe(true);
    expect(slow.received).toEqual([]);
    expect(dropped).toEqual([slow]);
    expect(fast.received).toEqual(["x"]);
  });

  it("drops a socket that throws on send without failing the rest", async () => {
    const broken = new FakeSocket(0, true);
    const ok = new FakeSocket();
    await fanout([broken, ok], "x", { socketOf: identity });
    expect(broken.terminated).toBe(true);
    expect(ok.received).toEqual(["x"]);
  });

  it("skips targets that are not accepted and reports the ones sent", async () => {
    const targets = [1, 2, 3].map((seq) => ({ lastSentSeq: seq, socket: new FakeSocket() }));
    await fanout(targets, "ball 2", {
      socketOf: (t) => t.socket,
      accept: (t) => t.lastSentSeq < 2,
      sent: (t) => (t.lastSentSeq = 2),
    });
    expect(targets.map((t) => t.socket.received.length)).toEqual([1, 0, 0]);
    expect(targets.map((t) => t.lastSentSeq)).toEqual([2, 2, 3]);
  });
});

describe("AcceptRate", () => {
  it("allows a burst up to the rate, then refills over the second", () => {
    let now = 0;
    const rate = new AcceptRate(3, () => now);
    expect([1, 2, 3, 4].map(() => rate.tryAccept())).toEqual([true, true, true, false]);
    now = 334; // just over a third of a second refills one slot
    expect(rate.tryAccept()).toBe(true);
    expect(rate.tryAccept()).toBe(false);
    now = 10_000; // never more than one second's worth
    expect([1, 2, 3, 4].map(() => rate.tryAccept())).toEqual([true, true, true, false]);
  });
});
