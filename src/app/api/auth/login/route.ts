import { NextResponse } from "next/server";
import { loginSchema } from "@/shared/schemas";
import { signToken, verifyPassword } from "@/server/lib/auth";
import { AppError } from "@/server/lib/errors";
import { clientIp, readJson } from "@/server/lib/http";
import { route } from "@/server/lib/route";
import { limitAuthAttempts } from "@/server/services/auth-limits";
import { findUserByEmail, syncAdminRole, toPublicUser } from "@/server/services/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/auth/login → 200 { token, user }, or 401 invalid_credentials. */
export const POST = route(async (req) => {
  await limitAuthAttempts("login", clientIp(req));
  const input = await readJson(req, loginSchema);
  const found = await findUserByEmail(input.email);
  // Always run bcrypt, so an unknown email takes as long as a wrong password.
  if (!(await verifyPassword(input.password, found?.passwordHash ?? null)) || !found) {
    throw new AppError("invalid_credentials", "Wrong email or password.");
  }
  const publicUser = toPublicUser(await syncAdminRole(found));
  return NextResponse.json({ token: signToken(publicUser), user: publicUser });
});
