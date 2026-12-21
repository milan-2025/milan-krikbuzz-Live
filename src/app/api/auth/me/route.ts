import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { requireUser } from "@/server/lib/auth";
import { AppError } from "@/server/lib/errors";
import { route } from "@/server/lib/route";
import { toPublicUser, usersCollection } from "@/server/services/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/auth/me → 200 { user } (extra, for the UI to check a saved token). */
export const GET = route(async (req) => {
  const auth = requireUser(req);
  const user = ObjectId.isValid(auth.id)
    ? await usersCollection().findOne({ _id: new ObjectId(auth.id) })
    : null;
  if (!user) throw new AppError("unauthorized", "Please sign in again.");
  return NextResponse.json(
    { user: toPublicUser(user) },
    { headers: { "Cache-Control": "no-store" } },
  );
});
