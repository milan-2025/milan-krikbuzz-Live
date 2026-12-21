import { toHumanOver } from "../src/shared/overs";
import type { Scoreboard } from "../src/shared/scoreboard";

/** Prints a scoreboard as readable tables (used by the dev scripts). */
export function printScoreboard(sb: Scoreboard): void {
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
      `\nInnings ${card.innings}: ${card.battingTeam} ${card.runs}/${card.wickets} (${card.overs})  4s ${card.fours}  6s ${card.sixes}  extras ${JSON.stringify(card.extras)}`,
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
}
