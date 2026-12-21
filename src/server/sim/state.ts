import { computeScoreboard, type Scoreboard } from "@/shared/scoreboard";
import { battersAfter, endsOver } from "@/shared/strike";
import type { Delivery, Innings, Team } from "@/shared/types";

export interface SimContext {
  cycle: number;
  battingFirst: Team;
  bowlingFirst: Team;
  oversPerInnings: number;
}

/** Everything the engine needs to decide the next delivery. */
export interface SimState {
  cycle: number;
  innings: Innings;
  battingTeam: Team;
  bowlingTeam: Team;
  oversPerInnings: number;
  /** 0-based index of the over the next delivery belongs to. */
  over: number;
  /** Legal balls already bowled in that over. */
  legalInOver: number;
  strikerId: string;
  nonStrikerId: string;
  /** The bowler of the over in progress, or null when a new over is about to start. */
  bowlerId: string | null;
  /** Who bowled the previous over (can't bowl the next one). */
  previousOverBowlerId: string | null;
  /** Legal balls bowled so far this innings, per bowler. */
  bowlerBalls: ReadonlyMap<string, number>;
  /** The score of the innings being played (or about to start). */
  scoreboard: Scoreboard;
  /** True when the whole match is over: the caller starts the next cycle. */
  matchComplete: boolean;
}

/**
 * Works out the simulator state from the balls stored for this cycle. Because state always comes
 * from stored balls, a new leader can take over after a crash and carry on exactly (§9.2).
 */
export function deriveState(balls: readonly Delivery[], context: SimContext): SimState {
  const cycleBalls = balls
    .filter((ball) => ball.cycle === context.cycle)
    .sort((a, b) => a.seq - b.seq);
  const scoreboard = computeScoreboard(cycleBalls, {
    battingFirst: context.battingFirst,
    bowlingFirst: context.bowlingFirst,
    oversPerInnings: context.oversPerInnings,
    cycle: context.cycle,
  });

  // Innings 1 over and innings 2 not started yet: the next ball opens innings 2.
  const innings: Innings =
    scoreboard.innings === 1 && scoreboard.inningsComplete ? 2 : scoreboard.innings;
  const battingTeam = innings === 1 ? context.battingFirst : context.bowlingFirst;
  const bowlingTeam = innings === 1 ? context.bowlingFirst : context.battingFirst;
  const inningsBalls = cycleBalls.filter((ball) => ball.innings === innings);
  const order = battingTeam.players.map((player) => player.id);

  const base = {
    cycle: context.cycle,
    innings,
    battingTeam,
    bowlingTeam,
    oversPerInnings: context.oversPerInnings,
    scoreboard,
    matchComplete: scoreboard.matchComplete,
  };

  const last = inningsBalls.at(-1);
  if (!last) {
    return {
      ...base,
      over: 0,
      legalInOver: 0,
      strikerId: order[0] as string,
      nonStrikerId: order[1] as string,
      bowlerId: null,
      previousOverBowlerId: null,
      bowlerBalls: new Map(),
    };
  }

  const appeared = new Set<string>();
  const bowlerBalls = new Map<string, number>();
  const overBowlers = new Map<number, string>();
  for (const ball of inningsBalls) {
    appeared.add(ball.batterId);
    appeared.add(ball.nonStrikerId);
    overBowlers.set(ball.over, ball.bowlerId);
    if (ball.legal) bowlerBalls.set(ball.bowlerId, (bowlerBalls.get(ball.bowlerId) ?? 0) + 1);
  }

  let { strikerId, nonStrikerId } = battersAfter(last);
  if (last.wicket) {
    // The new batter takes the dismissed batter's end. With 10 down there is nobody left,
    // but then the innings is over and these ids are never used.
    const incoming = order.find((id) => !appeared.has(id)) ?? last.wicket.playerOutId;
    if (last.wicket.playerOutId === strikerId) strikerId = incoming;
    else nonStrikerId = incoming;
  }

  const overDone = endsOver(last);
  return {
    ...base,
    over: overDone ? last.over + 1 : last.over,
    legalInOver: overDone ? 0 : last.ballInOver,
    strikerId,
    nonStrikerId,
    bowlerId: overDone ? null : last.bowlerId,
    previousOverBowlerId: overDone ? last.bowlerId : (overBowlers.get(last.over - 1) ?? null),
    bowlerBalls,
  };
}
