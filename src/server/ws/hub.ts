import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { Redis } from "ioredis";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { ERROR_STATUS, type ErrorCode } from "@/server/lib/errors";
import { keys } from "@/server/lib/keys";
import { logger } from "@/server/lib/logger";
import { seqOf } from "@/server/services/ball-cache";
import type { MatchDoc } from "@/server/services/matches";
import { wsQuerySchema } from "@/shared/schemas";
import type { ServerMessage } from "@/shared/types";
import { AcceptRate } from "./admission";
import { fanout } from "./fanout";

/** §11.4 point 6: client → server messages are tiny (`{"type":"ping"}`). */
export const MAX_CLIENT_PAYLOAD_BYTES = 4 * 1024;
/** §7: drop a socket that has not answered for 60s. */
export const DEAD_AFTER_MS = 60_000;
/** §11.4 point 6: server pings every 30s, each socket at its own jittered time. */
export const PING_EVERY_MS = 30_000;
const SWEEP_EVERY_MS = 5_000;
/** §11.1: on shutdown, close sockets gradually over about 5s with code 1012. */
const CLOSE_SPREAD_MS = 5_000;
const CLOSE_BATCHES = 10;
export const CLOSE_SERVICE_RESTART = 1012;
/** Catch-up failed (e.g. MongoDB down): the client reconnects and tries again with `since`. */
export const CLOSE_CATCH_UP_FAILED = 1011;
/** §11.1: catch-up buffers are capped; past this the socket is dropped and reconnects. */
export const MAX_CATCH_UP_BUFFER = 500;
/** While backfilling, wait for the socket to drain below this before sending the next page. */
const BACKFILL_HIGH_WATER_BYTES = 256 * 1024;
const BACKFILL_DRAIN_TIMEOUT_MS = 10_000;

const PONG = JSON.stringify({ type: "pong" } satisfies ServerMessage);
const CHANNEL_PREFIX = keys.matchChannel("");

export interface Connection {
  readonly socket: WebSocket;
  readonly matchId: string;
  readonly userId: string | null;
  /** §7 rule 5: never send a ball with `seq <= lastSentSeq`. */
  lastSentSeq: number;
  lastSeenAt: number;
  nextPingAt: number;
  /**
   * §7 catch-up. "catching_up": live messages are kept in `buffer` while old balls are sent;
   * "live": live messages are sent straight away.
   */
  phase: "catching_up" | "live";
  buffer: Array<{ data: string; seq: number | null }>;
}

interface Room {
  connections: Set<Connection>;
  /** Upgrades still in progress for this room; it is not removed while any are. */
  joining: number;
  /** Resolves once this copy is subscribed to `match:<id>`. */
  subscribed: Promise<void>;
  /** Messages to one room go out one after another, so every socket sees them in order. */
  sending: Promise<void>;
}

export interface HubOptions {
  /** A dedicated connection: it is switched into subscriber mode. */
  subscriber: Redis;
  findMatch: (matchId: string) => Promise<MatchDoc | null>;
  /** Stored balls with seq > since, ascending, as ball JSON, in pages (Redis cache or MongoDB). */
  ballPages: (match: MatchDoc, since: number) => AsyncIterable<string[]>;
  /** Returns the user id for a valid token, else null (the token is optional, §7). */
  identify: (token: string) => string | null;
  isShuttingDown: () => boolean;
  maxConnections: number;
  acceptRatePerSec: number;
  now?: () => number;
}

/**
 * The only code that writes to sockets (§3). It gets every live message from Redis pub/sub and
 * sends it to this copy's own sockets for that match.
 */
export class Hub {
  private readonly wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: MAX_CLIENT_PAYLOAD_BYTES,
    clientTracking: false,
  });
  private readonly rooms = new Map<string, Room>();
  private readonly acceptRate: AcceptRate;
  private readonly now: () => number;
  /** Accepted sockets plus upgrades in progress, checked against the per-copy cap. */
  private reserved = 0;
  private sweepTimer: NodeJS.Timeout | undefined;
  private stopping = false;
  private stopped: Promise<void> | undefined;

  constructor(private readonly options: HubOptions) {
    this.now = options.now ?? Date.now;
    this.acceptRate = new AcceptRate(options.acceptRatePerSec);
  }

  /** Number of open sockets on this copy. */
  get size(): number {
    let total = 0;
    for (const room of this.rooms.values()) total += room.connections.size;
    return total;
  }

  async start(): Promise<void> {
    const { subscriber } = this.options;
    subscriber.on("message", (channel: string, message: string) => {
      try {
        this.onPublished(channel, message);
      } catch (error) {
        logger.error({ err: error, channel }, "could not handle a published message");
      }
    });
    if (subscriber.status === "wait") await subscriber.connect();
    this.sweepTimer = setInterval(() => this.sweep(), SWEEP_EVERY_MS);
    this.sweepTimer.unref();
  }

  /** Handles an HTTP upgrade for `/ws`. Never throws: a bad request gets an HTTP error reply. */
  async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on("error", () => socket.destroy());
    if (this.stopping || this.options.isShuttingDown()) {
      return refuse(socket, "service_unavailable", "This server is restarting. Please retry.");
    }
    if (this.reserved >= this.options.maxConnections) {
      return refuse(socket, "service_unavailable", "This server is full. Please retry.");
    }
    if (!this.acceptRate.tryAccept()) {
      return refuse(socket, "service_unavailable", "Too many new connections. Please retry.");
    }

    this.reserved += 1;
    let accepted = false;
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const query = wsQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!query.success) {
        const issue = query.error.issues[0];
        const message = issue ? `${issue.path.join(".")}: ${issue.message}` : "Invalid query.";
        return refuse(socket, "validation_error", message);
      }
      const { matchId, since, token } = query.data;
      const match = await this.options.findMatch(matchId);
      if (!match) return refuse(socket, "not_found", "This match does not exist.");
      if (socket.destroyed) return;

      const room = this.joinRoom(matchId);
      room.joining += 1;
      try {
        await room.subscribed;
        if (!socket.destroyed) {
          this.wss.handleUpgrade(req, socket, head, (ws) => {
            accepted = true;
            this.onOpen(ws, room, match, since, token ? this.options.identify(token) : null);
          });
        }
      } finally {
        room.joining -= 1;
        if (!accepted) this.leaveIfEmpty(matchId);
      }
    } catch (error) {
      logger.error({ err: error }, "websocket upgrade failed");
      refuse(socket, "internal_error", "Something went wrong. Please try again.");
    } finally {
      if (!accepted) this.reserved -= 1;
    }
  }

  /**
   * Graceful shutdown (§11.1): new upgrades are refused, then open sockets are closed with 1012
   * in batches over about 5s, so clients do not all reconnect in the same instant.
   * Calling it again returns the same promise.
   */
  stop(): Promise<void> {
    return (this.stopped ??= this.closeAll());
  }

  private async closeAll(): Promise<void> {
    this.stopping = true;
    clearInterval(this.sweepTimer);
    const all = [...this.rooms.values()].flatMap((room) => [...room.connections]);
    const batchSize = Math.max(1, Math.ceil(all.length / CLOSE_BATCHES));
    for (let start = 0; start < all.length; start += batchSize) {
      if (start > 0) await sleep(CLOSE_SPREAD_MS / CLOSE_BATCHES);
      for (const connection of all.slice(start, start + batchSize)) {
        connection.socket.close(CLOSE_SERVICE_RESTART, "service restart");
      }
    }
    await sleep(250);
    for (const connection of all) connection.socket.terminate();
    await this.options.subscriber.quit().catch(() => this.options.subscriber.disconnect());
  }

  private joinRoom(matchId: string): Room {
    let room = this.rooms.get(matchId);
    if (!room) {
      const channel = keys.matchChannel(matchId);
      const subscribed = this.options.subscriber.subscribe(channel).then(() => undefined);
      room = { connections: new Set(), joining: 0, subscribed, sending: Promise.resolve() };
      this.rooms.set(matchId, room);
      // A failed subscribe is retried by the next fan who connects.
      subscribed.catch((error: unknown) => {
        logger.error({ err: error, channel }, "could not subscribe");
        if (
          this.rooms.get(matchId) === room &&
          room?.connections.size === 0 &&
          room.joining === 0
        ) {
          this.rooms.delete(matchId);
        }
      });
    }
    return room;
  }

  private leaveIfEmpty(matchId: string): void {
    const room = this.rooms.get(matchId);
    if (!room || room.connections.size > 0 || room.joining > 0) return;
    this.rooms.delete(matchId);
    this.options.subscriber.unsubscribe(keys.matchChannel(matchId)).catch((error: unknown) => {
      logger.warn({ err: error, matchId }, "could not unsubscribe");
    });
  }

  private onOpen(
    socket: WebSocket,
    room: Room,
    match: MatchDoc,
    since: number,
    userId: string | null,
  ): void {
    const now = this.now();
    const connection: Connection = {
      socket,
      matchId: match._id,
      userId,
      lastSentSeq: since,
      lastSeenAt: now,
      // The first ping lands anywhere in the next 30s, so pings never all fire together.
      nextPingAt: now + Math.random() * PING_EVERY_MS,
      phase: "catching_up",
      buffer: [],
    };
    // Step 1 (subscribe first): this copy is already subscribed to match:<id>, and from now on
    // every live message for this match reaches this connection's buffer.
    room.connections.add(connection);

    socket.on("pong", () => {
      connection.lastSeenAt = this.now();
    });
    socket.on("message", (data, isBinary) => {
      try {
        this.onClientMessage(connection, data, isBinary);
      } catch (error) {
        logger.warn({ err: error }, "could not handle a client message");
      }
    });
    socket.on("error", (error) => {
      logger.debug({ err: error }, "websocket error");
    });
    socket.on("close", () => {
      room.connections.delete(connection);
      connection.buffer = [];
      this.reserved -= 1;
      if (!this.stopping) this.leaveIfEmpty(match._id);
    });

    void this.catchUp(connection);
  }

  /**
   * §7 "Reconnect + catch-up", steps 2–4. Step 1 (subscribe, buffer) happened in onOpen. Because
   * the match is read again only after the connection buffers live messages, every ball is either
   * in the backfill or in the buffer (or both: duplicates are skipped by `lastSentSeq`).
   */
  private async catchUp(connection: Connection): Promise<void> {
    const { socket } = connection;
    try {
      const match = await this.options.findMatch(connection.matchId);
      if (!match) throw new Error("match disappeared during catch-up");
      if (socket.readyState !== WebSocket.OPEN) return;
      const status: ServerMessage = {
        type: "status",
        status: match.status,
        cycle: match.cycle,
        innings: match.currentInnings,
      };
      socket.send(JSON.stringify(status));

      // Step 2: backfill balls with seq > since from the Redis cache, or MongoDB in pages of 500.
      for await (const page of this.options.ballPages(match, connection.lastSentSeq)) {
        if (socket.readyState !== WebSocket.OPEN) return;
        for (const json of page) {
          const seq = seqOf(json);
          if (seq <= connection.lastSentSeq) continue;
          socket.send(json);
          connection.lastSentSeq = seq;
        }
        await this.drained(socket);
      }

      // Step 3: flush the buffer, skipping balls already sent. Step 4: go live. Both happen in
      // one synchronous run, so no live message can slip in between.
      if (socket.readyState !== WebSocket.OPEN) return;
      for (const { data, seq } of connection.buffer) {
        if (seq !== null && seq <= connection.lastSentSeq) continue;
        socket.send(data);
        if (seq !== null) connection.lastSentSeq = seq;
      }
      connection.buffer = [];
      connection.phase = "live";
    } catch (error) {
      logger.warn({ err: error, matchId: connection.matchId }, "websocket catch-up failed");
      socket.close(CLOSE_CATCH_UP_FAILED, "catch-up failed, please reconnect");
    }
  }

  /** Waits until a backfilling socket has sent most of what is queued (a slow phone). */
  private async drained(socket: WebSocket): Promise<void> {
    const deadline = this.now() + BACKFILL_DRAIN_TIMEOUT_MS;
    while (socket.bufferedAmount > BACKFILL_HIGH_WATER_BYTES) {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (this.now() > deadline) {
        socket.terminate();
        throw new Error("socket too slow to catch up");
      }
      await sleep(20);
    }
  }

  private onClientMessage(connection: Connection, data: RawData, isBinary: boolean): void {
    connection.lastSeenAt = this.now();
    if (isBinary) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawToString(data));
    } catch {
      return; // Not JSON: ignore it, as the protocol has nothing to answer.
    }
    if (isRecord(parsed) && parsed.type === "ping") connection.socket.send(PONG);
  }

  /** A message from Redis `match:<id>`: serialized once, sent to every socket of that match. */
  private onPublished(channel: string, message: string): void {
    if (!channel.startsWith(CHANNEL_PREFIX)) return;
    const room = this.rooms.get(channel.slice(CHANNEL_PREFIX.length));
    if (!room || room.connections.size === 0) return;

    const parsed: unknown = JSON.parse(message);
    if (!isRecord(parsed) || typeof parsed.type !== "string") return;
    const seq = parsed.type === "ball" && typeof parsed.seq === "number" ? parsed.seq : null;

    room.sending = room.sending
      .then(() =>
        fanout(room.connections, message, {
          socketOf: (connection) => connection.socket,
          accept: (connection) => {
            if (connection.phase === "catching_up") {
              this.bufferForCatchUp(connection, message, seq);
              return false;
            }
            return seq === null || seq > connection.lastSentSeq;
          },
          sent:
            seq === null
              ? undefined
              : (connection) => {
                  connection.lastSentSeq = seq;
                },
          dropped: (connection) =>
            logger.info({ matchId: connection.matchId }, "dropped a slow websocket"),
        }),
      )
      .catch((error: unknown) => logger.error({ err: error }, "fan-out failed"));
  }

  private bufferForCatchUp(connection: Connection, data: string, seq: number | null): void {
    if (connection.buffer.length >= MAX_CATCH_UP_BUFFER) {
      logger.info({ matchId: connection.matchId }, "catch-up buffer full, dropping the socket");
      connection.buffer = [];
      connection.socket.terminate();
      return;
    }
    connection.buffer.push({ data, seq });
  }

  /** Every 5s: drop sockets silent for 60s, and ping the ones whose turn it is. */
  private sweep(): void {
    const now = this.now();
    for (const room of this.rooms.values()) {
      for (const connection of room.connections) {
        if (now - connection.lastSeenAt > DEAD_AFTER_MS) {
          connection.socket.terminate();
        } else if (now >= connection.nextPingAt) {
          connection.nextPingAt = now + PING_EVERY_MS * (0.9 + Math.random() * 0.2);
          try {
            connection.socket.ping();
          } catch {
            connection.socket.terminate();
          }
        }
      }
    }
  }
}

/** Answers a refused upgrade with a plain HTTP response in the API's error shape, then closes. */
function refuse(socket: Duplex, code: ErrorCode, message: string): void {
  if (socket.destroyed) return;
  const status = ERROR_STATUS[code];
  const body = JSON.stringify({ error: { code, message } });
  const headers = [
    `HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? "Error"}`,
    "Connection: close",
    "Content-Type: application/json",
    `Content-Length: ${Buffer.byteLength(body)}`,
    ...(status === 503 ? ["Retry-After: 1"] : []),
  ];
  socket.end(`${headers.join("\r\n")}\r\n\r\n${body}`);
}

const STATUS_TEXT: Record<number, string> = {
  400: "Bad Request",
  404: "Not Found",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

function rawToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return Buffer.from(data as ArrayBuffer).toString("utf8");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
