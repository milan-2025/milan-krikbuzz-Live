"use client";

import { useEffect, useState } from "react";
import { api } from "@/client/api";
import { applyTheme, useAppliedTheme } from "@/client/theme";
import { MatchFeed, type FeedMessage, type FeedState } from "@/client/ws";
import type { BallMessage } from "@/shared/types";

const SWATCHES: Array<{ name: string; bg: string; ink: string }> = [
  { name: "canvas / ink", bg: "bg-canvas", ink: "text-ink" },
  { name: "surface / ink-muted", bg: "bg-surface", ink: "text-ink-muted" },
  { name: "surface-sunken", bg: "bg-surface-sunken", ink: "text-ink" },
  { name: "brand (actions)", bg: "bg-brand", ink: "text-brand-ink" },
  { name: "run", bg: "bg-run", ink: "text-run-ink" },
  { name: "boundary (4 / 6)", bg: "bg-boundary", ink: "text-boundary-ink" },
  { name: "wicket", bg: "bg-wicket", ink: "text-wicket-ink" },
  { name: "warn-soft / warn", bg: "bg-warn-soft", ink: "text-warn" },
];

const STATE_LABEL: Record<FeedState, string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting…",
  offline: "Offline",
};

export function DevPreview() {
  return (
    <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-2">
      <ThemeSwitch />
      <section className="card p-5" aria-labelledby="tokens">
        <h2 id="tokens" className="text-lg font-bold">
          Colour tokens
        </h2>
        <ul className="mt-3 grid grid-cols-2 gap-2">
          {SWATCHES.map((swatch) => (
            <li
              key={swatch.name}
              className={`${swatch.bg} ${swatch.ink} rounded-xl border border-line p-3 text-sm font-semibold`}
            >
              {swatch.name}
            </li>
          ))}
        </ul>
        <p className="mt-4 flex flex-wrap gap-3 text-sm font-semibold">
          <span className="text-brand-text">brand-text link</span>
          <span className="text-boundary-text">boundary-text</span>
          <span className="text-wicket-text">wicket-text</span>
        </p>
      </section>
      <section
        className="scorebar rounded-[var(--radius-card)] p-5 shadow-card"
        aria-label="Score bar"
      >
        <div className="flex items-center justify-between text-sm text-scorebar-muted">
          <span className="flex items-center gap-2">
            <span className="size-2.5 animate-live-pulse rounded-full bg-scorebar-live" />
            <span className="font-bold tracking-wide text-scorebar-ink">LIVE</span>
          </span>
          <span>T20 · Demo match</span>
        </div>
        <div className="mt-3 flex items-end justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="h-10 w-1.5 rounded-full bg-team-a" />
            <div>
              <div className="text-sm font-semibold text-scorebar-muted">Monsoon Kings</div>
              <div className="text-score tabular-nums">104/2</div>
            </div>
          </div>
          <div className="text-right text-sm tabular-nums text-scorebar-muted">
            <div className="text-lg font-bold text-scorebar-ink">12.4 ov</div>
            CRR 8.21
          </div>
        </div>
      </section>
      <LiveFeedPreview />
    </main>
  );
}

/** Preview only: the real theme toggle (saved choice) is phase 14. */
function ThemeSwitch() {
  const theme = useAppliedTheme();
  const choose = applyTheme;
  return (
    <section className="card flex flex-wrap items-center gap-3 p-5 lg:col-span-2">
      <h2 className="mr-auto text-lg font-bold">Theme preview</h2>
      {(["light", "dark"] as const).map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => choose(option)}
          aria-pressed={theme === option}
          className={`btn ${theme === option ? "btn-primary" : "btn-secondary"}`}
        >
          {option === "light" ? "Light" : "Night stadium"}
        </button>
      ))}
    </section>
  );
}

function LiveFeedPreview() {
  const [state, setState] = useState<FeedState>("connecting");
  const [balls, setBalls] = useState<BallMessage[]>([]);
  const [status, setStatus] = useState<string>("—");

  useEffect(() => {
    let feed: MatchFeed | null = null;
    let cancelled = false;
    const startFeed = (initialSeq?: number) => {
      if (cancelled) return;
      feed = new MatchFeed({
        matchId: "demo",
        initialSeq,
        onBall: (ball) => setBalls((list) => [ball, ...list].slice(0, 12)),
        onMessage: (message: FeedMessage) => {
          if (message.type === "status")
            setStatus(`${message.status} · innings ${message.innings}`);
        },
        onState: setState,
        fetchBallsSince: (matchId, since) => api.ballsSince(matchId, since),
        storage: null,
      });
      feed.start();
    };
    // Begin 5 balls back, so the preview shows catch-up and then live balls.
    api
      .match("demo")
      .then(({ scoreboard }) => startFeed(Math.max(0, scoreboard.lastSeq - 5)))
      .catch(() => startFeed());
    return () => {
      cancelled = true;
      feed?.stop();
    };
  }, []);

  return (
    <section className="card p-5" aria-labelledby="feed">
      <div className="flex items-center justify-between">
        <h2 id="feed" className="text-lg font-bold">
          Live feed (WebSocket client)
        </h2>
        <span
          className={`rounded-full px-3 py-1 text-sm font-bold ${
            state === "live"
              ? "bg-run text-run-ink"
              : state === "offline"
                ? "bg-surface-sunken text-offline"
                : "bg-warn-soft text-warn"
          }`}
          role="status"
        >
          {STATE_LABEL[state]}
        </span>
      </div>
      <p className="mt-1 text-sm text-ink-muted">Match status: {status}</p>
      <ol className="mt-3 space-y-2" aria-live="polite">
        {balls.map((ball) => (
          <li
            key={ball.seq}
            className="flex items-center justify-between rounded-xl bg-surface-sunken px-3 py-2 text-sm tabular-nums"
          >
            <span>
              #{ball.seq} · {ball.over}.{ball.ballInOver} · {ball.bowler.name} to {ball.batter.name}
            </span>
            <span
              className={`grid size-8 place-items-center rounded-full font-bold ${
                ball.wicket
                  ? "bg-wicket text-wicket-ink"
                  : ball.isFour || ball.isSix
                    ? "bg-boundary text-boundary-ink"
                    : "bg-surface text-ink"
              }`}
            >
              {ball.wicket ? "W" : ball.totalRuns}
            </span>
          </li>
        ))}
        {balls.length === 0 && (
          <li className="text-sm text-ink-muted">Waiting for the next ball…</li>
        )}
      </ol>
    </section>
  );
}
