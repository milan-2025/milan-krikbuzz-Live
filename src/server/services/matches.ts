import type { Collection } from "mongodb";
import { OVERS_PER_INNINGS } from "@/shared/overs";
import type { ScoreboardContext } from "@/shared/scoreboard";
import type { Innings, MatchStatus, PublicMatch, Team } from "@/shared/types";
import { getDb } from "@/server/lib/mongo";
import { DESERT_HAWKS, MONSOON_KINGS } from "@/server/sim/rosters";

export const DEMO_MATCH_ID = "demo";

/** §5 `matches`. */
export interface MatchDoc {
  _id: string;
  title: string;
  teamA: Team;
  teamB: Team;
  format: "T20";
  oversPerInnings: number;
  status: MatchStatus;
  /** The demo match loops forever; each full match is one cycle. */
  cycle: number;
  currentInnings: Innings;
  /** Atomic counter for ball seq. Never reset. */
  lastSeq: number;
  createdAt: Date;
}

export type { PublicMatch } from "@/shared/types";

export function matchesCollection(): Collection<MatchDoc> {
  return getDb().collection<MatchDoc>("matches");
}

export function toPublicMatch(match: MatchDoc): PublicMatch {
  return {
    id: match._id,
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    format: match.format,
    oversPerInnings: match.oversPerInnings,
    status: match.status,
    cycle: match.cycle,
    currentInnings: match.currentInnings,
  };
}

/** Creates the always-live demo match at boot if it is missing. Never touches an existing one. */
export async function ensureDemoMatch(): Promise<void> {
  await matchesCollection().updateOne(
    { _id: DEMO_MATCH_ID },
    {
      $setOnInsert: {
        title: `${MONSOON_KINGS.name} v ${DESERT_HAWKS.name}`,
        teamA: MONSOON_KINGS,
        teamB: DESERT_HAWKS,
        format: "T20",
        oversPerInnings: OVERS_PER_INNINGS,
        status: "live",
        cycle: 1,
        currentInnings: 1,
        lastSeq: 0,
        createdAt: new Date(),
      },
    },
    { upsert: true },
  );
}

export function getMatch(matchId: string): Promise<MatchDoc | null> {
  return matchesCollection().findOne({ _id: matchId });
}

/** Live matches first, then upcoming, then the rest; the demo match leads its group. */
export async function listMatches(): Promise<MatchDoc[]> {
  const order: Record<MatchStatus, number> = {
    live: 0,
    innings_break: 0,
    upcoming: 1,
    completed: 2,
  };
  const matches = await matchesCollection().find({}).limit(100).toArray();
  return matches.sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      Number(b._id === DEMO_MATCH_ID) - Number(a._id === DEMO_MATCH_ID) ||
      a.createdAt.getTime() - b.createdAt.getTime(),
  );
}

/** Ids of matches being played now, not counting the demo match. Deploys wait for these (§11.5). */
export async function liveRealMatches(): Promise<string[]> {
  const matches = await matchesCollection()
    .find(
      { _id: { $ne: DEMO_MATCH_ID }, status: { $in: ["live", "innings_break"] } },
      { projection: { _id: 1 } },
    )
    .toArray();
  return matches.map((match) => match._id);
}

/** Team A bats first in odd cycles and team B in even ones, so the demo match alternates. */
export function scoreboardContext(match: MatchDoc, cycle = match.cycle): ScoreboardContext {
  const teamAFirst = cycle % 2 === 1;
  return {
    battingFirst: teamAFirst ? match.teamA : match.teamB,
    bowlingFirst: teamAFirst ? match.teamB : match.teamA,
    oversPerInnings: match.oversPerInnings,
    cycle,
  };
}

export function playerNames(match: MatchDoc): Map<string, string> {
  return new Map([...match.teamA.players, ...match.teamB.players].map((p) => [p.id, p.name]));
}
