import type { OutcomeInput } from "@/shared/schemas";
import type { Scoreboard } from "@/shared/scoreboard";
import type { MatchStatus, ServerMessage } from "@/shared/types";
import { getConfig } from "@/server/lib/config";
import { AppError } from "@/server/lib/errors";
import { keys } from "@/server/lib/keys";
import { withLock } from "@/server/lib/lock";
import { logger } from "@/server/lib/logger";
import { getRedis } from "@/server/lib/redis";
import {
  ballsCollection,
  recordBall,
  refreshScoreboard,
  toDelivery,
  type RecordedBall,
} from "@/server/services/balls";
import {
  getMatch,
  matchesCollection,
  scoreboardContext,
  type MatchDoc,
} from "@/server/services/matches";
import { nextDelivery } from "./engine";
import { createRng, type Rng } from "./rng";
import { deriveState, type SimContext } from "./state";

const OVER_STARTED_TTL_S = 24 * 60 * 60;

const globalForRng = globalThis as typeof globalThis & { __krikbuzzSimRng?: Rng };

/** One generator per process, from SIM_SEED when set (reproducible) or a random seed. */
function rng(): Rng {
  return (globalForRng.__krikbuzzSimRng ??= createRng(
    getConfig().SIM_SEED ?? `${Date.now()}-${Math.random()}`,
  ));
}

function simContext(match: MatchDoc): SimContext {
  const { battingFirst, bowlingFirst } = scoreboardContext(match);
  return { cycle: match.cycle, battingFirst, bowlingFirst, oversPerInnings: match.oversPerInnings };
}

async function loadMatch(matchId: string): Promise<MatchDoc> {
  const match = await getMatch(matchId);
  if (!match) throw new AppError("not_found", "This match does not exist.");
  return match;
}

async function publish(matchId: string, message: ServerMessage): Promise<void> {
  try {
    await getRedis().publish(keys.matchChannel(matchId), JSON.stringify(message));
  } catch (error) {
    logger.warn({ err: error, matchId, type: message.type }, "could not publish");
  }
}

function statusFor(scoreboard: Scoreboard): MatchStatus {
  if (scoreboard.matchComplete) return "completed";
  if (scoreboard.innings === 1 && scoreboard.inningsComplete) return "innings_break";
  return "live";
}

/** Keeps `matches.status` / `currentInnings` in step with the score and announces changes. */
async function syncStatus(match: MatchDoc, scoreboard: Scoreboard): Promise<void> {
  const status = statusFor(scoreboard);
  const currentInnings =
    scoreboard.innings === 1 && scoreboard.inningsComplete ? 2 : scoreboard.innings;
  if (status === match.status && currentInnings === match.currentInnings) return;
  await matchesCollection().updateOne({ _id: match._id }, { $set: { status, currentInnings } });
  await publish(match._id, { type: "status", status, cycle: match.cycle, innings: currentInnings });
}

/** Starts the next cycle straight away (seq carries on, it is never reset). */
async function startCycle(matchId: string): Promise<MatchDoc> {
  const match = await matchesCollection().findOneAndUpdate(
    { _id: matchId },
    { $inc: { cycle: 1 }, $set: { status: "live", currentInnings: 1 } },
    { returnDocument: "after" },
  );
  if (!match) throw new AppError("not_found", "This match does not exist.");
  await refreshScoreboard(match);
  await publish(matchId, { type: "status", status: "live", cycle: match.cycle, innings: 1 });
  logger.info({ matchId, cycle: match.cycle }, "new cycle started");
  return match;
}

/**
 * Decides and writes the next ball. Used by the leader's loop and by `/simulate next`.
 * Holds the per-match write lock, so two copies can never decide the same ball.
 */
export function bowlNext(matchId: string, forced?: OutcomeInput): Promise<RecordedBall> {
  return withLock(keys.ballWriteLock(matchId), async () => {
    let match = await loadMatch(matchId);
    let balls = (await ballsCollection().find({ matchId, cycle: match.cycle }).toArray()).map(
      toDelivery,
    );
    let state = deriveState(balls, simContext(match));

    if (state.matchComplete) {
      match = await startCycle(matchId);
      balls = [];
      state = deriveState(balls, simContext(match));
    }

    const delivery = nextDelivery(state, rng(), forced);

    // Lock predictions for this over BEFORE its first delivery is stored (§3 step 1, §8 M4).
    try {
      await getRedis().set(
        keys.overStarted(matchId, delivery.cycle, delivery.innings, delivery.over),
        "1",
        "EX",
        OVER_STARTED_TTL_S,
        "NX",
      );
    } catch (error) {
      logger.error({ err: error, matchId }, "could not mark over as started");
    }

    const recorded = await recordBall(matchId, delivery);
    await syncStatus({ ...match, lastSeq: recorded.message.seq }, recorded.scoreboard);
    return recorded;
  });
}

/** `/simulate reset`: start a new cycle now. */
export function resetCycle(matchId: string): Promise<MatchDoc> {
  return withLock(keys.ballWriteLock(matchId), async () => {
    await loadMatch(matchId);
    return startCycle(matchId);
  });
}
