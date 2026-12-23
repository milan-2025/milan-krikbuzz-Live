import Link from "next/link";
import { matchCardView, statusBadge, type TeamLine } from "@/client/match-card";
import type { FeedState } from "@/client/ws";
import type { Scoreboard } from "@/shared/scoreboard";
import type { MatchStatus, PublicMatch } from "@/shared/types";
import { ConnectionPill } from "../ConnectionPill";
import { ThemeToggle } from "../ThemeToggle";

/**
 * The sticky score bar (§10): teams, runs/wickets, overs, run rate, live dot. The score is the
 * hero. `pulse` flashes it red for a wicket.
 */
export function ScoreBar({
  match,
  status,
  scoreboard,
  feedState,
  pulse,
}: {
  match: PublicMatch;
  status: MatchStatus;
  scoreboard: Scoreboard;
  feedState: FeedState;
  pulse: boolean;
}) {
  const badge = statusBadge(status);
  const view = matchCardView(match.teamA, match.teamB, scoreboard, status);
  const chase = scoreboard.innings === 2 && scoreboard.requiredRunRate !== null;

  return (
    <section
      aria-label="Score"
      className="scorebar sticky top-0 z-20 overflow-hidden px-4 pt-3 pb-4 shadow-pop"
    >
      {pulse && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 animate-wicket-pulse bg-wicket"
        />
      )}
      <div className="relative mx-auto max-w-3xl lg:max-w-7xl">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            aria-label="All matches"
            className="-ml-2 grid size-12 shrink-0 place-items-center rounded-xl text-scorebar-ink hover:bg-white/10"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
            >
              <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
          <div className="min-w-0 grow">
            <h1 className="truncate font-extrabold">
              {match.teamA.shortName} v {match.teamB.shortName}
            </h1>
            <p className="truncate text-sm text-scorebar-muted">
              {match.format} · {match.title}
            </p>
          </div>
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-extrabold tracking-wider">
            {badge.tone === "live" && (
              <span
                aria-hidden="true"
                className="size-2 animate-live-pulse rounded-full bg-scorebar-live"
              />
            )}
            {badge.label}
          </span>
          {/* Phones change the theme from the Home header: the score keeps the room here. */}
          <div className="hidden md:block">
            <ThemeToggle onScorebar />
          </div>
        </div>

        <ul className="mt-3 space-y-2 lg:grid lg:grid-cols-2 lg:gap-x-12 lg:space-y-0">
          {view.lines.map((line) => (
            <TeamScore key={line.shortName} line={line} />
          ))}
        </ul>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm tabular-nums text-scorebar-muted">
          <span>
            CRR <strong className="text-scorebar-ink">{scoreboard.runRate.toFixed(2)}</strong>
          </span>
          {scoreboard.batters.length > 0 && (
            <span>
              Partnership{" "}
              <strong className="text-scorebar-ink">
                {scoreboard.partnership.runs} ({scoreboard.partnership.balls})
              </strong>
            </span>
          )}
          {chase && (
            <span>
              RRR{" "}
              <strong className="text-scorebar-ink">
                {scoreboard.requiredRunRate!.toFixed(2)}
              </strong>
            </span>
          )}
          <span className="ml-auto">
            <ConnectionPill state={feedState} />
          </span>
        </div>
        {view.situation && <p className="mt-2 text-sm font-semibold">{view.situation}</p>}
      </div>
    </section>
  );
}

function TeamScore({ line }: { line: TeamLine }) {
  return (
    <li className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className={`w-1.5 shrink-0 rounded-full ${line.batting ? "h-10" : "h-7"} ${line.side === "a" ? "bg-team-a" : "bg-team-b"}`}
        />
        <span className="text-sm font-extrabold tracking-wide text-scorebar-muted">
          {line.shortName}
        </span>
        <span className={`truncate font-semibold ${line.batting ? "" : "text-scorebar-muted"}`}>
          {line.name}
          {line.batting && <span className="sr-only"> (batting)</span>}
        </span>
      </div>
      {line.score ? (
        <span className="shrink-0 text-right tabular-nums">
          <span
            key={line.score}
            className={`inline-block animate-score-tick ${line.batting ? "text-score" : "text-xl font-bold text-scorebar-muted"}`}
          >
            {line.score}
          </span>
          <span className="ml-1.5 text-sm text-scorebar-muted">{line.overs} ov</span>
        </span>
      ) : (
        <span className="shrink-0 text-sm text-scorebar-muted">{line.note}</span>
      )}
    </li>
  );
}
