import { NextResponse } from "next/server";
import { route } from "@/server/lib/route";
import { getScoreboard } from "@/server/services/balls";
import { listMatches, toPublicMatch } from "@/server/services/matches";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/matches → 200 { matches: [{ id, title, teamA, teamB, status, scoreboard }] }. */
export const GET = route(async () => {
  const matches = await listMatches();
  const withScores = await Promise.all(
    matches.map(async (match) => {
      const { id, title, teamA, teamB, status } = toPublicMatch(match);
      return { id, title, teamA, teamB, status, scoreboard: await getScoreboard(match) };
    }),
  );
  return NextResponse.json({ matches: withScores }, { headers: { "Cache-Control": "no-store" } });
});
