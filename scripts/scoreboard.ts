/**
 * Dev tool: print the scoreboard for a ball script, to check the cricket logic by hand.
 *   pnpm scoreboard "1 4 wd W 6 0 nb4 lb1"
 *   pnpm scoreboard "4 4 1 0 0 2" "6 1" --overs 1     (second argument = innings 2)
 * Tokens are listed in src/shared/__fixtures__/innings.ts.
 */
import { AWAY, HOME, playScript } from "../src/shared/__fixtures__/innings";
import { computeScoreboard } from "../src/shared/scoreboard";
import { toHumanOver } from "../src/shared/overs";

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
const sb = computeScoreboard([...innings1, ...innings2], {
  battingFirst: HOME,
  bowlingFirst: AWAY,
  oversPerInnings,
});

console.log(
  `\n${sb.battingTeam} ${sb.runs}/${sb.wickets} (${sb.overs} ov)  CRR ${sb.runRate}  Partnership ${sb.partnership.runs} (${sb.partnership.balls})`,
);
if (sb.target !== null && sb.innings === 2) {
  console.log(
    `Target ${sb.target} · need ${sb.runsNeeded} from ${sb.ballsLeft} balls · RRR ${sb.requiredRunRate ?? "-"}`,
  );
}
if (sb.result) console.log(`RESULT: ${sb.result}`);
console.log(
  `Over ${toHumanOver(sb.thisOver.over)}: ${sb.thisOver.balls.map((chip) => chip.label).join(" ")}`,
);
for (const card of sb.cards) {
  console.log(
    `\nInnings ${card.innings}: ${card.battingTeam} ${card.runs}/${card.wickets} (${card.overs})  extras ${JSON.stringify(card.extras)}`,
  );
  console.table(
    card.batters.map((b) => ({
      batter: b.name,
      how: b.dismissal ?? "not out",
      R: b.runs,
      B: b.balls,
      "4s": b.fours,
      "6s": b.sixes,
      SR: b.strikeRate,
    })),
  );
  console.table(
    card.bowlers.map((b) => ({
      bowler: b.name,
      O: b.overs,
      M: b.maidens,
      R: b.runs,
      W: b.wickets,
      Econ: b.economy,
    })),
  );
  if (card.fallOfWickets.length) {
    console.log(
      "FoW: " +
        card.fallOfWickets.map((f) => `${f.runs}-${f.wicket} (${f.name}, ${f.overs})`).join(", "),
    );
  }
}
console.log(
  "\nAt the crease: " +
    sb.batters.map((b) => `${b.name}${b.onStrike ? "*" : ""} ${b.runs}(${b.balls})`).join(", "),
);
