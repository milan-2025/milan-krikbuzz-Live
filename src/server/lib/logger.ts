import pino, { type Logger } from "pino";

const globalForLogger = globalThis as typeof globalThis & { __krikbuzzLogger?: Logger };

function createLogger(): Logger {
  return pino({
    level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "warn" : "info"),
    base: { instance: process.env.INSTANCE_ID ?? "local" },
    redact: [
      "password",
      "*.password",
      "passwordHash",
      "*.passwordHash",
      "req.headers.authorization",
    ],
  });
}

/** One logger per process, shared by `server.ts` and the separately bundled route handlers. */
export const logger: Logger = (globalForLogger.__krikbuzzLogger ??= createLogger());
