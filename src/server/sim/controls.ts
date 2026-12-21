import { getConfig } from "@/server/lib/config";
import { keys } from "@/server/lib/keys";
import { getRedis } from "@/server/lib/redis";

/** Pause and speed live in Redis, so any copy can set them and the leader honours them (§9.3). */

export async function isPaused(matchId: string): Promise<boolean> {
  return (await getRedis().exists(keys.simPaused(matchId))) === 1;
}

export async function setPaused(matchId: string, paused: boolean): Promise<void> {
  if (paused) await getRedis().set(keys.simPaused(matchId), "1");
  else await getRedis().del(keys.simPaused(matchId));
}

/** The ball interval: the `speed` setting if one was made, else SIM_BALL_INTERVAL_MS. Max 3000. */
export async function getIntervalMs(matchId: string): Promise<number> {
  const stored = Number(await getRedis().get(keys.simInterval(matchId)));
  const interval =
    Number.isInteger(stored) && stored > 0 ? stored : getConfig().SIM_BALL_INTERVAL_MS;
  return Math.min(interval, 3000);
}

export async function setIntervalMs(matchId: string, intervalMs: number): Promise<void> {
  await getRedis().set(keys.simInterval(matchId), String(Math.min(intervalMs, 3000)));
}
