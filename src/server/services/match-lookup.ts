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
