import type { Server } from "node:http";
import { isShuttingDown, markShuttingDown } from "./lifecycle";
import { logger } from "./logger";
import { withTimeout } from "./timeout";

const IN_FLIGHT_TIMEOUT_MS = 10_000;
const STEP_TIMEOUT_MS = 8_000;
const HARD_DEADLINE_MS = 30_000;

type ShutdownStep = { name: string; run: () => Promise<void> | void };

const steps: ShutdownStep[] = [];

/**
 * Registers work to do on SIGTERM/SIGINT. Steps run in reverse order of registration,
 * so things registered at boot (MongoDB, Redis) are closed last.
 */
export function onShutdown(name: string, run: ShutdownStep["run"]): void {
  steps.push({ name, run });
}

/** Graceful shutdown (architecture.md §11.1, point 7). */
export async function shutdown(server: Server, signal: string): Promise<void> {
  if (isShuttingDown()) return;
  markShuttingDown();
  logger.info({ signal }, "shutting down: health now returns 503");

  const hardDeadline = setTimeout(() => {
    logger.error("shutdown took too long, forcing exit");
    process.exit(1);
  }, HARD_DEADLINE_MS);
  hardDeadline.unref();

  const closed = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeIdleConnections();
  try {
    await withTimeout(closed, IN_FLIGHT_TIMEOUT_MS, "in-flight requests");
  } catch {
    logger.warn("in-flight requests still open after 10s, closing them");
    server.closeAllConnections();
  }

  for (const step of [...steps].reverse()) {
    try {
      await withTimeout(Promise.resolve(step.run()), STEP_TIMEOUT_MS, step.name);
      logger.info({ step: step.name }, "shutdown step done");
    } catch (error) {
      logger.error({ err: error, step: step.name }, "shutdown step failed");
    }
  }

  logger.info("shutdown complete");
  process.exit(0);
}

/** Logs every unhandled rejection; exits on an uncaught exception, because state may be corrupt. */
export function installProcessHandlers(server: Server): void {
  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "unhandled promise rejection");
  });
  process.on("uncaughtException", (error) => {
    logger.fatal({ err: error }, "uncaught exception, exiting so the container restarts");
    process.exit(1);
  });
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => void shutdown(server, signal));
  }
}
