import { describe, expect, it } from "vitest";
import { contextFor, LiveScore, type LiveScoreContext } from "@/client/live-score";
import { createRng } from "@/server/sim/rng";
import { DESERT_HAWKS, MONSOON_KINGS } from "@/server/sim/rosters";
import { simulateCycle } from "@/server/sim/simulate";
import { computeScoreboard, toSnapshot } from "@/shared/scoreboard";
import type { BallMessage, Delivery } from "@/shared/types";

const names = new Map(
  [...MONSOON_KINGS.players, ...DESERT_HAWKS.players].map((p) => [p.id, p.name]),
);

/** The WebSocket message the server would send for deliveries[i] (no nonStrikerId, no cycle). */
function message(deliveries: Delivery[], i: number, ctx: LiveScoreContext): BallMessage {
  const d = deliveries[i]!;
  return {
    type: "ball",
    seq: d.seq,
    matchId: d.matchId,
    innings: d.innings,
    over: d.over,
    ballInOver: d.ballInOver,
    legal: d.legal,
    batter: { id: d.batterId, name: names.get(d.batterId)! },
    bowler: { id: d.bowlerId, name: names.get(d.bowlerId)! },
    runsBat: d.runsBat,
    extras: d.extras,
    totalRuns: d.totalRuns,
    wicket: d.wicket,
    isFour: d.isFour,
    isSix: d.isSix,
    scoreboard: toSnapshot(computeScoreboard(deliveries.slice(0, i + 1), contextFor(ctx))),
    createdAt: d.createdAt,
  };
}

const base = { teamA: MONSOON_KINGS, teamB: DESERT_HAWKS, oversPerInnings: 20 };

function simulated(cycle: number, seed: string, startSeq = 1): Delivery[] {
  const { battingFirst, bowlingFirst } = contextFor({ ...base, cycle });
  const sim = { cycle, battingFirst, bowlingFirst, oversPerInnings: base.oversPerInnings };
  const balls = simulateCycle(sim, createRng(seed));
  return balls.map((b, i) => ({ ...b, seq: startSeq + i, matchId: "demo" }));
}

describe("LiveScore (browser scoreboard from live ball messages)", () => {
  it.each(Array.from({ length: 40 }, (_, i) => `seed-${i}`))(
    "matches the server's computeScoreboard after every ball (%s)",
    (seed) => {
      const cycle = 1 + (seed.length % 2); // both batting orders
      const ctx = { ...base, cycle };
      const all = simulated(cycle, seed);
      // The page loads somewhere in the match, then balls arrive live.
      const cut = Math.floor(createRng(`${seed}-cut`).next() * all.length);
      const live = new LiveScore(ctx, all.slice(0, cut));
      for (let i = cut; i < all.length; i++) {
        live.add(message(all, i, ctx));
        expect(live.scoreboard).toEqual(computeScoreboard(all.slice(0, i + 1), contextFor(ctx)));
        expect(live.agreesWith(message(all, i, ctx))).toBe(true);
      }
    },
  );

  it("starts the next cycle with sides swapped when its first ball arrives", () => {
    const one = simulated(1, "cycle-a");
    const two = simulated(2, "cycle-b", one.length + 1);
    const live = new LiveScore({ ...base, cycle: 1 }, one);
    expect(live.scoreboard.matchComplete).toBe(true);

    const ctx2 = { ...base, cycle: 2 };
    for (let i = 0; i < 30; i++) live.add(message(two, i, ctx2));
    expect(live.cycle).toBe(2);
    expect(live.scoreboard).toEqual(computeScoreboard(two.slice(0, 30), contextFor(ctx2)));
    expect(live.scoreboard.battingTeam).toBe("DHK");
  });

  it("ignores repeated and old balls", () => {
    const ctx = { ...base, cycle: 1 };
    const all = simulated(1, "dupes");
    const live = new LiveScore(ctx, all.slice(0, 10));
    const before = live.scoreboard;
    expect(live.add(message(all, 5, ctx))).toBe(false);
    expect(live.scoreboard).toBe(before);
    expect(live.add(message(all, 10, ctx))).toBe(true);
    expect(live.add(message(all, 10, ctx))).toBe(false);
  });
});
