import { BALLS_PER_OVER, isLegalDelivery } from "../overs";
import { battersAfter } from "../strike";
import type { Delivery, Extras, Innings, Team, Wicket } from "../types";

/** Test-only helpers: build realistic deliveries from a short script. */

export function makeTeam(shortName: string, name: string): Team {
  return {
    name,
    shortName,
    players: Array.from({ length: 11 }, (_, i) => ({
      id: `${shortName.toLowerCase()}${i + 1}`,
      name: `${shortName[0]}. ${shortName}Player${i + 1}`,
      role: i < 6 ? "batter" : "bowler",
    })),
  };
}

export const HOME = makeTeam("MNK", "Monsoon Kings");
export const AWAY = makeTeam("DHK", "Desert Hawks");

interface ScriptOptions {
  innings?: Innings;
  cycle?: number;
  startSeq?: number;
  batting?: Team;
  bowling?: Team;
  matchId?: string;
}

/**
 * Script tokens, separated by spaces:
 *   0–6      runs off the bat (4 and 6 are boundaries)
 *   W L st   bowled / lbw / stumped (striker)
 *   C Cb     caught by a fielder / caught and bowled
 *   roN      N runs, then the striker is run out going for one more
 *   rons     the non-striker is run out, no run
 *   wd Nwd   wide (1) / wide worth N
 *   nb nbN   no-ball (1) / no-ball with N off the bat
 *   bN lbN   N byes / leg-byes
 *   wdst     stumped off a wide
 */
export function playScript(script: string, options: ScriptOptions = {}): Delivery[] {
  const batting = options.batting ?? HOME;
  const bowling = options.bowling ?? AWAY;
  const bowlerIds = bowling.players.slice(6).map((player) => player.id);
  const batterIds = batting.players.map((player) => player.id);

  let seq = options.startSeq ?? 1;
  let over = 0;
  let ballInOver = 0;
  let striker = batterIds[0] as string;
  let nonStriker = batterIds[1] as string;
  let nextBatter = 2;
  const deliveries: Delivery[] = [];

  for (const token of script.trim().split(/\s+/).filter(Boolean)) {
    const bowlerId = bowlerIds[over % bowlerIds.length] as string;
    const { runsBat, extras, wicket } = parseToken(token, {
      striker,
      nonStriker,
      bowling,
      bowlerId,
    });
    const legal = isLegalDelivery(extras.type);
    if (legal) ballInOver += 1;

    const delivery: Delivery = {
      matchId: options.matchId ?? "demo",
      seq: seq++,
      cycle: options.cycle ?? 1,
      innings: options.innings ?? 1,
      over,
      ballInOver,
      legal,
      battingTeam: batting.shortName,
      bowlingTeam: bowling.shortName,
      batterId: striker,
      nonStrikerId: nonStriker,
      bowlerId,
      runsBat,
      extras,
      totalRuns: runsBat + extras.runs,
      wicket,
      isFour: token === "4" || token === "nb4",
      isSix: token === "6" || token === "nb6",
      createdAt: new Date(Date.UTC(2026, 11, 21, 10, 0, seq)).toISOString(),
    };
    deliveries.push(delivery);

    ({ strikerId: striker, nonStrikerId: nonStriker } = battersAfter(delivery));
    if (wicket) {
      const incoming = batterIds[nextBatter++] ?? `spare${nextBatter}`;
      if (wicket.playerOutId === striker) striker = incoming;
      else nonStriker = incoming;
    }
    if (legal && ballInOver === BALLS_PER_OVER) {
      over += 1;
      ballInOver = 0;
    }
  }
  return deliveries;
}

function parseToken(
  token: string,
  ctx: { striker: string; nonStriker: string; bowling: Team; bowlerId: string },
): { runsBat: number; extras: Extras; wicket: Wicket | null } {
  const none: Extras = { type: null, runs: 0 };
  const fielderId = ctx.bowling.players[1]?.id;
  const out = (kind: Wicket["kind"], playerOutId = ctx.striker, fielder?: string): Wicket =>
    fielder ? { kind, playerOutId, fielderId: fielder } : { kind, playerOutId };

  if (/^[0-6]$/.test(token)) return { runsBat: Number(token), extras: none, wicket: null };
  if (token === "W") return { runsBat: 0, extras: none, wicket: out("bowled") };
  if (token === "L") return { runsBat: 0, extras: none, wicket: out("lbw") };
  if (token === "C")
    return { runsBat: 0, extras: none, wicket: out("caught", ctx.striker, fielderId) };
  if (token === "Cb")
    return { runsBat: 0, extras: none, wicket: out("caught", ctx.striker, ctx.bowlerId) };
  if (token === "st")
    return { runsBat: 0, extras: none, wicket: out("stumped", ctx.striker, fielderId) };
  if (token === "rons") {
    return { runsBat: 0, extras: none, wicket: out("runout", ctx.nonStriker, fielderId) };
  }
  let match = /^ro(\d)$/.exec(token);
  if (match) {
    return {
      runsBat: Number(match[1]),
      extras: none,
      wicket: out("runout", ctx.striker, fielderId),
    };
  }
  if (token === "wdst") {
    return {
      runsBat: 0,
      extras: { type: "wide", runs: 1 },
      wicket: out("stumped", ctx.striker, fielderId),
    };
  }
  match = /^(\d?)wd$/.exec(token);
  if (match)
    return { runsBat: 0, extras: { type: "wide", runs: Number(match[1] || 1) }, wicket: null };
  match = /^nb(\d?)$/.exec(token);
  if (match)
    return { runsBat: Number(match[1] || 0), extras: { type: "noball", runs: 1 }, wicket: null };
  match = /^(lb|b)(\d)$/.exec(token);
  if (match) {
    return {
      runsBat: 0,
      extras: { type: match[1] === "lb" ? "legbye" : "bye", runs: Number(match[2]) },
      wicket: null,
    };
  }
  throw new Error(`Unknown script token: ${token}`);
}
