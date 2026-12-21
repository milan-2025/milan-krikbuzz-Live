import { computeScoreboard, type Scoreboard, type ScoreboardContext } from "@/shared/scoreboard";
import { battersAfter } from "@/shared/strike";
import type { BallMessage, Delivery, Team } from "@/shared/types";

/**
 * Keeps the full scoreboard live in the browser, ball by ball, with no request per ball.
 *
 * The page arrives with the current cycle's deliveries. Each live ball message is turned back
 * into a delivery and the shared, tested `computeScoreboard` runs again, so batters, bowler,
 * "this over" and the scorecard are exactly what the server would compute.
 *
 * A ball message has no `nonStrikerId`, so it is worked out: the pair at the crease after the
 * previous ball (shared `battersAfter`), minus anyone just out. When the survivor of a wicket is
 * on strike, the batter at the other end is the next one in the team's batting order, which is
 * how the simulator picks the incoming batter (src/server/sim/state.ts).
 */
export interface LiveScoreContext {
  teamA: Team;
  teamB: Team;
  oversPerInnings: number;
  cycle: number;
}

/** Same rule as the server (matches.ts scoreboardContext): team A bats first in odd cycles. */
export function contextFor({
  teamA,
  teamB,
  oversPerInnings,
  cycle,
}: LiveScoreContext): ScoreboardContext {
  const aFirst = cycle % 2 === 1;
  return {
    battingFirst: aFirst ? teamA : teamB,
    bowlingFirst: aFirst ? teamB : teamA,
    oversPerInnings,
    cycle,
  };
}

export class LiveScore {
  private deliveries: Delivery[];
  private context: LiveScoreContext;
  private current: Scoreboard;

  constructor(context: LiveScoreContext, deliveries: readonly Delivery[]) {
    this.context = context;
    this.deliveries = deliveries
      .filter((d) => d.cycle === context.cycle)
      .sort((a, b) => a.seq - b.seq);
    this.current = this.compute();
  }

  get scoreboard(): Scoreboard {
    return this.current;
  }

  get cycle(): number {
    return this.context.cycle;
  }

  /** All deliveries of the cycle so far, oldest first (for the feed's dismissal lines). */
  get balls(): readonly Delivery[] {
    return this.deliveries;
  }

  /**
   * Adds one live ball. Returns true if the scoreboard changed. A first-innings ball after a
   * finished match means the demo started its next cycle: the board starts again from empty.
   */
  add(ball: BallMessage): boolean {
    if (ball.seq <= this.current.lastSeq || this.deliveries.some((d) => d.seq === ball.seq)) {
      return false;
    }
    if (ball.innings === 1 && (this.current.innings === 2 || this.current.matchComplete)) {
      this.startCycle(this.context.cycle + 1);
    }
    this.deliveries.push(this.toDelivery(ball));
    this.current = this.compute();
    return true;
  }

  /** The next cycle began (status message or first ball): empty board, sides swapped. */
  startCycle(cycle: number): void {
    if (cycle <= this.context.cycle && this.deliveries.length > 0) return;
    this.context = { ...this.context, cycle };
    this.deliveries = [];
    this.current = this.compute();
  }

  /** True when the server's snapshot on this ball agrees with what we computed. */
  agreesWith(ball: BallMessage): boolean {
    const s = ball.scoreboard;
    const c = this.current;
    return c.runs === s.runs && c.wickets === s.wickets && c.overs === s.overs;
  }

  private compute(): Scoreboard {
    return computeScoreboard(this.deliveries, contextFor(this.context));
  }

  private toDelivery(ball: BallMessage): Delivery {
    const { battingFirst, bowlingFirst } = contextFor(this.context);
    const batting = ball.innings === 1 ? battingFirst : bowlingFirst;
    const bowling = ball.innings === 1 ? bowlingFirst : battingFirst;
    return {
      matchId: ball.matchId,
      seq: ball.seq,
      cycle: this.context.cycle,
      innings: ball.innings,
      over: ball.over,
      ballInOver: ball.ballInOver,
      legal: ball.legal,
      battingTeam: batting.shortName,
      bowlingTeam: bowling.shortName,
      batterId: ball.batter.id,
      nonStrikerId: this.nonStrikerFor(ball, batting),
      bowlerId: ball.bowler.id,
      runsBat: ball.runsBat,
      extras: ball.extras,
      totalRuns: ball.totalRuns,
      wicket: ball.wicket,
      isFour: ball.isFour,
      isSix: ball.isSix,
      createdAt: ball.createdAt,
    };
  }

  private nonStrikerFor(ball: BallMessage, batting: Team): string {
    const inningsBalls = this.deliveries.filter((d) => d.innings === ball.innings);
    const prev = inningsBalls.at(-1);
    const strikerId = ball.batter.id;
    if (!prev) {
      // First ball of an innings: the two openers are the first two in the order.
      const [first, second] = batting.players.map((p) => p.id);
      return strikerId === first ? (second ?? first) : (first ?? strikerId);
    }
    const after = battersAfter(prev);
    const outId = prev.wicket?.playerOutId;
    const atCrease = [after.strikerId, after.nonStrikerId].filter((id) => id !== outId);
    if (atCrease.includes(strikerId)) {
      const other = atCrease.find((id) => id !== strikerId);
      if (other) return other;
    } else if (atCrease.length === 1) {
      return atCrease[0]!; // a new batter on strike; the survivor is at the other end
    }
    // The survivor is on strike: the new batter is the next unused one in the batting order.
    const used = new Set(inningsBalls.flatMap((d) => [d.batterId, d.nonStrikerId]));
    return batting.players.find((p) => !used.has(p.id) && p.id !== strikerId)?.id ?? strikerId;
  }
}
