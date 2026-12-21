import type { Delivery } from "@/shared/types";
import { nextDelivery } from "./engine";
import type { Rng } from "./rng";
import { deriveState, type SimContext } from "./state";

/** Safety stop: a T20 cycle is ~250 deliveries; far more means a bug. */
const MAX_DELIVERIES = 1000;

/**
 * Plays one whole cycle (both innings) in memory, re-deriving the state from the balls before
 * every delivery, exactly as a freshly elected leader would. For tests and dev tools.
 */
export function simulateCycle(
  context: SimContext,
  rng: Rng,
  { matchId = "demo", startSeq = 1, start = Date.UTC(2026, 11, 21, 10, 0, 0) } = {},
): Delivery[] {
  const balls: Delivery[] = [];
  for (;;) {
    const state = deriveState(balls, context);
    if (state.matchComplete) return balls;
    if (balls.length >= MAX_DELIVERIES) throw new Error("Simulation did not finish");
    const seq = startSeq + balls.length;
    balls.push({
      ...nextDelivery(state, rng),
      matchId,
      seq,
      createdAt: new Date(start + balls.length * 2500).toISOString(),
    });
  }
}
