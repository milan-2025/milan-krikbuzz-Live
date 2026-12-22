import { matchIdSchema } from "@/shared/schemas";
import { AppError } from "@/server/lib/errors";
import { getMatch, type MatchDoc } from "./matches";

/** The match for a route's `:id`, or 404 not_found. */
export async function requireMatch(id: string): Promise<MatchDoc> {
  const parsed = matchIdSchema.safeParse(id);
  const match = parsed.success ? await getMatch(parsed.data) : null;
  if (!match) throw new AppError("not_found", "This match does not exist.");
  return match;
}

/** How stale the hot-path copy of a match may be. The Lua locks decide; this only routes. */
const RECENT_MATCH_MAX_AGE_MS = 1_000;
const recent = new Map<string, { at: number; match: Promise<MatchDoc | null> }>();

/**
 * Like requireMatch, but reads MongoDB at most once a second per match on this copy, so a
 * burst of 50k predictions makes a handful of reads, not 50k (§11.4). Concurrent callers share
 * one read. Safe because the over and innings locks live in Redis, keyed by cycle, and a cycle
 * is closed before the next one starts: a request that sees a just-ended cycle gets "locked",
 * never a prediction for overs that will not be bowled.
 */
export async function requireRecentMatch(id: string, now = Date.now()): Promise<MatchDoc> {
  const parsed = matchIdSchema.safeParse(id);
  if (!parsed.success) throw new AppError("not_found", "This match does not exist.");
  let entry = recent.get(parsed.data);
  if (!entry || now - entry.at > RECENT_MATCH_MAX_AGE_MS) {
    entry = { at: now, match: getMatch(parsed.data) };
    recent.set(parsed.data, entry);
    // A failed read is not kept: the next request tries again.
    entry.match.catch(() => recent.delete(parsed.data));
  }
  const match = await entry.match;
  if (!match) throw new AppError("not_found", "This match does not exist.");
  return match;
}
