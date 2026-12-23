import type { IncomingMessage, ServerResponse } from "node:http";
import { BlockList, isIPv6 } from "node:net";
import { ERROR_STATUS } from "./errors";
import { logger } from "./logger";

/** Loopback and private networks: this server, the Docker network, WireGuard. */
const PRIVATE = new BlockList();
PRIVATE.addSubnet("127.0.0.0", 8, "ipv4");
PRIVATE.addSubnet("10.0.0.0", 8, "ipv4");
PRIVATE.addSubnet("172.16.0.0", 12, "ipv4");
PRIVATE.addSubnet("192.168.0.0", 16, "ipv4");
PRIVATE.addAddress("::1", "ipv6");
PRIVATE.addSubnet("fc00::", 7, "ipv6");

/**
 * True for a request made straight to this copy from a private address. A visitor's request
 * always comes through Caddy, which adds X-Forwarded-For, so it never counts as internal even
 * though Caddy itself has a private address.
 */
export function isInternalRequest(req: Pick<IncomingMessage, "headers" | "socket">): boolean {
  if (req.headers["x-forwarded-for"] !== undefined || req.headers.forwarded !== undefined) {
    return false;
  }
  const address = req.socket.remoteAddress?.replace(/^::ffff:(?=\d+\.)/i, "");
  if (!address) return false;
  return PRIVATE.check(address, isIPv6(address) ? "ipv6" : "ipv4");
}

/** What each `/internal/<name>` answers with. */
export type InternalReports = Record<string, () => object | Promise<object>>;

/**
 * Answers `/internal/*` (§11 "Observability": internal only). Returns false for every other
 * path. Outsiders get the same 404 as for a page that doesn't exist.
 */
export function handleInternal(
  req: IncomingMessage,
  res: ServerResponse,
  reports: InternalReports,
): boolean {
  const path = (req.url ?? "/").split("?")[0]!;
  if (path !== "/internal" && !path.startsWith("/internal/")) return false;
  const send = (status: number, body: object) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body, null, 2));
  };
  const name = path.slice("/internal/".length);
  const report = Object.hasOwn(reports, name) ? reports[name] : undefined;
  if (!report || req.method !== "GET" || !isInternalRequest(req)) {
    send(ERROR_STATUS.not_found, {
      error: { code: "not_found", message: "This page does not exist." },
    });
    return true;
  }
  void (async () => send(200, await report()))().catch((error: unknown) => {
    logger.error({ err: error, path }, "internal report failed");
    send(ERROR_STATUS.internal_error, {
      error: { code: "internal_error", message: "Something went wrong. Please try again." },
    });
  });
  return true;
}
