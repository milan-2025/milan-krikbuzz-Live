import { randomUUID } from "node:crypto";
import { afterAll, beforeAll } from "vitest";
import type { Team } from "@/shared/types";
import { ensureIndexes } from "@/server/lib/indexes";
import { closeMongo, connectMongo } from "@/server/lib/mongo";
import { closeRedis, connectRedis } from "@/server/lib/redis";
import { getMatch, matchesCollection, type MatchDoc } from "@/server/services/matches";

/** Connects to the integration MongoDB/Redis for the whole file. */
export function connectIntegrationServices(): void {
  beforeAll(async () => {
    await Promise.all([connectMongo(), connectRedis()]);
    await ensureIndexes();
  });
  afterAll(async () => {
    await Promise.all([closeMongo(), closeRedis()]);
  });
}

/** A fresh match with its own id, so tests never share state. */
export async function createMatch(teamA: Team, teamB: Team, oversPerInnings = 20): Promise<string> {
  const id = `it-${randomUUID().slice(0, 8)}`;
  await matchesCollection().insertOne({
    _id: id,
    title: "Test match",
    teamA,
    teamB,
    format: "T20",
    oversPerInnings,
    status: "live",
    cycle: 1,
    currentInnings: 1,
    lastSeq: 0,
    createdAt: new Date(),
  });
  return id;
}

export async function currentMatch(matchId: string): Promise<MatchDoc> {
  const match = await getMatch(matchId);
  if (!match) throw new Error(`match ${matchId} missing`);
  return match;
}
