"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { snapshotStore, type MatchSnapshot } from "@/client/offline-store";

/** The scores saved on this device, newest first. */
export function SavedScores() {
  const [saved, setSaved] = useState<MatchSnapshot[] | null>(null);

  useEffect(() => {
    let current = true;
    void snapshotStore()
      .list()
      .then((list) => {
        if (current) setSaved(list);
      });
    return () => {
      current = false;
    };
  }, []);

  if (saved === null) {
    return <div className="card h-24 animate-pulse" aria-busy="true" aria-label="Saved scores" />;
  }
  if (saved.length === 0) {
    return (
      <section className="card p-5 text-sm text-ink-muted" aria-label="Saved scores">
        No saved scores yet. Open a match while you are online and its score is kept here.
      </section>
    );
  }
  return (
    <section className="card p-5" aria-labelledby="saved-scores">
      <h2
        id="saved-scores"
        className="text-xs font-extrabold tracking-wider text-brand-text uppercase"
      >
        Saved scores
      </h2>
      <ul className="mt-3 divide-y divide-line">
        {saved.map((s) => (
          <li key={s.matchId}>
            <Link
              href={`/match/${s.matchId}`}
              className="flex min-h-14 flex-col justify-center rounded-xl py-2"
            >
              <span className="font-bold text-ink">
                {s.match.teamA.shortName} v {s.match.teamB.shortName} · {s.headline}
              </span>
              <span className="text-sm text-ink-muted">
                Saved at{" "}
                {new Date(s.savedAt).toLocaleTimeString(undefined, {
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
