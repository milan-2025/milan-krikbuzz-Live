import { MongoServerError, ObjectId, type Collection } from "mongodb";
import type { UserRole } from "@/shared/types";
import { getConfig } from "@/server/lib/config";
import { AppError } from "@/server/lib/errors";
import { getDb } from "@/server/lib/mongo";

export interface UserDoc {
  _id: ObjectId;
  /** Unique, lowercased. */
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  createdAt: Date;
}

/** The user as the API returns it (§6). Never includes the password hash. */
export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export function usersCollection(): Collection<UserDoc> {
  return getDb().collection<UserDoc>("users");
}

export function toPublicUser(user: UserDoc): PublicUser {
  return { id: user._id.toHexString(), email: user.email, name: user.name, role: user.role };
}

/** Admins come only from ADMIN_EMAILS (or the seed script). The request never sets a role. */
export function isAdminEmail(email: string): boolean {
  return getConfig().ADMIN_EMAILS.includes(email.toLowerCase());
}

export async function createUser(input: {
  email: string;
  passwordHash: string;
  name: string;
}): Promise<UserDoc> {
  const user: UserDoc = {
    _id: new ObjectId(),
    email: input.email.toLowerCase(),
    passwordHash: input.passwordHash,
    name: input.name,
    role: isAdminEmail(input.email) ? "admin" : "fan",
    createdAt: new Date(),
  };
  try {
    await usersCollection().insertOne(user);
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) {
      throw new AppError("email_taken", "This email already has an account.");
    }
    throw error;
  }
  return user;
}

export function findUserByEmail(email: string): Promise<UserDoc | null> {
  return usersCollection().findOne({ email: email.toLowerCase() });
}

/** Promotes a user listed in ADMIN_EMAILS at login. Never demotes (seeded admins stay admins). */
export async function syncAdminRole(user: UserDoc): Promise<UserDoc> {
  if (user.role === "admin" || !isAdminEmail(user.email)) return user;
  await usersCollection().updateOne({ _id: user._id }, { $set: { role: "admin" } });
  return { ...user, role: "admin" };
}
