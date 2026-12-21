/**
 * Dev tool: simulate one whole demo match in memory and print the scorecard.
 *   pnpm sim:print            (random seed)
 *   pnpm sim:print my-seed    (the same seed always gives the same match)
 */
import { computeScoreboard } from "../src/shared/scoreboard";
import { createRng } from "../src/server/sim/rng";
import { DESERT_HAWKS, MONSOON_KINGS } from "../src/server/sim/rosters";
import { simulateCycle } from "../src/server/sim/simulate";
import { printScoreboard } from "./print-scoreboard";

const seed = process.argv[2] ?? String(Date.now());
const context = {
  cycle: 1,
  battingFirst: MONSOON_KINGS,
  bowlingFirst: DESERT_HAWKS,
  oversPerInnings: 20,
};
const balls = simulateCycle(context, createRng(seed));
console.log(
  `Seed "${seed}": ${balls.length} deliveries (~${Math.round((balls.length * 2.5) / 60)} min at one ball every 2.5s)`,
);
printScoreboard(computeScoreboard(balls, context));
