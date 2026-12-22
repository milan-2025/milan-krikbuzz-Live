import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BallMessage } from "@/shared/types";
import {
  MatchFeed,
  PING_EVERY_MS,
  retryDelay,
  SILENT_AFTER_MS,
  storageKey,
  type FeedState,
  type MatchFeedOptions,
  type SocketLike,
} from "./ws";

class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  sent: string[] = [];
  closedWith: number | null = null;
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(data);
  }
  close(code = 1000) {
    this.closedWith = code;
    this.readyState = 3;
    this.onclose?.({ code });
  }
  // test helpers
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({ code: 1006 });
  }
}

const ball = (seq: number) => ({ type: "ball", seq }) as BallMessage;

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}

let sockets: FakeSocket[];
let seen: number[];
let states: FeedState[];
let storage: MemoryStorage;
let feed: MatchFeed;

function startFeed(overrides: Partial<MatchFeedOptions> = {}) {
  feed = new MatchFeed({
    matchId: "demo",
    baseUrl: "ws://test.local",
    onBall: (b) => seen.push(b.seq),
    onState: (s) => states.push(s),
    fetchBallsSince: async () => [],
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    storage,
    random: () => 0.5,
    now: () => Date.now(),
    isOnline: () => true,
    ...overrides,
  });
  feed.start();
  return feed;
}

const current = () => sockets.at(-1)!;
const sinceOf = (socket: FakeSocket) => new URL(socket.url).searchParams.get("since");

beforeEach(() => {
  vi.useFakeTimers();
  sockets = [];
  seen = [];
  states = [];
  storage = new MemoryStorage();
});

afterEach(() => {
  feed?.stop();
  vi.useRealTimers();
});

describe("MatchFeed", () => {
  it("connects to /ws with matchId and since, and reports Live once open", () => {
    startFeed({ token: "jwt" });
    const url = new URL(current().url);
    expect(url.pathname).toBe("/ws");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      matchId: "demo",
      since: "0",
      token: "jwt",
    });
    expect(states).toEqual(["connecting"]);
    current().open();
    expect(states).toEqual(["connecting", "live"]);
  });

  it("hands over each ball once, in order, and ignores seq <= lastSeq", () => {
    startFeed();
    current().open();
    for (const seq of [1, 2, 2, 1, 3]) current().receive(ball(seq));
    expect(seen).toEqual([1, 2, 3]);
    expect(feed.lastSeq).toBe(3);
  });

  it("keeps lastSeq in localStorage and resumes from it", () => {
    startFeed();
    current().open();
    current().receive(ball(1));
    current().receive(ball(2));
    expect(storage.getItem(storageKey("demo"))).toBe("2");
    feed.stop();

    startFeed();
    expect(sinceOf(current())).toBe("2");
  });

  it("initialSeq (what the page already shows) wins over the stored value", () => {
    storage.setItem(storageKey("demo"), "900");
    startFeed({ initialSeq: 40 });
    expect(sinceOf(current())).toBe("40");
  });

  it("reconnects with since=lastSeq after a drop, with backoff and jitter", () => {
    startFeed();
    current().open();
    current().receive(ball(1));
    current().receive(ball(2));
    current().drop();
    expect(states.at(-1)).toBe("reconnecting");

    // First retry: random 0–3s (random() = 0.5 → 1.5s).
    vi.advanceTimersByTime(1_499);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    expect(sinceOf(current())).toBe("2");

    // It fails again without opening: second retry backs off (random × 1s = 0.5s) …
    current().drop();
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(3);
    current().open();
    expect(states.at(-1)).toBe("live");
  });

  it("caps the backoff at 15s and uses full jitter", () => {
    expect(retryDelay(1, () => 1)).toBe(3_000);
    expect(retryDelay(2, () => 1)).toBe(1_000);
    expect(retryDelay(3, () => 1)).toBe(2_000);
    expect(retryDelay(4, () => 1)).toBe(4_000);
    expect(retryDelay(5, () => 1)).toBe(8_000);
    expect(retryDelay(6, () => 1)).toBe(15_000);
    expect(retryDelay(20, () => 1)).toBe(15_000);
    expect(retryDelay(20, () => 0)).toBe(0);
  });

  it("says Offline when the connection drops and the phone has no network", () => {
    let online = true;
    startFeed({ isOnline: () => online });
    current().open();
    online = false;
    current().drop();
    expect(states.at(-1)).toBe("offline");
  });

  it("drops the socket when the browser goes offline, and says Live again once back", async () => {
    const browser = new EventTarget();
    vi.stubGlobal("window", browser);
    let online = true;
    try {
      startFeed({ isOnline: () => online });
      current().open();
      const before = current();
      expect(states.at(-1)).toBe("live");

      // The socket may stay open (DevTools offline mode), but it is treated as gone.
      online = false;
      browser.dispatchEvent(new Event("offline"));
      expect(states.at(-1)).toBe("offline");
      expect(before.closedWith).toBe(4002);

      online = true;
      browser.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sockets.length).toBeGreaterThan(1);
      expect(current().url).toContain("since=");
      current().open();
      expect(states.at(-1)).toBe("live");
    } finally {
      feed.stop();
      vi.unstubAllGlobals();
    }
  });

  it("opens no socket while the browser says offline, and connects once it is back", async () => {
    const browser = new EventTarget();
    vi.stubGlobal("window", browser);
    let online = false;
    try {
      startFeed({ isOnline: () => online });
      expect(sockets).toHaveLength(0);
      expect(states.at(-1)).toBe("offline");
      await vi.advanceTimersByTimeAsync(60_000); // slow retries while still offline
      expect(sockets).toHaveLength(0);

      online = true;
      browser.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sockets).toHaveLength(1);
      current().open();
      expect(states.at(-1)).toBe("live");
    } finally {
      feed.stop();
      vi.unstubAllGlobals();
    }
  });

  it("fills a gap over REST, then carries on with live balls", async () => {
    const fetchBallsSince = vi.fn(async (_id: string, since: number) =>
      [4, 3, 5].filter((s) => s > since).map(ball),
    );
    startFeed({ fetchBallsSince });
    current().open();
    current().receive(ball(1));
    current().receive(ball(2));
    current().receive(ball(6)); // 3, 4, 5 are missing
    current().receive(ball(7)); // arrives while the gap is being filled
    await vi.runOnlyPendingTimersAsync();
    expect(fetchBallsSince).toHaveBeenCalledWith("demo", 2);
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("reconnects to fill a gap that REST could not fill", async () => {
    startFeed({
      fetchBallsSince: async () => {
        throw new Error("offline");
      },
    });
    current().open();
    current().receive(ball(1));
    current().receive(ball(5));
    await vi.runOnlyPendingTimersAsync();
    expect(seen).toEqual([1]);
    expect(sockets[0]!.closedWith).toBe(4001);
    vi.advanceTimersByTime(3_000);
    expect(sinceOf(current())).toBe("1");
  });

  it("pings every 25s and passes other messages on", () => {
    const messages: unknown[] = [];
    startFeed({ onMessage: (m) => messages.push(m) });
    current().open();
    vi.advanceTimersByTime(PING_EVERY_MS);
    expect(current().sent).toEqual(['{"type":"ping"}']);
    current().receive({ type: "pong" });
    current().receive({ type: "status", status: "live", cycle: 1, innings: 1 });
    expect(messages).toEqual([{ type: "status", status: "live", cycle: 1, innings: 1 }]);
  });

  it("treats 60s of silence as a dead connection and reconnects", () => {
    startFeed();
    current().open();
    vi.advanceTimersByTime(SILENT_AFTER_MS + PING_EVERY_MS);
    expect(sockets[0]!.closedWith).toBe(4000);
    expect(states.at(-1)).toBe("reconnecting");
  });

  it("ignores messages that are not JSON", () => {
    startFeed();
    current().open();
    current().onmessage?.({ data: "not json" });
    current().receive(ball(1));
    expect(seen).toEqual([1]);
  });

  it("stops cleanly: no reconnect after stop()", () => {
    startFeed();
    current().open();
    feed.stop();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });
});
