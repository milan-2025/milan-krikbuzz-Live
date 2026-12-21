import "./src/server/lib/load-env";
import { createServer } from "node:http";
import next from "next";
import { ConfigError, loadConfig } from "./src/server/lib/config";
import { ensureIndexes } from "./src/server/lib/indexes";
import { logger } from "./src/server/lib/logger";
import { closeMongo, connectMongo } from "./src/server/lib/mongo";
import { closeRedis, connectRedis, getRedis } from "./src/server/lib/redis";
import { refreshScoreboard, warmCache } from "./src/server/services/balls";
import { DEMO_MATCH_ID, ensureDemoMatch, getMatch } from "./src/server/services/matches";
import { SimRunner } from "./src/server/sim/runner";
import { installProcessHandlers, onShutdown } from "./src/server/lib/shutdown";

const INTERNAL_ERROR_BODY = JSON.stringify({
  error: { code: "internal_error", message: "Something went wrong. Please try again." },
});

/** Boot order from architecture.md §4 "Custom server rules". */
async function main(): Promise<void> {
  // 1. Load and validate env. The app refuses to start with missing or bad values.
  const config = loadConfig();
  const dev = config.NODE_ENV !== "production";

  // 2. Connect MongoDB and Redis.
  await Promise.all([connectMongo(), connectRedis()]);
  onShutdown("close mongo", closeMongo);
  onShutdown("close redis", closeRedis);
  logger.info("connected to mongo and redis");

  // 3. Create indexes (idempotent), make sure the demo match exists, warm the Redis caches.
  await ensureIndexes();
  await ensureDemoMatch();
  const demo = await getMatch(DEMO_MATCH_ID);
  if (demo) await Promise.all([warmCache(demo), refreshScoreboard(demo)]);

  // 4. Prepare Next.js and create the HTTP server.
  const app = next({ dev, hostname: config.HOST, port: config.PORT });
  await app.prepare();
  const handleRequest = app.getRequestHandler();
  const handleUpgrade = app.getUpgradeHandler();

  const server = createServer((req, res) => {
    handleRequest(req, res).catch((error: unknown) => {
      logger.error({ err: error, url: req.url }, "request failed");
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(INTERNAL_ERROR_BODY);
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

  installProcessHandlers(server);

  // 5. Leader election: the simulator (and later the after-ball jobs) run only on the leader.
  if (config.SIM_ENABLED) {
    const simulator = new SimRunner({
      redis: getRedis(),
      matchId: DEMO_MATCH_ID,
      instanceId: config.INSTANCE_ID,
    });
    simulator.start();
    onShutdown("stop simulator", () => simulator.stop());
  }

  server.listen(config.PORT, config.HOST, () => {
    logger.info(
      { port: config.PORT, dev, imageTag: config.IMAGE_TAG },
      `Krikbuzz Live ready on http://localhost:${config.PORT}`,
    );
  });
}

main().catch(async (error: unknown) => {
  if (error instanceof ConfigError) {
    logger.fatal({ problems: error.problems }, "invalid configuration, refusing to start");
  } else {
    logger.fatal({ err: error }, "server failed to start");
  }
  await Promise.allSettled([closeMongo(), closeRedis()]);
  process.exit(1);
});
