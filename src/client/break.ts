import type { MatchStatus } from "@/shared/types";

/** Decision 10: what the floating timer says during a break; null when there's no break. */
export function breakLabel(status: MatchStatus): string | null {
  if (status === "innings_break") return "Innings 2 starts in";
  if (status === "completed") return "Next match starts in";
  return null;
}

/** "0:29", "1:00"; null once the time is up. */
export function countdown(ms: number): string | null {
  if (ms <= 0) return null;
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
