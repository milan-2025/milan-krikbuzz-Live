import type { MatchSummary } from "@/client/api";
import { AppHeader } from "@/components/AppHeader";
import { DuringAMatch } from "@/components/DuringAMatch";
import { LiveMatchCard } from "@/components/LiveMatchCard";
import { WicketAlertButton } from "@/components/WicketAlertButton";
import { getBallJsonsSince, getScoreboard } from "@/server/services/balls";
import { listMatches, toPublicMatch } from "@/server/services/matches";
import type { BallMessage } from "@/shared/types";

export const dynamic = "force-dynamic";

interface HomeMatch {
  summary: MatchSummary;
  latestBall: BallMessage | null;
  lastSeq: number;
}

/** Everything Home shows, read straight from the ball store and caches (no API round trip). */
async function loadMatches(): Promise<HomeMatch[]> {
  const matches = await listMatches();
  return Promise.all(
    matches.map(async (match) => {
      const scoreboard = await getScoreboard(match);
      const { id, title, teamA, teamB, status } = toPublicMatch(match);
      const last =
        scoreboard.lastSeq > 0 ? await getBallJsonsSince(match, scoreboard.lastSeq - 1) : [];
      return {
        summary: { id, title, teamA, teamB, status, scoreboard },
        latestBall: last[0] ? (JSON.parse(last[0]) as BallMessage) : null,
        lastSeq: match.lastSeq,
      };
    }),
  );
}

export default async function HomePage() {
  const matches = await loadMatches();
  // The demo loops, so a "finished" demo restarts at once: it still belongs under "Live now".
  const live = matches.filter((m) => m.summary.status !== "upcoming");
  const upcoming = matches.filter((m) => m.summary.status === "upcoming");
  const alertMatch = upcoming[0] ?? live[0];

  return (
    <>
      <AppHeader />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
      >
        <section aria-labelledby="live-now" className="space-y-4">
          <h1 id="live-now" className="text-2xl font-extrabold tracking-tight">
            Live now
          </h1>
          {live.length > 0 ? (
            live.map((m) => (
              <LiveMatchCard
                key={m.summary.id}
                initial={m.summary}
                initialBall={m.latestBall}
                sinceSeq={m.lastSeq}
              />
            ))
          ) : (
            <p className="card p-5 text-ink-muted">No match is live right now.</p>
          )}
        </section>

        <div className="space-y-6">
          <section aria-labelledby="upcoming" className="card p-5">
            <h2 id="upcoming" className="text-lg font-bold">
              Upcoming
            </h2>
            {upcoming.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {upcoming.map((m) => (
                  <li key={m.summary.id} className="rounded-xl bg-surface-sunken p-3 font-semibold">
                    {m.summary.teamA.name} v {m.summary.teamB.name}
                    <span className="block text-sm font-normal text-ink-muted">
                      {m.summary.title}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <>
                <p className="mt-2 font-semibold">No other matches scheduled yet</p>
                <p className="mt-1 text-ink-muted">
                  We&apos;ll list them here as soon as they&apos;re announced.
                </p>
              </>
            )}
            {/* Decision 3: "Notify me" subscribes to web push. With no other match listed it
                follows the live one, so the fan hears about its wickets. */}
            {alertMatch && (
              <WicketAlertButton
                className="mt-4"
                label="Notify me"
                matchId={alertMatch.summary.id}
                matchName={`${alertMatch.summary.teamA.name} v ${alertMatch.summary.teamB.name}`}
              />
            )}
          </section>
          <DuringAMatch />
        </div>
      </main>
    </>
  );
}
