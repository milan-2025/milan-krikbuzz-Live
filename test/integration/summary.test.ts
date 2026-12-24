import { afterEach, describe, expect, it } from "vitest";
import { setProvider } from "@/server/ai/provider";
import { inningsSummariesCollection, summariesFor, writeInningsSummary } from "@/server/ai/summary";
import { jobQueue } from "@/server/jobs/queue";
import { keys } from "@/server/lib/keys";
import { getRedis } from "@/server/lib/redis";
import { getMatch } from "@/server/services/matches";
import { DESERT_HAWKS, MONSOON_KINGS } from "@/server/sim/rosters";
import { bowlNext } from "@/server/sim/writer";
import {
  connectIntegrationServices,
  createMatch,
  fanWatching,
} from "../support/integration-helpers";

connectIntegrationServices();
afterEach(() => setProvider(undefined));

const idle = () =>
  jobQueue({ name: "summary", concurrency: 2, timeoutMs: 25_000, maxQueued: 10 }).idle();

async function listen(matchId: string) {
  const subscriber = getRedis().duplicate();
  const received: Array<{ type: string; innings?: number; highlights?: string[] }> = [];
  subscriber.on("message", (_c, message: string) => received.push(JSON.parse(message)));
  await subscriber.subscribe(keys.matchChannel(matchId));
  return { received, stop: () => subscriber.quit() };
}

/** Bowls a one-over-a-side match until innings 1 is over. */
async function finishFirstInnings(matchId: string) {
  for (let i = 0; i < 40; i++) {
    await bowlNext(matchId);
    if ((await getMatch(matchId))?.currentInnings === 2) return;
  }
  throw new Error("innings 1 never ended");
}

describe("innings summary job (§8 G2)", () => {
  it("is queued when an innings ends, stored once and broadcast as innings_summary", async () => {
    const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 1);
    const feed = await listen(matchId);
    await fanWatching(matchId);
    await finishFirstInnings(matchId);
    await idle();

    const docs = await inningsSummariesCollection().find({ matchId }).toArray();
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ cycle: 1, innings: 1, source: "ai" }); // the mock AI
    expect(docs[0]!.highlights).toHaveLength(3);

    await expect
      .poll(() => feed.received.filter((m) => m.type === "innings_summary"))
      .toEqual([
        {
          type: "innings_summary",
          innings: 1,
          summary: docs[0]!.summary,
          highlights: docs[0]!.highlights,
        },
      ]);
    // A second run (e.g. a retried job) stores and sends nothing more.
    await expect(writeInningsSummary(matchId, 1, 1)).resolves.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(feed.received.filter((m) => m.type === "innings_summary")).toHaveLength(1);
    await feed.stop();

    await expect(summariesFor(matchId, 1)).resolves.toEqual([
      { innings: 1, summary: docs[0]!.summary, highlights: docs[0]!.highlights },
    ]);
  });

  it("asks the fast model, and nobody at all while no fan is watching (decision 12)", async () => {
    const asked: string[] = [];
    setProvider({
      name: "fake",
      modelFor: (tier) => tier,
      complete: async (r) => {
        if (r.feature === "summary") asked.push(r.model);
        throw new Error("503");
      },
    });
    const unwatched = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 1);
    await finishFirstInnings(unwatched);
    await idle();
    expect(asked).toEqual([]);
    const doc = await inningsSummariesCollection().findOne({ matchId: unwatched, innings: 1 });
    expect(doc).toMatchObject({ source: "template" });
    expect(doc!.highlights).toHaveLength(3);

    const watched = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 1);
    await fanWatching(watched);
    await finishFirstInnings(watched);
    await idle();
    expect(asked).toEqual(["fast"]);
  });

  it("uses the template when no AI is configured, and skips an innings that isn't over", async () => {
    const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 1);
    await fanWatching(matchId);
    setProvider(null);
    await bowlNext(matchId);
    await expect(writeInningsSummary(matchId, 1, 1)).resolves.toBeNull();
    await finishFirstInnings(matchId);
    await idle();
    const doc = await inningsSummariesCollection().findOne({ matchId, innings: 1 });
    expect(doc).toMatchObject({ source: "template" });
    expect(doc!.summary).toMatch(/^Monsoon Kings made \d+\/\d+ in \d+\.\d overs/);
  });
});
