import { NextResponse } from "next/server";
import { chatSchema } from "@/shared/schemas";
import { requireUser } from "@/server/lib/auth";
import { getConfig } from "@/server/lib/config";
import { AppError } from "@/server/lib/errors";
import { readJson } from "@/server/lib/http";
import { keys } from "@/server/lib/keys";
import { logger } from "@/server/lib/logger";
import { enforceRateLimit } from "@/server/lib/rate-limit";
import { getRedis } from "@/server/lib/redis";
import { route } from "@/server/lib/route";
import { CHAT_RATE_LIMIT, CHAT_RATE_WINDOW_MS, publishChat } from "@/server/services/chat";
import { requireRecentMatch } from "@/server/services/match-lookup";
import { moderateChat } from "@/server/services/moderation";
import { seatFan } from "@/server/services/stands";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * POST /api/matches/:id/chat (fan/admin, §6 and §8 M5) → 201 { message }.
 * 400 for a bad body, 429 rate_limited (5 per 10s, with Retry-After), 422 message_blocked.
 * The message goes to the sender's stand (from Redis) straight away; MongoDB is written by the
 * chat flushers.
 */
export const POST = route<Context>(async (req, { params }) => {
  const user = requireUser(req);
  const match = await requireRecentMatch((await params).id);
  const { text } = await readJson(req, chatSchema);
  const redis = getRedis();

  // Blocked messages count too, so the filter can't be probed at speed.
  await enforceRateLimit({
    key: keys.chatRate(match._id, user.id),
    limit: CHAT_RATE_LIMIT,
    windowMs: CHAT_RATE_WINDOW_MS,
    message: "You're sending messages very fast. Please wait a few seconds.",
  });

  const verdict = await moderateChat(text);
  if (!verdict.allowed) {
    // The text itself is not logged: it may be abuse aimed at someone.
    logger.info({ matchId: match._id, userId: user.id, reason: verdict.reason }, "chat blocked");
    throw new AppError("message_blocked", verdict.message);
  }

  const config = getConfig();
  const { stand } = await seatFan(match._id, user.id, false, {
    redis,
    instanceId: config.INSTANCE_ID,
    standSize: config.CHAT_STAND_SIZE,
  });
  const message = await publishChat(redis, {
    matchId: match._id,
    stand,
    userId: user.id,
    name: user.name,
    text,
  });
  return NextResponse.json({ message }, { status: 201 });
});
