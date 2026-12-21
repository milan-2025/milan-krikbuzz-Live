import { NextResponse } from "next/server";
import { simulateSchema } from "@/shared/schemas";
import { requireRole } from "@/server/lib/auth";
import { readJson } from "@/server/lib/http";
import { route } from "@/server/lib/route";
import { requireMatch } from "@/server/services/match-lookup";
import { getMatch } from "@/server/services/matches";
import { getIntervalMs, isPaused, setIntervalMs, setPaused } from "@/server/sim/controls";
import { bowlNext, resetCycle } from "@/server/sim/writer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

async function simState(matchId: string) {
  const [match, paused, intervalMs] = await Promise.all([
    getMatch(matchId),
    isPaused(matchId),
    getIntervalMs(matchId),
  ]);
  return {
    paused,
    intervalMs,
    status: match?.status,
    cycle: match?.cycle,
    innings: match?.currentInnings,
    lastSeq: match?.lastSeq,
  };
}

/**
 * POST /api/matches/:id/simulate (admin only, §9.3) → 200 { ok: true, ball?, state }.
 * 401 without a token, 403 for a fan.
 */
export const POST = route<Context>(async (req, { params }) => {
  requireRole(req, "admin");
  const match = await requireMatch((await params).id);
  const body = await readJson(req, simulateSchema);

  let ball;
  switch (body.action) {
    case "next":
      ball = (await bowlNext(match._id, body.outcome)).message;
      break;
    case "pause":
      await setPaused(match._id, true);
      break;
    case "resume":
      await setPaused(match._id, false);
      break;
    case "reset":
      await resetCycle(match._id);
      break;
    case "speed":
      await setIntervalMs(match._id, body.intervalMs);
      break;
  }
  return NextResponse.json({
    ok: true,
    ...(ball ? { ball } : {}),
    state: await simState(match._id),
  });
});
