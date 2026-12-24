// The rush of guesses before an over (architecture.md §12 point 5): FANS guesses within 5 seconds,
// every one answered in under 500 ms and none lost. How to run it: README.md, "Load tests".
//
//   k6 run -e BASE_URL=https://<domain> -e TOKENS=/full/path/tokens.txt test/load/predict.js
//
// tokens.txt holds one signed-in test fan per line, from scripts/load-fans.mjs.
import http from "k6/http";
import exec from "k6/execution";
import { sleep } from "k6";
import { SharedArray } from "k6/data";
import { Counter, Trend } from "k6/metrics";
import { MATCH_URL, number } from "./config.js";

const tokens = new SharedArray("tokens", () =>
  open(__ENV.TOKENS || "./tokens.txt")
    .split("\n")
    .filter(Boolean),
);
// With several machines, each takes its own part of the file: OFFSET=0, 25000, …
const OFFSET = number("OFFSET", 0);
const FANS = number("FANS", tokens.length - OFFSET);
if (FANS < 1 || OFFSET + FANS > tokens.length) {
  throw new Error(`the tokens file has only ${tokens.length} fans`);
}
const SECONDS = 5;
const RATE = Math.ceil(FANS / SECONDS);
const BUCKETS = ["0-5", "6-10", "11+"];

const saved = new Counter("guesses_saved");
const failed = new Counter("guesses_failed");
const answer = new Trend("guess_answer_ms");
const forgotten = new Counter("guesses_lost");

export const options = {
  setupTimeout: "6m",
  scenarios: {
    rush: {
      executor: "constant-arrival-rate",
      exec: "guess",
      rate: RATE,
      duration: `${SECONDS}s`,
      // Enough for every answer to take 2 s. Slower than that, k6 leaves fans out: the summary
      // then shows dropped_iterations, and guesses_saved stays below FANS.
      preAllocatedVUs: RATE + 10,
      maxVUs: RATE * 2 + 10,
    },
    // A saved guess can't be made twice (409). Accepting it again means the first one was lost.
    recheck: {
      executor: "shared-iterations",
      exec: "again",
      startTime: `${SECONDS + 1}s`,
      vus: 10,
      iterations: Math.min(200, FANS),
      maxDuration: "20s",
    },
  },
  summaryTrendStats: ["med", "p(95)", "p(99)", "max"],
  thresholds: {
    guesses_saved: [`count==${FANS}`],
    guess_answer_ms: ["max<500"],
    guesses_failed: ["count==0"],
    guesses_lost: ["count==0"],
  },
};

/** Waits for an over at least one whole over away, so it can't start during the test. */
export function setup() {
  for (let tries = 0; tries < 150; tries++) {
    const { match, scoreboard } = http.get(MATCH_URL).json();
    const over = Math.floor(Number(scoreboard.overs)) + 2;
    if (match.status === "live" && over < match.oversPerInnings) {
      console.log(`guessing innings ${match.currentInnings}, over ${over + 1}, for ${FANS} fans`);
      return { innings: match.currentInnings, over };
    }
    sleep(2);
  }
  return exec.test.abort("no over to guess within 5 minutes");
}

function predict({ innings, over }, fan) {
  const body = JSON.stringify({ innings, over, bucket: BUCKETS[fan % BUCKETS.length] });
  return http.post(`${MATCH_URL}/predictions`, body, {
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokens[fan]}` },
    tags: { name: "predictions" },
    timeout: "10s",
  });
}

export function guess(target) {
  const index = exec.scenario.iterationInTest;
  if (index >= FANS) return;
  const res = predict(target, OFFSET + index);
  answer.add(res.timings.duration);
  if (res.status === 201) {
    saved.add(1);
    return;
  }
  failed.add(1);
  if (__ITER === 0) console.warn(`answer ${res.status}: ${res.error || res.body}`);
}

export function again(target) {
  const step = Math.floor(FANS / Math.min(200, FANS));
  const index = exec.scenario.iterationInTest * step;
  // A fan k6 never got to has nothing to lose. Everything completed so far, minus these rechecks:
  const guessed = exec.instance.iterationsCompleted - exec.scenario.iterationInTest;
  if (index >= guessed) return;
  const res = predict(target, OFFSET + index);
  if (res.status === 201) forgotten.add(1);
}
