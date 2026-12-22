import { NextResponse } from "next/server";
import { adminSettingsSchema } from "@/shared/schemas";
import { requireRole } from "@/server/lib/auth";
import { readJson } from "@/server/lib/http";
import { logger } from "@/server/lib/logger";
import { route } from "@/server/lib/route";
import { getAdminSettings, setAiCommentary } from "@/server/services/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/settings (admin only, decision 8) → 200 { settings }. 401 / 403 otherwise. */
export const GET = route(async (req) => {
  requireRole(req, "admin");
  return NextResponse.json({ settings: await getAdminSettings() });
});

/** POST /api/admin/settings { aiCommentary } (admin only) → 200 { settings }. */
export const POST = route(async (req) => {
  const admin = requireRole(req, "admin");
  const body = await readJson(req, adminSettingsSchema);
  await setAiCommentary(body.aiCommentary);
  logger.info({ userId: admin.id, aiCommentary: body.aiCommentary }, "admin changed settings");
  return NextResponse.json({ settings: await getAdminSettings() });
});
