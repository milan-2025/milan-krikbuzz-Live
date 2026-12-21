import { z } from "zod";
import { sinceSchema } from "@/shared/schemas";
import { route } from "@/server/lib/route";
import { getBallJsonsSince } from "@/server/services/balls";
import { requireMatch } from "@/server/services/match-lookup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const querySchema = z.object({ since: sinceSchema });

/**
 * GET /api/matches/:id/balls?since=<seq> → 200 { balls: [every ball with seq > since, ascending] }.
 * The cached JSON is sent as it is, without parsing it again.
 */
export const GET = route<Context>(async (req, { params }) => {
  const { since } = querySchema.parse({
    since: new URL(req.url).searchParams.get("since") ?? undefined,
  });
  const match = await requireMatch((await params).id);
  const jsons = await getBallJsonsSince(match, since);
  return new Response(`{"balls":[${jsons.join(",")}]}`, {
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
});
