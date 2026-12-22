import { NextResponse } from "next/server";
import type { LeaderboardRow } from "@/shared/types";
import { getUser } from "@/server/lib/auth";
import { route } from "@/server/lib/route";
import { LEADERBOARD_TOP, leaderboardRow, leaderboardTop } from "@/server/services/leaderboard";
import { requireRecentMatch } from "@/server/services/match-lookup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Many fans open the Predict tab at once: the top 50 is read from Redis once a second per copy. */
const TOP_MAX_AGE_MS = 1_000;
const topCache = new Map<string, { at: number; rows: Promise<LeaderboardRow[]> }>();

function cachedTop(matchId: string, now = Date.now()): Promise<LeaderboardRow[]> {
  let entry = topCache.get(matchId);
  if (!entry || now - entry.at > TOP_MAX_AGE_MS) {
    entry = { at: now, rows: leaderboardTop(matchId, LEADERBOARD_TOP) };
    topCache.set(matchId, entry);
    entry.rows.catch(() => topCache.delete(matchId));
  }
  return entry.rows;
}

/**
 * GET /api/matches/:id/leaderboard (§6) → 200 { leaderboard: [{ rank, userId, name, points }] }:
 * the top 50, plus the caller's own row when they are signed in and outside it.
 */
export const GET = route<Context>(async (req, { params }) => {
  const match = await requireRecentMatch((await params).id);
  const user = getUser(req);
  const [top, own] = await Promise.all([
    cachedTop(match._id),
    user ? leaderboardRow(match._id, user.id) : Promise.resolve(null),
  ]);
  const leaderboard = own && !top.some((row) => row.userId === own.userId) ? [...top, own] : top;
  return NextResponse.json({ leaderboard });
});
