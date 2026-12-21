/**
 * Limits new WebSocket connections per second on one copy (§11.4 point 4, `WS_ACCEPT_RATE_PER_SEC`).
 * A token bucket: up to `perSecond` connections at once, refilled smoothly over each second, so a
 * reconnect storm is spread out instead of hitting MongoDB/Redis all at the same instant.
 */
export class AcceptRate {
  private tokens: number;
  private updatedAt: number;

  constructor(
    private readonly perSecond: number,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.tokens = perSecond;
    this.updatedAt = now();
  }

  /** True if one more connection may be accepted now (and counts it). */
  tryAccept(): boolean {
    const now = this.now();
    const elapsedSeconds = Math.max(0, now - this.updatedAt) / 1000;
    this.tokens = Math.min(this.perSecond, this.tokens + elapsedSeconds * this.perSecond);
    this.updatedAt = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
