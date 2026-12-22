import { NextResponse } from "next/server";
import { pushSubscribeSchema } from "@/shared/schemas";
import { getUser } from "@/server/lib/auth";
import { clientIp, readJson } from "@/server/lib/http";
import { keys } from "@/server/lib/keys";
import { enforceRateLimit } from "@/server/lib/rate-limit";
import { route } from "@/server/lib/route";
import { requireMatch } from "@/server/services/match-lookup";
import { saveSubscription } from "@/server/services/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/push/subscribe (§6, extra) → 201 { ok: true }. Auth is optional: signed in, the
 * subscription is linked to the fan. One row per browser endpoint.
 */
export const POST = route(async (req) => {
  await enforceRateLimit({
    key: keys.pushSubscribeRate(clientIp(req)),
    limit: 10,
    windowMs: 60_000,
    message: "Too many tries. Please wait a minute.",
    failOpen: true,
  });
  const input = await readJson(req, pushSubscribeSchema);
  await requireMatch(input.matchId);
  await saveSubscription(input, getUser(req)?.id ?? null);
  return NextResponse.json({ ok: true }, { status: 201 });
});
