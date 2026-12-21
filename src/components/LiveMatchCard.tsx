"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type MatchSummary } from "@/client/api";
import {
  applyBall,
  ballHeadline,
  matchCardView,
  statusBadge,
  type BallTone,
  type TeamLine,
} from "@/client/match-card";
import { MatchFeed, type FeedState } from "@/client/ws";
import type { BallMessage } from "@/shared/types";
import { ConnectionPill } from "./ConnectionPill";

/** Spread fans' refetches over a few seconds when an innings changes (§11.4 thundering herd). */
const REFETCH_JITTER_MS = 5_000;

const HEADLINE_STYLE: Record<BallTone, string> = {
  wicket: "bg-wicket text-wicket-ink",
  boundary: "bg-boundary text-boundary-ink",
  run: "bg-run text-run-ink",
  dot: "bg-surface-sunken text-ink",
  extra: "bg-surface-sunken text-ink",
};

/**
 * The big card for a live match on Home. It starts from the server-rendered scoreboard and
 * stays live over the WebSocket, using each ball's snapshot (no request per ball).
 */
export function LiveMatchCard({
  initial,
  initialBall,
  sinceSeq,
}: {
  initial: MatchSummary;
  initialBall: BallMessage | null;
  /** The latest stored seq when the page was rendered (balls after it come live). */
  sinceSeq: number;
}) {
  const [summary, setSummary] = useState(initial);
  const [latest, setLatest] = useState(initialBall);
  const [feedState, setFeedState] = useState<FeedState>("connecting");

  useEffect(() => {
    let refetchTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const refetch = () => {
      clearTimeout(refetchTimer);
      refetchTimer = setTimeout(() => {
        api
          .match(initial.id)
          .then(({ match, scoreboard }) => {
            if (!cancelled) setSummary((s) => ({ ...s, status: match.status, scoreboard }));
          })
          .catch(() => {
            // Keep showing the last score; the next ball or status message tries again.
          });
      }, Math.random() * REFETCH_JITTER_MS);
    };

    const feed = new MatchFeed({
      matchId: initial.id,
      initialSeq: sinceSeq,
      fetchBallsSince: (matchId, since) => api.ballsSince(matchId, since),
      onState: setFeedState,
      onBall: (ball) => {
        setLatest(ball);
        setSummary((s) => {
          const next = applyBall(s.scoreboard, ball);
          if (next === "refetch") {
            refetch();
            return s;
          }
          return { ...s, status: s.status === "upcoming" ? "live" : s.status, scoreboard: next };
        });
      },
      onMessage: (message) => {
        if (message.type !== "status") return;
        setSummary((s) => ({ ...s, status: message.status }));
        refetch();
      },
    });
    feed.start();
    return () => {
      cancelled = true;
      clearTimeout(refetchTimer);
      feed.stop();
    };
  }, [initial.id, sinceSeq]);

  const badge = statusBadge(summary.status);
  const view = matchCardView(summary.teamA, summary.teamB, summary.scoreboard, summary.status);
  const headline = latest ? ballHeadline(latest) : null;

  return (
    <article className="card overflow-hidden" aria-labelledby={`match-${summary.id}`}>
      <div className="scorebar p-5">
        <div className="flex items-center justify-between gap-3">
          <p id={`match-${summary.id}`} className="text-sm font-semibold text-scorebar-muted">
            {summary.title}
          </p>
          <StatusBadge label={badge.label} live={badge.tone === "live"} />
        </div>
        <ul className="mt-4 space-y-3">
          {view.lines.map((line) => (
            <TeamRow key={line.shortName} line={line} />
          ))}
        </ul>
        {view.situation && (
          <p className="mt-4 text-sm font-semibold text-scorebar-ink">{view.situation}</p>
        )}
      </div>

      <div className="space-y-4 p-5">
        {headline && latest ? (
          <p
            key={latest.seq}
            className="flex animate-ball-in items-center gap-3"
            aria-live="polite"
            aria-atomic="true"
          >
            <span
              className={`rounded-lg px-2.5 py-1 text-sm font-extrabold tracking-wide ${HEADLINE_STYLE[headline.tone]}`}
            >
              {headline.label}
            </span>
            <span className="text-ink">{headline.text}</span>
          </p>
        ) : (
          <p className="text-ink-muted">The first ball is coming up.</p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href={`/match/${summary.id}`} className="btn btn-primary grow text-lg sm:grow-0">
            Watch live
          </Link>
          <ConnectionPill state={feedState} />
        </div>
      </div>
    </article>
  );
}

function StatusBadge({ label, live }: { label: string; live: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-extrabold tracking-wider ${
        live ? "bg-white/10 text-scorebar-ink" : "bg-white/10 text-scorebar-muted"
      }`}
    >
      {live && (
        <span
          aria-hidden="true"
          className="size-2 animate-live-pulse rounded-full bg-scorebar-live"
        />
      )}
      {label}
    </span>
  );
}

function TeamRow({ line }: { line: TeamLine }) {
  return (
    <li className="flex items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className={`h-9 w-1.5 shrink-0 rounded-full ${line.side === "a" ? "bg-team-a" : "bg-team-b"}`}
        />
        <span className="text-sm font-extrabold tracking-wide text-scorebar-muted">
          {line.shortName}
        </span>
        <span
          className={`truncate font-semibold ${line.batting ? "text-scorebar-ink" : "text-scorebar-muted"}`}
        >
          {line.name}
          {line.batting && <span className="sr-only"> (batting)</span>}
        </span>
      </div>
      {line.score ? (
        <span className="shrink-0 text-right tabular-nums">
          <span
            key={line.score}
            className={`inline-block animate-score-tick font-extrabold ${line.batting ? "text-3xl" : "text-xl text-scorebar-muted"}`}
          >
            {line.score}
          </span>
          <span className="ml-1.5 text-sm text-scorebar-muted">({line.overs})</span>
        </span>
      ) : (
        <span className="shrink-0 text-sm text-scorebar-muted">{line.note}</span>
      )}
    </li>
  );
}
