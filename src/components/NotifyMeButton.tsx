"use client";

import { useState } from "react";

/**
 * "Notify me" for upcoming matches (decision 3 in docs/PHASES.md). It is always shown; web push
 * (phase 27) makes it subscribe. Until then a tap says so, in plain words.
 */
export function NotifyMeButton() {
  const [asked, setAsked] = useState(false);
  return (
    <div>
      <button
        type="button"
        className="btn btn-secondary"
        aria-expanded={asked}
        onClick={() => setAsked(true)}
      >
        <BellIcon />
        Notify me
      </button>
      <p role="status" className="mt-2 min-h-6 text-sm text-ink-muted">
        {asked && "Match alerts are almost ready. You'll be able to turn them on right here."}
      </p>
    </div>
  );
}

function BellIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path
        d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" strokeLinecap="round" />
    </svg>
  );
}
