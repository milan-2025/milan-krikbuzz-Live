import { createServer } from "node:http";
import next from "next";
import { logger } from "./src/server/lib/logger";

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "0.0.0.0";

async function main(): Promise<void> {
  const app = next({ dev, hostname, port });
  await app.prepare();

  const handleRequest = app.getRequestHandler();
  const handleUpgrade = app.getUpgradeHandler();

  const server = createServer((req, res) => {
    handleRequest(req, res).catch((error: unknown) => {
      logger.error({ err: error, url: req.url }, "request failed");
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            error: { code: "internal_error", message: "Something went wrong. Please try again." },
          }),
        );
      }
    });
  });

  // The WebSocket hub on /ws is added in a later phase. Every upgrade (e.g. dev hot reload)
  // goes to Next's own handler.
  server.on("upgrade", (req, socket, head) => {
    handleUpgrade(req, socket, head).catch((error: unknown) => {
      logger.error({ err: error, url: req.url }, "upgrade failed");
      socket.destroy();
    });
  });

  server.listen(port, hostname, () => {
    logger.info({ port, dev }, `Krikbuzz Live ready on http://localhost:${port}`);
  });
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, "server failed to start");
  process.exit(1);
});
