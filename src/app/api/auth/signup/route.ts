import { NextResponse } from "next/server";
import { signupSchema } from "@/shared/schemas";
import { hashPassword, signToken } from "@/server/lib/auth";
import { clientIp, readJson } from "@/server/lib/http";
import { route } from "@/server/lib/route";
import { limitAuthAttempts } from "@/server/services/auth-limits";
import { createUser, toPublicUser } from "@/server/services/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/auth/signup → 201 { token, user }. Always creates a fan unless in ADMIN_EMAILS. */
export const POST = route(async (req) => {
  await limitAuthAttempts("signup", clientIp(req));
  const input = await readJson(req, signupSchema);
  const user = await createUser({
    email: input.email,
    name: input.name,
    passwordHash: await hashPassword(input.password),
  });
  const publicUser = toPublicUser(user);
  return NextResponse.json({ token: signToken(publicUser), user: publicUser }, { status: 201 });
});
