import { describe, expect, it } from "vitest";
import { outcomeSchema } from "@/shared/schemas";
import { computeScoreboard } from "@/shared/scoreboard";
import { battersAfter, endsOver } from "@/shared/strike";
import type { Delivery } from "@/shared/types";
import { BASE_WEIGHTS, MAX_OVERS_PER_BOWLER, nextDelivery, outcomeWeights } from "./engine";
import { createRng } from "./rng";
import { DESERT_HAWKS, MONSOON_KINGS } from "./rosters";
import { simulateCycle } from "./simulate";
import { deriveState, type SimContext } from "./state";

const context: SimContext = {
  cycle: 1,
  battingFirst: MONSOON_KINGS,
  bowlingFirst: DESERT_HAWKS,
  oversPerInnings: 20,
};

const play = (seed: string | number) => simulateCycle(context, createRng(seed));

describe("base weights", () => {
  it("match §9.1 and add up to 100%", () => {
    expect(Object.values(BASE_WEIGHTS).reduce((a, b) => a + b, 0)).toBeCloseTo(100);
  });
});

describe("simulateCycle: every ball follows the rules (60 seeded matches)", () => {
  for (let seed = 1; seed <= 60; seed++) {
    it(`seed ${seed}`, () => {
      const balls = play(seed);
      const sb = computeScoreboard(balls, context);

      // The match finishes properly, with a result.
      expect(sb.matchComplete).toBe(true);
      expect(sb.result).toMatch(/won by|tied/);

      for (const innings of [1, 2] as const) {
        const list = balls.filter((ball) => ball.innings === innings);
        const batting = innings === 1 ? MONSOON_KINGS : DESERT_HAWKS;
        const bowling = innings === 1 ? DESERT_HAWKS : MONSOON_KINGS;
        const battingIds = new Set(batting.players.map((p) => p.id));
        const bowlingIds = new Set(bowling.players.map((p) => p.id));
        expect(list.length).toBeGreaterThan(0);

        const dismissed = new Set<string>();
        const oversByBowler = new Map<string, Set<number>>();
        const bowlerOfOver = new Map<number, string>();
        let legalInOver = 0;
        let over = 0;

        list.forEach((ball, i) => {
          // A valid cricket outcome (the same check /simulate uses).
          expect(outcomeSchema.safeParse(ball).success).toBe(true);
          expect(ball.totalRuns).toBe(ball.runsBat + ball.extras.runs);
          expect(ball.battingTeam).toBe(batting.shortName);

          // Batters: two different, from the batting team, never someone already out.
          expect(ball.batterId).not.toBe(ball.nonStrikerId);
          expect(battingIds.has(ball.batterId) && battingIds.has(ball.nonStrikerId)).toBe(true);
          expect(dismissed.has(ball.batterId) || dismissed.has(ball.nonStrikerId)).toBe(false);

          // Overs: 0-based, at most 6 legal balls, ballInOver counts legal balls.
          expect(ball.over).toBe(over);
          if (ball.legal) legalInOver += 1;
          expect(ball.ballInOver).toBe(legalInOver);
          expect(legalInOver).toBeLessThanOrEqual(6);

          // One bowler per over, from the bowling team; never two overs in a row.
          expect(bowlingIds.has(ball.bowlerId)).toBe(true);
          const overBowler = bowlerOfOver.get(ball.over);
          if (overBowler) expect(ball.bowlerId).toBe(overBowler);
          else {
            expect(bowlerOfOver.get(ball.over - 1)).not.toBe(ball.bowlerId);
            bowlerOfOver.set(ball.over, ball.bowlerId);
          }
          const overs = oversByBowler.get(ball.bowlerId) ?? new Set<number>();
          overs.add(ball.over);
          oversByBowler.set(ball.bowlerId, overs);

          // Strike: the next ball is faced by whoever battersAfter says (or the new batter).
          const next = list[i + 1];
          if (next) {
            const after = battersAfter(ball);
            if (!ball.wicket) {
              expect([next.batterId, next.nonStrikerId]).toEqual([
                after.strikerId,
                after.nonStrikerId,
              ]);
            } else {
              const survivor =
                ball.wicket.playerOutId === after.strikerId ? after.nonStrikerId : after.strikerId;
              const survivorAtStrike = survivor === after.strikerId;
              expect(survivorAtStrike ? next.batterId : next.nonStrikerId).toBe(survivor);
            }
          }
          if (ball.wicket) dismissed.add(ball.wicket.playerOutId);
          if (endsOver(ball)) {
            over += 1;
            legalInOver = 0;
          }
        });

        for (const overs of oversByBowler.values()) {
          expect(overs.size).toBeLessThanOrEqual(MAX_OVERS_PER_BOWLER);
        }
        expect(dismissed.size).toBeLessThanOrEqual(10);
        expect(list.filter((ball) => ball.legal).length).toBeLessThanOrEqual(120);
      }

      // Nothing is bowled after the innings or the match is decided.
      const card1 = sb.cards[0];
      const card2 = sb.cards[1];
      expect(card1?.complete).toBe(true);
      expect(card2?.complete).toBe(true);
      if (card2 && card2.runs >= (sb.target ?? Infinity)) {
        const last = balls.at(-1) as Delivery;
        const beforeLast = card2.runs - last.totalRuns;
        expect(beforeLast).toBeLessThan(sb.target as number);
      }
    });
  }
});

describe("simulateCycle: realistic and reproducible", () => {
  it("the same seed gives exactly the same match", () => {
    expect(play("same-seed")).toEqual(play("same-seed"));
    expect(play("same-seed")).not.toEqual(play("other-seed"));
  });

  it("scores look like T20 cricket on average (100 matches)", () => {
    const totals: number[] = [];
    let fours = 0;
    let sixes = 0;
    let wides = 0;
    for (let seed = 1000; seed < 1100; seed++) {
      const sb = computeScoreboard(play(seed), context);
      const first = sb.cards[0];
      if (!first) throw new Error("no first innings");
      totals.push(first.runs);
      fours += first.fours;
      sixes += first.sixes;
      wides += first.extras.wides;
    }
    const average = totals.reduce((a, b) => a + b, 0) / totals.length;
    expect(average).toBeGreaterThan(120);
    expect(average).toBeLessThan(220);
    expect(fours / 100).toBeGreaterThan(8);
    expect(sixes / 100).toBeGreaterThan(3);
    expect(wides).toBeGreaterThan(0);
  }, 20_000); // CPU-heavy: slower when the whole suite runs at once

  it("death overs are riskier than the middle overs", () => {
    const middle = outcomeWeights({ ...deriveState([], context), over: 8 });
    const death = outcomeWeights({ ...deriveState([], context), over: 18 });
    expect(death.six).toBeGreaterThan(middle.six);
    expect(death.wicket).toBeGreaterThan(middle.wicket);
    expect(death.dot).toBeLessThan(middle.dot);
  });
});

describe("deriveState", () => {
  it("starts with the openers of the team batting first", () => {
    const state = deriveState([], context);
    expect(state).toMatchObject({
      innings: 1,
      over: 0,
      legalInOver: 0,
      strikerId: "p1",
      nonStrikerId: "p2",
      bowlerId: null,
    });
  });

  it("opens innings 2 with the other team once innings 1 is over", () => {
    const balls = play("innings-break");
    const inningsOne = balls.filter((ball) => ball.innings === 1);
    const state = deriveState(inningsOne, context);
    expect(state).toMatchObject({
      innings: 2,
      over: 0,
      strikerId: "p12",
      nonStrikerId: "p13",
      bowlerId: null,
      previousOverBowlerId: null,
      matchComplete: false,
    });
    expect(state.battingTeam.shortName).toBe("DHK");
  });

  it("resumes mid-over with the same bowler, as a new leader would after a crash", () => {
    const balls = play("resume");
    const midOver = balls.findIndex(
      (ball) => ball.over === 3 && ball.ballInOver === 2 && ball.legal,
    );
    const prefix = balls.slice(0, midOver + 1);
    const state = deriveState(prefix, context);
    expect(state).toMatchObject({
      innings: 1,
      over: 3,
      legalInOver: 2,
      bowlerId: prefix.at(-1)?.bowlerId,
    });
    expect(nextDelivery(state, createRng("x")).bowlerId).toBe(prefix.at(-1)?.bowlerId);
  });

  it("brings in the next batter at the dismissed batter's end", () => {
    const balls = play("wicket");
    const index = balls.findIndex((ball) => ball.wicket && ball.innings === 1);
    const out = balls[index] as Delivery;
    const state = deriveState(balls.slice(0, index + 1), context);
    const atCrease = [state.strikerId, state.nonStrikerId];
    expect(atCrease).not.toContain(out.wicket?.playerOutId);
    expect(atCrease).toContain("p3");
  });

  it("reports the match complete after the last ball", () => {
    expect(deriveState(play("done"), context).matchComplete).toBe(true);
  });
});

describe("nextDelivery with a forced outcome (/simulate next)", () => {
  const state = deriveState([], context);

  it("uses the forced runs and marks boundaries", () => {
    const four = nextDelivery(state, createRng(1), {
      runsBat: 4,
      extras: { type: null, runs: 0 },
      wicket: null,
    });
    expect(four).toMatchObject({
      runsBat: 4,
      totalRuns: 4,
      isFour: true,
      isSix: false,
      legal: true,
      ballInOver: 1,
    });
  });

  it("a forced wide is not a legal ball", () => {
    const wide = nextDelivery(state, createRng(1), {
      runsBat: 0,
      extras: { type: "wide", runs: 1 },
      wicket: null,
    });
    expect(wide).toMatchObject({ legal: false, ballInOver: 0, totalRuns: 1 });
  });

  it("a forced wicket gets the striker out by default, with a fielder for a catch", () => {
    const caught = nextDelivery(state, createRng(1), {
      runsBat: 0,
      extras: { type: null, runs: 0 },
      wicket: { kind: "caught" },
    });
    expect(caught.wicket).toMatchObject({
      kind: "caught",
      playerOutId: "p1",
      fielderId: expect.any(String),
    });
  });

  it("a forced run out can name the non-striker; its runs are not a boundary", () => {
    const runOut = nextDelivery(state, createRng(1), {
      runsBat: 4,
      extras: { type: null, runs: 0 },
      wicket: { kind: "runout", playerOutId: "p2" },
    });
    expect(runOut).toMatchObject({ isFour: false, wicket: { kind: "runout", playerOutId: "p2" } });
  });

  it("a stumping is by the keeper", () => {
    const stumped = nextDelivery(state, createRng(1), {
      runsBat: 0,
      extras: { type: null, runs: 0 },
      wicket: { kind: "stumped" },
    });
    expect(stumped.wicket?.fielderId).toBe("p17");
  });

  it("refuses to bowl once the match is over", () => {
    expect(() => nextDelivery({ ...state, matchComplete: true }, createRng(1))).toThrow(
      /match is over/,
    );
  });
});
