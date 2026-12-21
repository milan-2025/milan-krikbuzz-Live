import { WebSocket } from "ws";
import type { ServerMessage } from "@/shared/types";

/** A test WebSocket client that records every message it gets. */
export class TestSocket {
  readonly messages: ServerMessage[] = [];
  private waiters: Array<() => void> = [];
  closeCode: number | null = null;

  private constructor(readonly ws: WebSocket) {
    ws.on("message", (data) => {
      this.messages.push(JSON.parse(String(data)) as ServerMessage);
      this.wake();
    });
    ws.on("close", (code) => {
      this.closeCode = code;
      this.wake();
    });
  }

  /** Opens `<baseUrl>/ws?<query>` and resolves once the socket is open. */
  static open(baseUrl: string, query: Record<string, string | number>): Promise<TestSocket> {
    const ws = new WebSocket(wsUrl(baseUrl, query));
    const socket = new TestSocket(ws);
    return new Promise((resolve, reject) => {
      ws.once("open", () => resolve(socket));
      ws.once("error", reject);
      ws.once("unexpected-response", (_req, res) => {
        reject(new Error(`upgrade refused with ${res.statusCode}`));
      });
    });
  }

  send(data: unknown): void {
    this.ws.send(typeof data === "string" ? data : JSON.stringify(data));
  }

  /** Resolves with the first recorded message (from `from` on) that matches. */
  async waitFor<T extends ServerMessage>(
    match: (message: ServerMessage) => message is T,
    { timeoutMs = 10_000, from = 0 } = {},
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.messages.slice(from).find(match);
      if (found) return found;
      if (Date.now() > deadline) throw new Error("timed out waiting for a websocket message");
      await this.nextEvent(deadline - Date.now());
    }
  }

  /** Resolves with the close code once the server closes the socket. */
  async waitForClose(timeoutMs = 10_000): Promise<number> {
    const deadline = Date.now() + timeoutMs;
    while (this.closeCode === null) {
      if (Date.now() > deadline) throw new Error("timed out waiting for the socket to close");
      await this.nextEvent(deadline - Date.now());
    }
    return this.closeCode;
  }

  balls(): Array<Extract<ServerMessage, { type: "ball" }>> {
    return this.messages.filter(isBall);
  }

  close(): void {
    this.ws.terminate();
  }

  private nextEvent(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, Math.max(0, timeoutMs));
      this.waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const wake of waiters) wake();
  }
}

/** Tries to open a socket that the server should refuse; returns the HTTP status and body. */
export function refusedUpgrade(
  baseUrl: string,
  query: Record<string, string | number>,
): Promise<{ status: number; body: unknown; retryAfter?: string }> {
  const ws = new WebSocket(wsUrl(baseUrl, query));
  return new Promise((resolve, reject) => {
    ws.once("open", () => {
      ws.terminate();
      reject(new Error("the upgrade was accepted"));
    });
    ws.once("unexpected-response", (_req, res) => {
      let text = "";
      res.on("data", (chunk: Buffer) => (text += chunk.toString("utf8")));
      res.on("end", () => {
        const retryAfter = res.headers["retry-after"];
        resolve({
          status: res.statusCode ?? 0,
          body: JSON.parse(text),
          ...(typeof retryAfter === "string" ? { retryAfter } : {}),
        });
      });
    });
    ws.once("error", (error) => reject(error));
  });
}

export const isBall = (m: ServerMessage): m is Extract<ServerMessage, { type: "ball" }> =>
  m.type === "ball";
export const isStatus = (m: ServerMessage): m is Extract<ServerMessage, { type: "status" }> =>
  m.type === "status";
export const isPong = (m: ServerMessage): m is Extract<ServerMessage, { type: "pong" }> =>
  m.type === "pong";

function wsUrl(baseUrl: string, query: Record<string, string | number>): string {
  const url = new URL("/ws", baseUrl.replace(/^http/, "ws"));
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
  return url.toString();
}
