import "./src/server/lib/load-env";
import { createServer } from "node:http";
import next from "next";
import { jobStats } from "./src/server/jobs/queue";
import { RetentionJob } from "./src/server/jobs/retention";
import { ConfigError, loadConfig } from "./src/server/lib/config";
import { ensureIndexes } from "./src/server/lib/indexes";
import { logger } from "./src/server/lib/logger";
import { closeMongo, connectMongo } from "./src/server/lib/mongo";
import { verifyToken } from "./src/server/lib/auth";
import { handleInternal, type InternalReports } from "./src/server/lib/internal";
import { metricsReport } from "./src/server/lib/metrics";
import { isShuttingDown } from "./src/server/lib/lifecycle";
import { closeRedis, connectRedis, createRedisConnection, getRedis } from "./src/server/lib/redis";
import { ballPagesSince, refreshScoreboard, warmCache } from "./src/server/services/balls";
import { ChatFlusher, recentChat } from "./src/server/services/chat";
import {
  DEMO_MATCH_ID,
  ensureDemoMatch,
  getMatch,
  liveRealMatches,
} from "./src/server/services/matches";
import { PredictionFlusher } from "./src/server/services/prediction-flusher";
import { reportStands, seatFan } from "./src/server/services/stands";
import { breakUntil } from "./src/server/sim/controls";
import { SimRunner } from "./src/server/sim/runner";
import { installProcessHandlers, onShutdown } from "./src/server/lib/shutdown";
import { Hub } from "./src/server/ws/hub";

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
  const internalReports: InternalReports = {
    metrics: () =>
      metricsReport({
        instanceId: config.INSTANCE_ID,
        imageTag: config.IMAGE_TAG,
        sockets: () => hub.size,
        maxSockets: config.WS_MAX_CONNECTIONS_PER_COPY,
        jobs: jobStats,
      }),
    // scripts/deploy.sh asks this first and waits while a real match is on (§11.5).
    "deploy-check": async () => ({ liveMatches: await liveRealMatches() }),
  };

  const server = createServer((req, res) => {
    if (handleInternal(req, res, internalReports)) return;
    handleRequest(req, res).catch((error: unknown) => {
      logger.error({ err: error, url: req.url }, "request failed");
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(INTERNAL_ERROR_BODY);
      }
    });
  });

  // 5. Attach the WS hub on /ws. Every other upgrade (e.g. dev hot reload) goes to Next.
  const hub = new Hub({
    subscriber: createRedisConnection("sub"),
    findMatch: getMatch,
    breakUntil: (matchId) => breakUntil(matchId),
    ballPages: (match, since) => ballPagesSince(match, since),
    identify: (token) => verifyToken(token)?.id ?? null,
    isShuttingDown,
    seat: (matchId, userId) =>
      seatFan(matchId, userId, true, {
        redis: getRedis(),
        instanceId: config.INSTANCE_ID,
        standSize: config.CHAT_STAND_SIZE,
      }),
    recentChat: (matchId, stand) => recentChat(getRedis(), matchId, stand),
    reportStands: (matchId, counts) =>
      reportStands(getRedis(), matchId, config.INSTANCE_ID, counts),
    maxConnections: config.WS_MAX_CONNECTIONS_PER_COPY,
    acceptRatePerSec: config.WS_ACCEPT_RATE_PER_SEC,
  });
  await hub.start();
  // Registered before the simulator, so on shutdown it runs after the simulator has stopped.
  onShutdown("close websockets", () => hub.stop());

  server.on("upgrade", (req, socket, head) => {
    if (new URL(req.url ?? "/", "http://localhost").pathname === "/ws") {
      void hub.handleUpgrade(req, socket, head);
      return;
    }
    handleUpgrade(req, socket, head).catch((error: unknown) => {
      logger.error({ err: error, url: req.url }, "upgrade failed");
      socket.destroy();
    });
  });

  installProcessHandlers(server);

  // Every copy flushes accepted predictions from Redis to MongoDB once a second (§8 M4).
  // Registered after Mongo and Redis, so on shutdown it drains before they close.
  const flusher = new PredictionFlusher({ redis: getRedis(), consumer: config.INSTANCE_ID });
  flusher.start();
  onShutdown("flush predictions", () => flusher.stop());
  // Approved chat messages are written to MongoDB with insertMany every 500 ms (§8 M5).
  const chatFlusher = new ChatFlusher({ redis: getRedis(), consumer: config.INSTANCE_ID });
  chatFlusher.start();
  onShutdown("flush chat", () => chatFlusher.stop());

  // Once a day one copy archives the demo match's old cycles (§11.3 "Data retention").
  const retention = new RetentionJob(DEMO_MATCH_ID);
  retention.start();
  onShutdown("stop retention job", () => retention.stop());

  // 6. Leader election: the simulator (and later the after-ball jobs) run only on the leader.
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
