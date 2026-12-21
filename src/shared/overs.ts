import type { ExtrasType } from "./types";

export const BALLS_PER_OVER = 6;
export const OVERS_PER_INNINGS = 20;
export const WICKETS_PER_INNINGS = 10;
export const BALLS_PER_INNINGS = BALLS_PER_OVER * OVERS_PER_INNINGS;

/** Wides and no-balls add runs but do not count as one of the over's six balls. */
export function isLegalDelivery(extrasType: ExtrasType | null): boolean {
  return extrasType !== "wide" && extrasType !== "noball";
}

/**
 * The API's `over` is the 0-based over index (over 5 = balls 5.1–5.6).
 * People see the 1-based number ("Over 6"). This is the only place that converts.
 */
export function toHumanOver(overIndex: number): number {
  return overIndex + 1;
}

export function fromHumanOver(humanOver: number): number {
  return humanOver - 1;
}

/** Legal balls bowled → "overs.balls", e.g. 76 → "12.4", 120 → "20.0". */
export function formatOvers(legalBalls: number): string {
  const overs = Math.floor(legalBalls / BALLS_PER_OVER);
  const balls = legalBalls % BALLS_PER_OVER;
  return `${overs}.${balls}`;
}

/**
 * The number shown next to a delivery, e.g. "12.4".
 * A wide or no-ball shows the number of the ball still to be bowled, because it is re-bowled.
 */
export function deliveryLabel(over: number, ballInOver: number, legal: boolean): string {
  return `${over}.${legal ? ballInOver : ballInOver + 1}`;
}

/** Runs per over, to 2 decimals: runs / (legalBalls / 6). 0 before the first legal ball. */
export function runRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return round2((runs * BALLS_PER_OVER) / legalBalls);
}

export function isOverComplete(legalBallsInOver: number): boolean {
  return legalBallsInOver >= BALLS_PER_OVER;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
