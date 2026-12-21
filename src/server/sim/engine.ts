import type { OutcomeInput } from "@/shared/schemas";
import { BALLS_PER_OVER, isLegalDelivery } from "@/shared/overs";
import type { Extras, NewDelivery, Team, Wicket, WicketKind } from "@/shared/types";
import { pickOne, pickWeighted, type Rng } from "./rng";
import type { SimState } from "./state";

/** Most overs one bowler may bowl in a T20 innings. */
export const MAX_OVERS_PER_BOWLER = 4;

type Outcome =
  "dot" | "one" | "two" | "three" | "four" | "six" | "wicket" | "wide" | "noball" | "bye";

/** Base chances per delivery, in percent (architecture.md §9.1). They add up to 100. */
export const BASE_WEIGHTS: Readonly<Record<Outcome, number>> = {
  dot: 35,
  one: 30,
  two: 8,
  three: 1,
  four: 11,
  six: 5,
  wicket: 4.5,
  wide: 3,
  noball: 1,
  bye: 1.5,
};

const DEATH_OVERS_FROM = 15; // overs 16–20

/** Small, readable adjustments: the death overs and a tough chase mean more risk. */
export function outcomeWeights(state: SimState): Record<Outcome, number> {
  const weights = { ...BASE_WEIGHTS };
  if (state.over >= DEATH_OVERS_FROM) {
    weights.dot *= 0.8;
    weights.four *= 1.3;
    weights.six *= 1.6;
    weights.wicket *= 1.3;
  }
  const { requiredRunRate } = state.scoreboard;
  if (state.innings === 2 && requiredRunRate !== null && requiredRunRate > 10) {
    weights.six *= 1.3;
    weights.four *= 1.15;
    weights.wicket *= 1.2;
  }
  return weights;
}

const WICKET_KINDS: Readonly<Record<WicketKind, number>> = {
  caught: 55,
  bowled: 20,
  lbw: 15,
  runout: 7,
  stumped: 3,
};

const none: Extras = { type: null, runs: 0 };

/** Decides what happens on the next delivery (runs, extras, wicket). */
function randomOutcome(state: SimState, rng: Rng): OutcomeInput {
  switch (pickWeighted(rng, outcomeWeights(state))) {
    case "dot":
      return { runsBat: 0, extras: none, wicket: null };
    case "one":
      return { runsBat: 1, extras: none, wicket: null };
    case "two":
      return { runsBat: 2, extras: none, wicket: null };
    case "three":
      return { runsBat: 3, extras: none, wicket: null };
    case "four":
      return { runsBat: 4, extras: none, wicket: null };
    case "six":
      return { runsBat: 6, extras: none, wicket: null };
    case "wicket": {
      const kind = pickWeighted(rng, WICKET_KINDS);
      // A run out can come while going for a run that was completed first.
      const runsBat = kind === "runout" && rng.next() < 0.4 ? 1 : 0;
      return { runsBat, extras: none, wicket: { kind } };
    }
    case "wide": {
      const roll = rng.next();
      return {
        runsBat: 0,
        extras: { type: "wide", runs: roll < 0.9 ? 1 : roll < 0.95 ? 2 : 5 },
        wicket: null,
      };
    }
    case "noball": {
      const offBat = pickWeighted(rng, { "0": 50, "1": 25, "4": 15, "6": 10 });
      return { runsBat: Number(offBat), extras: { type: "noball", runs: 1 }, wicket: null };
    }
    case "bye":
      return {
        runsBat: 0,
        extras: { type: rng.next() < 0.5 ? "bye" : "legbye", runs: rng.next() < 0.8 ? 1 : 4 },
        wicket: null,
      };
  }
}

/** Players who can bowl: bowlers and all-rounders, or anyone if that list runs out. */
function bowlingOptions(team: Team): string[] {
  return team.players
    .filter((player) => player.role === "bowler" || player.role === "allrounder")
    .map((player) => player.id);
}

/**
 * The bowler for a new over: never the previous over's bowler, never more than 4 overs.
 * Front-line bowlers are favoured, and so is whoever has more overs left.
 */
export function chooseBowler(state: SimState, rng: Rng): string {
  const maxBalls = MAX_OVERS_PER_BOWLER * BALLS_PER_OVER;
  const canBowl = (id: string) =>
    id !== state.previousOverBowlerId && (state.bowlerBalls.get(id) ?? 0) < maxBalls;

  let eligible = bowlingOptions(state.bowlingTeam).filter(canBowl);
  // Part-timers only if every front-line option is used up (keeps the over count possible).
  if (eligible.length === 0)
    eligible = state.bowlingTeam.players.map((player) => player.id).filter(canBowl);
  if (eligible.length === 0) throw new Error("No bowler can bowl the next over");

  const roles = new Map(state.bowlingTeam.players.map((player) => [player.id, player.role]));
  const weights: Record<string, number> = {};
  for (const id of eligible) {
    const oversLeft =
      MAX_OVERS_PER_BOWLER - Math.floor((state.bowlerBalls.get(id) ?? 0) / BALLS_PER_OVER);
    weights[id] = oversLeft * (roles.get(id) === "bowler" ? 3 : 1);
  }
  return pickWeighted(rng, weights);
}

function keeperId(team: Team): string {
  return (team.players.find((player) => player.role === "keeper") ?? team.players[0])?.id as string;
}

function fullWicket(
  wicket: NonNullable<OutcomeInput["wicket"]>,
  state: SimState,
  bowlerId: string,
  rng: Rng,
): Wicket {
  const fielders = state.bowlingTeam.players.map((player) => player.id);
  const playerOutId =
    wicket.playerOutId ??
    (wicket.kind === "runout" && rng.next() < 0.4 ? state.nonStrikerId : state.strikerId);
  let fielderId = wicket.fielderId;
  if (!fielderId && wicket.kind === "stumped") fielderId = keeperId(state.bowlingTeam);
  if (!fielderId && (wicket.kind === "caught" || wicket.kind === "runout")) {
    fielderId =
      rng.next() < 0.05
        ? bowlerId
        : pickOne(
            rng,
            fielders.filter((id) => id !== bowlerId),
          );
  }
  return fielderId
    ? { kind: wicket.kind, playerOutId, fielderId }
    : { kind: wicket.kind, playerOutId };
}

/**
 * The next delivery for this state: a random one, or `forced` (from `/simulate` next).
 * `forced` must already be a valid outcome (checked by `outcomeSchema`).
 */
export function nextDelivery(state: SimState, rng: Rng, forced?: OutcomeInput): NewDelivery {
  if (state.matchComplete) throw new Error("The match is over; start the next cycle first");
  const bowlerId = state.bowlerId ?? chooseBowler(state, rng);
  const outcome = forced ?? randomOutcome(state, rng);
  const legal = isLegalDelivery(outcome.extras.type);
  const isRunOut = outcome.wicket?.kind === "runout";

  return {
    cycle: state.cycle,
    innings: state.innings,
    over: state.over,
    ballInOver: legal ? state.legalInOver + 1 : state.legalInOver,
    legal,
    battingTeam: state.battingTeam.shortName,
    bowlingTeam: state.bowlingTeam.shortName,
    batterId: state.strikerId,
    nonStrikerId: state.nonStrikerId,
    bowlerId,
    runsBat: outcome.runsBat,
    extras: outcome.extras,
    totalRuns: outcome.runsBat + outcome.extras.runs,
    wicket: outcome.wicket ? fullWicket(outcome.wicket, state, bowlerId, rng) : null,
    // 4s and 6s off the bat are boundaries; runs completed before a run out never are.
    isFour: outcome.runsBat === 4 && !isRunOut,
    isSix: outcome.runsBat === 6 && !isRunOut,
  };
}
