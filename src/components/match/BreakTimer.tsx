"use client";

import { useEffect, useState } from "react";
import { breakLabel, countdown } from "@/client/break";
import type { MatchStatus } from "@/shared/types";

/**
 * The floating countdown during a break (decision 10), top right: "Innings 2 starts in 0:29"
 * after innings 1, "Next match starts in 0:59" after the match. Screen readers hear it once,
 * not every second.
 */
export function BreakTimer({ status, resumesAt }: { status: MatchStatus; resumesAt: number }) {
  // Browser only: the server's clock would differ from the page's, so nothing is pre-rendered.
  const [now, setNow] = useState<number | null>(null);
  // Said once when the timer appears (a live region that changed every second would be noise).
  const [spoken, setSpoken] = useState("");

  useEffect(() => {
    const first = setTimeout(() => {
      const t = Date.now();
      const seconds = Math.max(1, Math.round((resumesAt - t) / 1000));
      setSpoken(seconds >= 90 ? `about ${Math.round(seconds / 60)} minutes` : `${seconds} seconds`);
      setNow(t);
    }, 0);
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [resumesAt]);

  const label = breakLabel(status);
  if (!label || now === null) return null;
  const left = countdown(resumesAt - now);

  return (
    <div
      className="glass fixed top-3 right-3 z-50 flex items-center gap-3 rounded-2xl border border-line px-4 py-2.5 shadow-pop lg:top-4 lg:right-6"
      role="status"
    >
      <span className="sr-only">
        {label} {spoken}.
      </span>
      <span aria-hidden="true" className="text-xl">
        ⏱️
      </span>
      <span aria-hidden="true" className="leading-tight">
        <span className="block text-xs font-bold text-ink-muted">{label}</span>
        <span className="block text-2xl font-extrabold tabular-nums">{left ?? "Starting…"}</span>
      </span>
    </div>
  );
}
