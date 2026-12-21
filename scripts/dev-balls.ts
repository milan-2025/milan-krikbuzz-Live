/**
 * Dev tool (until the simulator exists): start a new cycle of the demo match and play a ball
 * script into it through recordBall, the same path the simulator will use.
 *   pnpm dev:balls "1 4 wd W 6 0 nb4 lb1"
 * Tokens are listed in src/shared/__fixtures__/innings.ts. Refuses to run in production.
 */
import "../src/server/lib/load-env";
import { playScript } from "../src/shared/__fixtures__/innings";
import { getConfig } from "../src/server/lib/config";
import { closeMongo, connectMongo } from "../src/server/lib/mongo";
import { closeRedis, connectRedis } from "../src/server/lib/redis";
import { recordBall, refreshScoreboard } from "../src/server/services/balls";
import {
  DEMO_MATCH_ID,
  ensureDemoMatch,
  matchesCollection,
  scoreboardContext,
} from "../src/server/services/matches";

async function main(): Promise<void> {
  if (getConfig().NODE_ENV === "production") throw new Error("dev:balls is for development only");
  const script = process.argv[2] ?? "1 4 0 6 W 2";
  await Promise.all([connectMongo(), connectRedis()]);
  await ensureDemoMatch();

  const match = await matchesCollection().findOneAndUpdate(
    { _id: DEMO_MATCH_ID },
    { $inc: { cycle: 1 }, $set: { currentInnings: 1, status: "live" } },
    { returnDocument: "after" },
  );
  if (!match) throw new Error("demo match missing");
  const { battingFirst, bowlingFirst } = scoreboardContext(match);
  await refreshScoreboard(match);

  let last;
  for (const delivery of playScript(script, {
    cycle: match.cycle,
    batting: battingFirst,
    bowling: bowlingFirst,
  })) {
    const { matchId, seq, createdAt, ...input } = delivery;
    void matchId;
    void seq;
    void createdAt;
    last = await recordBall(DEMO_MATCH_ID, input);
    const { message } = last;
    console.log(
      `seq ${message.seq}  ${message.over}.${message.ballInOver}  ${message.bowler.name} to ${message.batter.name}: ${message.totalRuns}${message.wicket ? " WICKET" : ""}  → ${message.scoreboard.runs}/${message.scoreboard.wickets} (${message.scoreboard.overs})`,
    );
  }
  if (last)
    console.log(
      `\nCycle ${match.cycle}: ${last.scoreboard.battingTeam} ${last.scoreboard.runs}/${last.scoreboard.wickets} (${last.scoreboard.overs} ov)`,
    );
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => Promise.allSettled([closeMongo(), closeRedis()]));
