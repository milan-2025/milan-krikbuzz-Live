"use client";

import { saveTheme, useAppliedTheme } from "@/client/theme";

/**
 * "Dark mode" on/off (§10: light by default, dark only when the user turns it on; the choice
 * is saved). A text label and a real switch for screen readers, 48px tall. On small phones
 * it reads "Dark" with a smaller track, so the header still fits at 360px; screen readers
 * always hear "Dark mode". `onScorebar` styles it for the dark score bar.
 */
export function ThemeToggle({ onScorebar = false }: { onScorebar?: boolean }) {
  const theme = useAppliedTheme();
  const dark = theme === "dark";
  const tone = onScorebar
    ? "text-scorebar-ink hover:bg-white/10"
    : "text-ink hover:bg-surface-sunken border border-line";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      // Unknown until the page runs (the server can't see the saved choice).
      disabled={theme === null}
      onClick={() => saveTheme(dark ? "light" : "dark")}
      className={`inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-sm font-bold sm:gap-2 sm:px-3 ${tone}`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="hidden size-5 sm:block"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        {dark ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path
              d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
              strokeLinecap="round"
            />
          </>
        ) : (
          <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" strokeLinejoin="round" />
        )}
      </svg>
      <span>
        Dark<span className="sr-only sm:not-sr-only"> mode</span>
      </span>
      <span
        aria-hidden="true"
        className={`relative h-5 w-8 rounded-full transition-colors sm:h-6 sm:w-10 ${dark ? "bg-brand" : onScorebar ? "bg-white/35" : "bg-ink-muted"}`}
      >
        <span
          className={`absolute top-0.5 size-4 rounded-full bg-white shadow-card transition-[left] sm:top-1 ${dark ? "left-3.5 sm:left-5" : "left-0.5 sm:left-1"}`}
        />
      </span>
    </button>
  );
}
