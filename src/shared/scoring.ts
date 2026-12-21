import type { Bucket } from "./types";

/** In order, so neighbours in this list are the "one range away" buckets. */
export const BUCKETS: readonly Bucket[] = ["0-5", "6-10", "11+"];

/** What fans see on the buttons (never the word "bucket"). */
export const BUCKET_LABELS: Record<Bucket, string> = {
  "0-5": "0–5",
  "6-10": "6–10",
  "11+": "11+",
};

export const POINTS = { correct: 10, close: 3, miss: 0 } as const;

export type PredictionOutcome = keyof typeof POINTS;

/** Runs in an over → its bucket. 0–5, 6–10, 11 or more. */
export function bucketForRuns(runs: number): Bucket {
  if (!Number.isInteger(runs) || runs < 0) {
    throw new RangeError(`runs must be a whole number of 0 or more, got ${runs}`);
  }
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

/** Runs in an over = the sum of totalRuns (extras included) for all its deliveries (§8 M4). */
export function runsInOver(deliveries: ReadonlyArray<{ totalRuns: number }>): number {
  return deliveries.reduce((sum, delivery) => sum + delivery.totalRuns, 0);
}

/**
 * Correct bucket → correct. The bucket next to it on either side → close.
 * 0-5 and 11+ are not neighbours, so that pair is a miss.
 */
export function predictionOutcome(guess: Bucket, actualRuns: number): PredictionOutcome {
  const distance = Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(bucketForRuns(actualRuns)));
  if (distance === 0) return "correct";
  if (distance === 1) return "close";
  return "miss";
}

/** Points for a guess: 10 correct, 3 one range away, 0 otherwise. */
export function scorePrediction(guess: Bucket, actualRuns: number): number {
  return POINTS[predictionOutcome(guess, actualRuns)];
}
