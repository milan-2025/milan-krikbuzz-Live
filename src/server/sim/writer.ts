import type { OutcomeInput } from "@/shared/schemas";
import { computeScoreboard, type Scoreboard } from "@/shared/scoreboard";
import type { Delivery, MatchStatus, NewDelivery, ServerMessage } from "@/shared/types";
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
import { cycleOpenMessage, windowMessages } from "./prediction-window";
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
async function startCycle(current: MatchDoc): Promise<MatchDoc> {
  const matchId = current._id;
  await closeCycle(current);
  const match = await matchesCollection().findOneAndUpdate(
    { _id: matchId },
    { $inc: { cycle: 1 }, $set: { status: "live", currentInnings: 1 } },
    { returnDocument: "after" },
  );
  if (!match) throw new AppError("not_found", "This match does not exist.");
  await refreshScoreboard(match);
  await publish(matchId, { type: "status", status: "live", cycle: match.cycle, innings: 1 });
  await publish(matchId, cycleOpenMessage());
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
      match = await startCycle(match);
      balls = [];
      state = deriveState(balls, simContext(match));
    }

    const delivery = nextDelivery(state, rng(), forced);
    const context = simContext(match);
    const endsInnings = inningsEndsWith(balls, delivery, matchId, context);

    // Lock predictions BEFORE the delivery is stored (§3 step 1, §8 M4): its over, and its
    // innings when this ball ends it (so overs that will never be bowled can't be predicted).
    const firstOfOver = await markLocks(matchId, delivery, endsInnings);

    const recorded = await recordBall(matchId, delivery);
    await syncStatus({ ...match, lastSeq: recorded.message.seq }, recorded.scoreboard);
    // After the ball is out: tell fans the prediction window moved.
    for (const message of windowMessages({
      innings: delivery.innings,
      over: delivery.over,
      firstOfOver,
      oversPerInnings: context.oversPerInnings,
      after: recorded.scoreboard,
    })) {
      await publish(matchId, message);
    }
    return recorded;
  });
}

/**
 * Closes both innings of the cycle that is ending, BEFORE the new cycle exists. A copy that
 * still has the old cycle cached (up to 1s, see requireRecentMatch) then answers "locked"
 * instead of saving a guess for overs that will never be bowled (e.g. after a mid-innings reset).
 */
async function closeCycle(match: MatchDoc): Promise<void> {
  try {
    await getRedis()
      .multi()
      .set(keys.inningsClosed(match._id, match.cycle, 1), "1", "EX", OVER_STARTED_TTL_S)
      .set(keys.inningsClosed(match._id, match.cycle, 2), "1", "EX", OVER_STARTED_TTL_S)
      .exec();
  } catch (error) {
    logger.error({ err: error, matchId: match._id }, "could not close the old cycle's predictions");
  }
}

/** True when this delivery will end its innings (same shared rules as the scoreboard). */
function inningsEndsWith(
  balls: readonly Delivery[],
  delivery: NewDelivery,
  matchId: string,
  context: SimContext,
): boolean {
  const next: Delivery = {
    ...delivery,
    matchId,
    // Sorts after every stored ball (the real seq is assigned when it is written).
    seq: balls.reduce((max, ball) => Math.max(max, ball.seq), 0) + 1,
    createdAt: new Date().toISOString(),
  };
  const after = computeScoreboard([...balls, next], {
    battingFirst: context.battingFirst,
    bowlingFirst: context.bowlingFirst,
    oversPerInnings: context.oversPerInnings,
    cycle: context.cycle,
  });
  return after.inningsComplete || after.matchComplete;
}

/**
 * Sets the over-started key (and the innings-closed key when this ball ends the innings).
 * Returns true when this delivery is the first of its over. A Redis failure is logged and the
 * ball still goes out: the live score is sacred (§2).
 */
async function markLocks(
  matchId: string,
  delivery: NewDelivery,
  endsInnings: boolean,
): Promise<boolean> {
  const { cycle, innings, over } = delivery;
  try {
    const pipeline = getRedis()
      .multi()
      .set(keys.overStarted(matchId, cycle, innings, over), "1", "EX", OVER_STARTED_TTL_S, "NX");
    if (endsInnings) {
      pipeline.set(keys.inningsClosed(matchId, cycle, innings), "1", "EX", OVER_STARTED_TTL_S);
    }
    const results = await pipeline.exec();
    return results?.[0]?.[1] === "OK";
  } catch (error) {
    logger.error({ err: error, matchId }, "could not lock predictions for this over");
    return false;
  }
}

/** `/simulate reset`: start a new cycle now. */
export function resetCycle(matchId: string): Promise<MatchDoc> {
  return withLock(keys.ballWriteLock(matchId), async () => {
    return startCycle(await loadMatch(matchId));
  });
}
