import { NextResponse } from "next/server";
import { route } from "@/server/lib/route";
import { getScoreboard } from "@/server/services/balls";
import { requireMatch } from "@/server/services/match-lookup";
import { toPublicMatch } from "@/server/services/matches";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** GET /api/matches/:id → 200 { match, scoreboard }, or 404 not_found. */
export const GET = route<Context>(async (_req, { params }) => {
  const match = await requireMatch((await params).id);
  return NextResponse.json(
    { match: toPublicMatch(match), scoreboard: await getScoreboard(match) },
    { headers: { "Cache-Control": "no-store" } },
  );
});
