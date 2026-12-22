import { NextResponse } from "next/server";
import { askSchema } from "@/shared/schemas";
import { answerQuestion, ASK_RATE_LIMIT, ASK_RATE_WINDOW_MS } from "@/server/ai/ask";
import { requireUser } from "@/server/lib/auth";
import { readJson } from "@/server/lib/http";
import { keys } from "@/server/lib/keys";
import { enforceRateLimit } from "@/server/lib/rate-limit";
import { route } from "@/server/lib/route";
import { requireRecentMatch } from "@/server/services/match-lookup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * POST /api/matches/:id/ask (fan/admin, §6 and §8 M6 b) → 200 { answer }.
 * 401 without a token, 404 unknown match, 400 bad body, 429 rate_limited (10 a minute, with
 * Retry-After). AI trouble never becomes an error: the answer is then the template, the refusal
 * or a friendly "try again", always within 8 s.
 */
export const POST = route<Context>(async (req, { params }) => {
  const user = requireUser(req);
  const match = await requireRecentMatch((await params).id);
  const { question } = await readJson(req, askSchema);
  await enforceRateLimit({
    key: keys.askRate(user.id),
    limit: ASK_RATE_LIMIT,
    windowMs: ASK_RATE_WINDOW_MS,
    message: "You're asking very fast. Please wait a little before the next question.",
  });
  const { answer } = await answerQuestion(match._id, question);
  return NextResponse.json({ answer });
});
