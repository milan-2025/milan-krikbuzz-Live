import { BALLS_PER_OVER } from "./overs";
import type { Delivery } from "./types";

type StrikeFields = Pick<
  Delivery,
  "legal" | "ballInOver" | "runsBat" | "extras" | "isFour" | "isSix"
>;

/**
 * Runs the batters actually ran on this delivery. Boundaries are not run, and the 1-run
 * penalty for a wide or no-ball is not run either.
 */
export function runsRun(delivery: StrikeFields): number {
  const offBat = delivery.isFour || delivery.isSix ? 0 : delivery.runsBat;
  switch (delivery.extras.type) {
    case "bye":
    case "legbye":
      return delivery.extras.runs;
    case "wide":
      return delivery.extras.runs - 1;
    case "noball":
      return offBat + delivery.extras.runs - 1;
    case null:
      return offBat;
  }
}

/** True when this delivery was the 6th legal ball of its over. */
export function endsOver(delivery: Pick<Delivery, "legal" | "ballInOver">): boolean {
  return delivery.legal && delivery.ballInOver === BALLS_PER_OVER;
}

/**
 * Whether the batters swap ends after this delivery: an odd number of runs ran swaps them,
 * and so does the end of the over (the two cancel out).
 */
export function strikeChanges(delivery: StrikeFields): boolean {
  return (runsRun(delivery) % 2 === 1) !== endsOver(delivery);
}

/** Who is on strike and who is at the other end once this delivery is over. */
export function battersAfter(
  delivery: StrikeFields & Pick<Delivery, "batterId" | "nonStrikerId">,
): { strikerId: string; nonStrikerId: string } {
  return strikeChanges(delivery)
    ? { strikerId: delivery.nonStrikerId, nonStrikerId: delivery.batterId }
    : { strikerId: delivery.batterId, nonStrikerId: delivery.nonStrikerId };
}
