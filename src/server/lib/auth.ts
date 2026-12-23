import { createSecretKey, type KeyObject } from "node:crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { UserRole } from "@/shared/types";
import { getConfig } from "./config";
import { AppError } from "./errors";

const BCRYPT_COST = 10;
const TOKEN_TTL = "7d";

/** The signed-in user, as carried in the JWT (§8 M1: payload `{ sub, role, name }`). */
export interface AuthUser {
  id: string;
  role: UserRole;
  name: string;
}

const tokenPayloadSchema = z.object({
  sub: z.string().min(1),
  role: z.enum(["fan", "admin"]),
  name: z.string(),
});

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

// Compared against when the email is unknown, so a wrong email takes as long as a wrong password.
let dummyHash: Promise<string> | undefined;

export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  if (hash === null) {
    await bcrypt.compare(
      password,
      await (dummyHash ??= bcrypt.hash("not-a-real-password", BCRYPT_COST)),
    );
    return false;
  }
  return bcrypt.compare(password, hash);
}

// Given the text, jsonwebtoken works out what kind of key it is again for every single request.
let cachedKey: { secret: string; key: KeyObject } | undefined;

function jwtKey(): KeyObject {
  const secret = getConfig().JWT_SECRET;
  if (cachedKey?.secret !== secret) cachedKey = { secret, key: createSecretKey(secret, "utf8") };
  return cachedKey.key;
}

export function signToken(user: AuthUser): string {
  return jwt.sign({ role: user.role, name: user.name }, jwtKey(), {
    algorithm: "HS256",
    expiresIn: TOKEN_TTL,
    subject: user.id,
  });
}

/** Returns the user for a valid token, or null for a missing, bad or expired one. */
export function verifyToken(token: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, jwtKey(), { algorithms: ["HS256"] });
    const payload = tokenPayloadSchema.parse(decoded);
    return { id: payload.sub, role: payload.role, name: payload.name };
  } catch {
    return null;
  }
}

function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  const match = header ? /^Bearer\s+(.+)$/i.exec(header.trim()) : null;
  return match?.[1] ?? null;
}

/** The signed-in user, or null when there is no valid token (for optional-auth routes). */
export function getUser(req: Request): AuthUser | null {
  const token = bearerToken(req);
  return token ? verifyToken(token) : null;
}

/** 401 unauthorized unless the request carries a valid token. */
export function requireUser(req: Request): AuthUser {
  const user = getUser(req);
  if (!user) throw new AppError("unauthorized", "Please sign in to do this.");
  return user;
}

/** 401 without a valid token, 403 forbidden when signed in with the wrong role. */
export function requireRole(req: Request, role: UserRole): AuthUser {
  const user = requireUser(req);
  if (user.role !== role) throw new AppError("forbidden", "You don't have permission to do this.");
  return user;
}
