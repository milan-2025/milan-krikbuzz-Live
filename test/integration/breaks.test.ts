import { afterEach, describe, expect, it } from "vitest";
import type { ServerMessage } from "@/shared/types";
import { getConfig } from "@/server/lib/config";
import { keys } from "@/server/lib/keys";
import { getRedis } from "@/server/lib/redis";
import { ballsCollection } from "@/server/services/balls";
import { getMatch } from "@/server/services/matches";
import { breakUntil, setIntervalMs } from "@/server/sim/controls";
import { DESERT_HAWKS, MONSOON_KINGS } from "@/server/sim/rosters";
import { SimRunner } from "@/server/sim/runner";
import { bowlNext } from "@/server/sim/writer";
import { connectIntegrationServices, createMatch } from "../support/integration-helpers";

connectIntegrationServices();

const config = getConfig();
const saved = { innings: config.SIM_INNINGS_BREAK_MS, match: config.SIM_MATCH_BREAK_MS };
afterEach(() => {
  config.SIM_INNINGS_BREAK_MS = saved.innings;
  config.SIM_MATCH_BREAK_MS = saved.match;
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ballCount = (matchId: string) => ballsCollection().countDocuments({ matchId });

async function listen(matchId: string) {
  const subscriber = getRedis().duplicate();
  const statuses: Array<Extract<ServerMessage, { type: "status" }>> = [];
  subscriber.on("message", (_c, raw: string) => {
    const message = JSON.parse(raw) as ServerMessage;
    if (message.type === "status") statuses.push(message);
  });
  await subscriber.subscribe(keys.matchChannel(matchId));
  return { statuses, stop: () => subscriber.quit() };
}

async function bowlUntil(matchId: string, done: () => Promise<boolean>) {
  for (let i = 0; i < 60; i++) {
    await bowlNext(matchId);
    if (await done()) return;
  }
  throw new Error("never got there");
}

describe("breaks after an innings (decision 10)", () => {
  it("after innings 1: status says when play resumes, and the loop waits until then", async () => {
    config.SIM_INNINGS_BREAK_MS = 1_500;
    const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 1);
    const feed = await listen(matchId);
    await bowlUntil(matchId, async () => (await getMatch(matchId))?.status === "innings_break");
    const endedAt = Date.now();

    await expect.poll(() => feed.statuses.length).toBeGreaterThan(0);
    const status = feed.statuses.at(-1)!;
    expect(status).toMatchObject({ status: "innings_break", innings: 2 });
    expect(Date.parse(status.resumesAt!) - endedAt).toBeGreaterThan(1_000);
    expect(Date.parse(status.resumesAt!) - endedAt).toBeLessThanOrEqual(1_500);
    expect(await breakUntil(matchId)).toBe(Date.parse(status.resumesAt!));

    await setIntervalMs(matchId, 250);
    const runner = new SimRunner({
      redis: getRedis(),
      matchId,
      instanceId: "break",
      ttlMs: 600,
      renewMs: 100,
    });
    const before = await ballCount(matchId);
    runner.start();
    await sleep(800);
    expect(await ballCount(matchId)).toBe(before); // still in the break
    await expect.poll(() => ballCount(matchId), { timeout: 3_000 }).toBeGreaterThan(before);
    await runner.stop();

    expect(await breakUntil(matchId)).toBeNull();
    await expect.poll(() => feed.statuses.at(-1)?.status).toBe("live");
    expect(feed.statuses.at(-1)).not.toHaveProperty("resumesAt");
    await feed.stop();
  });

  it("after the match: 'completed' carries resumesAt; /simulate next still bowls and ends the break", async () => {
    config.SIM_INNINGS_BREAK_MS = 0;
    config.SIM_MATCH_BREAK_MS = 60_000;
    const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 1);
    const feed = await listen(matchId);
    await bowlUntil(matchId, async () => (await getMatch(matchId))?.status === "completed");
    await expect.poll(() => feed.statuses.at(-1)?.status).toBe("completed");
    const resumesAt = Date.parse(feed.statuses.at(-1)!.resumesAt!);
    expect(resumesAt - Date.now()).toBeGreaterThan(55_000);

    // An admin's `next` bowls the new match's first ball at once, which ends the break.
    const { message } = await bowlNext(matchId);
    expect(message).toMatchObject({ innings: 1, over: 0 });
    expect((await getMatch(matchId))?.cycle).toBe(2);
    expect(await breakUntil(matchId)).toBeNull();
    await feed.stop();
  });

  it("no break at all when the settings are 0", async () => {
    config.SIM_INNINGS_BREAK_MS = 0;
    const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 1);
    const feed = await listen(matchId);
    await bowlUntil(matchId, async () => (await getMatch(matchId))?.status === "innings_break");
    await expect.poll(() => feed.statuses.length).toBeGreaterThan(0);
    expect(feed.statuses.at(-1)).not.toHaveProperty("resumesAt");
    expect(await breakUntil(matchId)).toBeNull();
    await feed.stop();
  });
});
