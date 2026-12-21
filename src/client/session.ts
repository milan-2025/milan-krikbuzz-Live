import { useSyncExternalStore } from "react";
import type { AuthResponse, PublicUser } from "@/shared/types";

/**
 * The signed-in fan: the API token and user, kept in localStorage so a reload keeps them
 * signed in. Watching needs none of this (§10); it is for predicting, chatting and asking.
 */
export interface Session {
  token: string;
  user: PublicUser;
  /** When the token stops working (ms since epoch), from its `exp`. */
  expiresAt: number;
}

export const SESSION_STORAGE_KEY = "krikbuzz:session";
/** Fired in this tab when the session changes (other tabs get the storage event). */
const SESSION_EVENT = "krikbuzz:session";

/** Reads `exp` from a JWT without checking it: the server checks every request anyway. */
export function tokenExpiry(token: string): number | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    return typeof exp === "number" ? exp * 1000 : null;
  } catch {
    return null;
  }
}

export function sessionFrom(auth: AuthResponse): Session | null {
  const expiresAt = tokenExpiry(auth.token);
  return expiresAt === null ? null : { token: auth.token, user: auth.user, expiresAt };
}

/** A stored session, or null if missing, broken or expired. */
export function parseSession(raw: string | null, now = Date.now()): Session | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<Session>;
    const user = value.user;
    if (
      typeof value.token !== "string" ||
      typeof value.expiresAt !== "number" ||
      !user ||
      typeof user.id !== "string" ||
      typeof user.name !== "string" ||
      typeof user.email !== "string"
    ) {
      return null;
    }
    return value.expiresAt > now ? (value as Session) : null;
  } catch {
    return null;
  }
}

function readStored(): string | null {
  try {
    return localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function write(value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(SESSION_STORAGE_KEY);
    else localStorage.setItem(SESSION_STORAGE_KEY, value);
  } catch {
    // Private mode: they stay signed in for this page view only.
    memory = value;
  }
  window.dispatchEvent(new Event(SESSION_EVENT));
}

let memory: string | null = null;

export function saveSession(session: Session): void {
  write(JSON.stringify(session));
}

export function clearSession(): void {
  write(null);
}

/** The current session (expired ones count as signed out). */
export function currentSession(): Session | null {
  return parseSession(readStored() ?? memory);
}

// useSyncExternalStore needs the same object while nothing changed.
let cachedRaw: string | null | undefined;
let cached: Session | null = null;
function snapshot(): Session | null {
  const raw = readStored() ?? memory;
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parseSession(raw);
  }
  return cached && cached.expiresAt > Date.now() ? cached : null;
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SESSION_STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(SESSION_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(SESSION_EVENT, onChange);
  };
}

/** The session, live; `undefined` while rendering on the server (not known yet). */
export function useSession(): Session | null | undefined {
  return useSyncExternalStore(subscribe, snapshot, () => undefined);
}
