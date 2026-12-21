/**
 * Dev tool: print the scoreboard for a ball script, to check the cricket logic by hand.
 *   pnpm scoreboard "1 4 wd W 6 0 nb4 lb1"
 *   pnpm scoreboard "4 4 1 0 0 2" "6 1" --overs 1     (second argument = innings 2)
 * Tokens are listed in src/shared/__fixtures__/innings.ts.
 */
import { AWAY, HOME, playScript } from "../src/shared/__fixtures__/innings";
import { computeScoreboard } from "../src/shared/scoreboard";
import { printScoreboard } from "./print-scoreboard";

const args = process.argv.slice(2);
const oversFlag = args.indexOf("--overs");
const oversPerInnings = oversFlag >= 0 ? Number(args[oversFlag + 1]) : 20;
const [first = "", second] = args.filter(
  (_, i) => oversFlag < 0 || (i !== oversFlag && i !== oversFlag + 1),
);

const innings1 = playScript(first);
const innings2 = second
  ? playScript(second, { innings: 2, startSeq: innings1.length + 1, batting: AWAY, bowling: HOME })
  : [];
printScoreboard(
  computeScoreboard([...innings1, ...innings2], {
    battingFirst: HOME,
    bowlingFirst: AWAY,
    oversPerInnings,
  }),
);
