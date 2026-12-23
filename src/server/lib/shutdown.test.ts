import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isShuttingDown } from "./lifecycle";
import { onShutdown, shutdown, trackRequests } from "./shutdown";

const globalState = globalThis as typeof globalThis & { __krikbuzzShuttingDown?: boolean };

afterEach(() => {
  globalState.__krikbuzzShuttingDown = undefined;
  vi.restoreAllMocks();
});

describe("shutdown", () => {
  it("marks the copy unhealthy, waits for in-flight requests, runs steps last-first, then exits 0", async () => {
    const order: string[] = [];
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);

    let finishRequest: () => void = () => {};
    const server = createServer((_req, res) => {
      order.push("request started");
      finishRequest = () => {
        order.push("request finished");
        res.end("done");
      };
    });
    trackRequests(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    onShutdown("close database", () => void order.push("close database"));
    onShutdown("flush buffers", () => void order.push("flush buffers"));

    const inFlight = fetch(`http://127.0.0.1:${port}/`).then((res) => res.text());
    await vi.waitFor(() => expect(order).toContain("request started"));

    const done = shutdown(server, "SIGTERM");
    expect(isShuttingDown()).toBe(true);
    setTimeout(() => finishRequest(), 50);

    await done;
    expect(await inFlight).toBe("done");
    expect(order).toEqual([
      "request started",
      "request finished",
      "flush buffers",
      "close database",
    ]);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("does not wait for open WebSockets: closing them is a later step", async () => {
    vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const server = createServer();
    trackRequests(server);
    const sockets: Duplex[] = [];
    server.on("upgrade", (_req, socket) => {
      sockets.push(socket);
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const client = request({ port, headers: { Connection: "Upgrade", Upgrade: "x" } }).end();
    const fan = await new Promise<Duplex>((resolve) =>
      client.once("upgrade", (_res, socket) => resolve(socket)),
    );

    const started = Date.now();
    await shutdown(server, "SIGTERM");
    expect(Date.now() - started).toBeLessThan(2_000);
    // Still open: cutting it here would skip the gentle "service restart" close.
    expect(sockets[0]!.destroyed).toBe(false);
    fan.destroy();
    sockets[0]!.destroy();
  });
});
