const globalForLifecycle = globalThis as typeof globalThis & { __krikbuzzShuttingDown?: boolean };

/** Set when SIGTERM/SIGINT arrives, so /api/health answers 503 and traffic drains (§11.1). */
export function markShuttingDown(): void {
  globalForLifecycle.__krikbuzzShuttingDown = true;
}

export function isShuttingDown(): boolean {
  return globalForLifecycle.__krikbuzzShuttingDown === true;
}
