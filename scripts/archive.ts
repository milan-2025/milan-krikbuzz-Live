/**
 * Archives the demo match's old cycles now, instead of waiting for the daily job
 * (architecture.md §11.3 "Data retention"):
 *   pnpm archive
 */
import "../src/server/lib/load-env";
import { archiveOldCycles, PREVIOUS_CYCLES_KEPT } from "../src/server/jobs/retention";
import { ensureIndexes } from "../src/server/lib/indexes";
import { closeMongo, connectMongo, getDb } from "../src/server/lib/mongo";
import { DEMO_MATCH_ID, getMatch } from "../src/server/services/matches";

async function main(): Promise<void> {
  await connectMongo();
  await ensureIndexes();
  const match = await getMatch(DEMO_MATCH_ID);
  if (!match) throw new Error("There is no demo match yet: start the app once first.");
  const { balls, commentary, predictions } = await archiveOldCycles(DEMO_MATCH_ID);
  const left = await getDb().collection("balls").countDocuments({ matchId: DEMO_MATCH_ID });
  console.log(
    `Cycle ${match.cycle} is playing; it and the ${PREVIOUS_CYCLES_KEPT} before it stay.\n` +
      `Moved ${balls} balls, ${commentary} commentary lines and ${predictions} predictions to the ` +
      `archive (kept 30 days).\n` +
      `${left} balls left in the live collection.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => closeMongo());
