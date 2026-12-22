import type { BallMessage, ServerMessage } from "@/shared/types";

/** What the connection pill shows (§10): "Live" / "Reconnecting…" / "Offline". */
export type FeedState = "connecting" | "live" | "reconnecting" | "offline";

/** Every non-ball, non-pong message (status, commentary, predictions, chat …). */
export type FeedMessage = Exclude<ServerMessage, BallMessage | { type: "pong" }>;

/** §7: the client pings every 25s. */
export const PING_EVERY_MS = 25_000;
/** No message at all (not even a pong) for this long means the connection is dead. */
export const SILENT_AFTER_MS = 60_000;
/** §11.4 point 4: the first retry waits a random 0–3s. */
export const FIRST_RETRY_MAX_MS = 3_000;
/** §7: backoff 1s, 2s, 4s … at most 15s, each with full jitter (random 0…backoff). */
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 15_000;

/** The part of the browser WebSocket the feed uses (tests pass a fake). */
export interface SocketLike {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export interface MatchFeedOptions {
  matchId: string;
  /** Called once per ball, in seq order, never twice for the same seq. */
  onBall: (ball: BallMessage) => void;
  onMessage?: (message: FeedMessage) => void;
  onState?: (state: FeedState) => void;
  /**
   * The seq the page has already shown (e.g. from `GET /api/matches/:id`). It wins over the
   * stored lastSeq, so a page loaded fresh never waits for balls it already has.
   */
  initialSeq?: number;
  token?: string | null;
  /** e.g. "wss://krikbuzz.example"; defaults to the page's own origin. */
  baseUrl?: string;
  /** `GET /balls?since=` for filling a gap. */
  fetchBallsSince: (matchId: string, since: number) => Promise<BallMessage[]>;
  createSocket?: (url: string) => SocketLike;
  storage?: StorageLike | null;
  random?: () => number;
  now?: () => number;
  isOnline?: () => boolean;
}

const OPEN = 1;

export function storageKey(matchId: string): string {
  return `krikbuzz:lastSeq:${matchId}`;
}

/** The delay before reconnect attempt `attempt` (1 = first retry), with full jitter. */
export function retryDelay(attempt: number, random: () => number = Math.random): number {
  if (attempt <= 1) return random() * FIRST_RETRY_MAX_MS;
  const backoff = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (attempt - 2));
  return random() * backoff;
}

/**
 * One match's live feed: keeps a WebSocket open, reconnects with `since=lastSeq`, and hands
 * the UI every ball exactly once and in order (§7 "Client side").
 */
export class MatchFeed {
  private socket: SocketLike | null = null;
  private seq: number;
  private state: FeedState | null = null;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private lastMessageAt = 0;
  private running = false;
  /** While a gap is being filled over REST, live balls wait here. */
  private pending: BallMessage[] | null = null;
  private readonly storage: StorageLike | null;
  private readonly random: () => number;
  private readonly now: () => number;
  private readonly isOnline: () => boolean;
  private readonly onOnline = () => this.reconnectNow();
  private readonly onOffline = () => this.goneOffline();

  constructor(private readonly options: MatchFeedOptions) {
    this.storage = options.storage === undefined ? browserStorage() : options.storage;
    this.random = options.random ?? Math.random;
    this.now = options.now ?? Date.now;
    this.isOnline =
      options.isOnline ?? (() => typeof navigator === "undefined" || navigator.onLine !== false);
    this.seq = options.initialSeq ?? this.readStoredSeq();
  }

  /** The highest seq handed to `onBall` so far. */
  get lastSeq(): number {
    return this.seq;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onOnline);
      window.addEventListener("offline", this.onOffline);
    }
    this.connect();
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.retryTimer);
    this.stopPing();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.onOnline);
      window.removeEventListener("offline", this.onOffline);
    }
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onclose = null;
      socket.close(1000, "leaving");
    }
  }

  private connect(): void {
    if (!this.running) return;
    if (!this.isOnline()) {
      // The browser says there is no network: no socket until it says "online" (or the slow
      // retry finds it back). Nothing moves while offline; the saved score stays on screen.
      this.setState("offline");
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.connect(), BACKOFF_MAX_MS);
      return;
    }
    this.setState(this.attempt === 0 ? "connecting" : "reconnecting");
    const socket = (this.options.createSocket ?? browserSocket)(this.url());
    this.socket = socket;

    socket.onopen = () => {
      if (socket !== this.socket) return;
      this.attempt = 0;
      this.lastMessageAt = this.now();
      this.setState("live");
      this.startPing();
    };
    socket.onmessage = (event) => {
      if (socket !== this.socket) return;
      this.lastMessageAt = this.now();
      this.setState("live"); // a message means the connection works, whatever was said before
      this.handle(event.data);
    };
    socket.onerror = () => {
      // A close event always follows; reconnecting happens there.
    };
    socket.onclose = () => {
      if (socket !== this.socket) return;
      this.socket = null;
      this.stopPing();
      this.scheduleReconnect();
    };
  }

  private url(): string {
    const base = this.options.baseUrl ?? defaultBase();
    const url = new URL("/ws", base);
    url.searchParams.set("matchId", this.options.matchId);
    url.searchParams.set("since", String(this.seq));
    if (this.options.token) url.searchParams.set("token", this.options.token);
    return url.toString();
  }

  private scheduleReconnect(): void {
    if (!this.running) return;
    this.attempt += 1;
    this.setState(this.isOnline() ? "reconnecting" : "offline");
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), retryDelay(this.attempt, this.random));
  }

  /**
   * The browser says the network is gone. The socket is dead even if it has not closed yet (and
   * DevTools' offline mode can keep it open), so drop it: back online, a fresh connection says
   * Live again and catches up with `since`.
   */
  private goneOffline(): void {
    if (!this.running) return;
    const socket = this.socket;
    if (socket) {
      this.socket = null;
      this.stopPing();
      socket.onclose = null;
      try {
        socket.close(4002, "offline");
      } catch {
        // Already closing.
      }
    }
    this.scheduleReconnect();
  }

  /** The phone came back online: try straight away instead of waiting out the backoff. */
  private reconnectNow(): void {
    if (!this.running) return;
    if (this.socket) {
      if (this.socket.readyState === OPEN) this.setState("live");
      return; // still connecting: its open or close decides
    }
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), this.random() * 1_000);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      const socket = this.socket;
      if (!socket) return;
      if (this.now() - this.lastMessageAt > SILENT_AFTER_MS) {
        // Silent for 60s: the connection is dead even if the browser hasn't noticed.
        socket.close(4000, "no reply");
        return;
      }
      if (socket.readyState === OPEN) socket.send(JSON.stringify({ type: "ping" }));
    }, PING_EVERY_MS);
  }

  private stopPing(): void {
    clearInterval(this.pingTimer);
    this.pingTimer = undefined;
  }

  private handle(data: unknown): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(String(data)) as ServerMessage;
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null) return;
    if (message.type === "ball") return this.receiveBall(message);
    if (message.type === "pong") return;
    this.options.onMessage?.(message);
  }

  private receiveBall(ball: BallMessage): void {
    if (this.pending) {
      this.pending.push(ball);
      return;
    }
    if (ball.seq <= this.seq) return; // already shown
    if (ball.seq === this.seq + 1) return this.apply(ball);
    void this.fillGap(ball);
  }

  /** A ball arrived with seq > lastSeq + 1: fetch the missing ones over REST first. */
  private async fillGap(trigger: BallMessage): Promise<void> {
    this.pending = [trigger];
    try {
      const missing = await this.options.fetchBallsSince(this.options.matchId, this.seq);
      for (const ball of missing.sort((a, b) => a.seq - b.seq)) {
        if (ball.seq === this.seq + 1) this.apply(ball);
      }
    } catch {
      // Handled below: if the gap is still there, a reconnect backfills it.
    }
    const waiting = (this.pending ?? []).sort((a, b) => a.seq - b.seq);
    this.pending = null;
    for (const ball of waiting) {
      if (ball.seq <= this.seq) continue;
      if (ball.seq !== this.seq + 1) {
        // Still a hole: reconnect with since=lastSeq; the server's catch-up sends the rest.
        this.socket?.close(4001, "gap");
        return;
      }
      this.apply(ball);
    }
  }

  private apply(ball: BallMessage): void {
    this.seq = ball.seq;
    try {
      this.storage?.setItem(storageKey(this.options.matchId), String(ball.seq));
    } catch {
      // Storage full or blocked (private mode): memory is enough.
    }
    this.options.onBall(ball);
  }

  private readStoredSeq(): number {
    try {
      const stored = Number(this.storage?.getItem(storageKey(this.options.matchId)));
      return Number.isInteger(stored) && stored > 0 ? stored : 0;
    } catch {
      return 0;
    }
  }

  private setState(state: FeedState): void {
    if (state === this.state) return;
    this.state = state;
    this.options.onState?.(state);
  }
}

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function browserSocket(url: string): SocketLike {
  return new WebSocket(url) as unknown as SocketLike;
}

function defaultBase(): string {
  const { protocol, host } = window.location;
  return `${protocol === "https:" ? "wss:" : "ws:"}//${host}`;
}
