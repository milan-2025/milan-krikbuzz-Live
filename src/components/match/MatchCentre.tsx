"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/client/api";
import { scoreAnnouncement } from "@/client/commentary";
import { LiveScore } from "@/client/live-score";
import { MatchFeed, type FeedState } from "@/client/ws";
import type { BallMessage, Delivery, MatchStatus, PublicMatch } from "@/shared/types";
import { AtTheCrease } from "./AtTheCrease";
import { BallFeed, type FeedItem } from "./BallFeed";
import { AskAiButton, BottomTabs, TAB_LABEL, type MatchTab } from "./BottomTabs";
import { Celebration, type CelebrationKind } from "./Celebration";
import { ScoreBar } from "./ScoreBar";

/** Keep the feed light on low-end phones. */
const FEED_LIMIT = 60;
/** Only celebrate balls that just happened, not ones replayed while catching up. */
const CELEBRATE_IF_YOUNGER_MS = 10_000;

export interface MatchCentreProps {
  match: PublicMatch;
  /** This cycle's deliveries, oldest first (for the full live scoreboard). */
  deliveries: Delivery[];
  /** This cycle's latest ball messages, oldest first (for the feed). */
  recent: BallMessage[];
  /** The latest stored seq when the page was rendered. */
  lastSeq: number;
}

/** The match page (phone first): score bar, at the crease, feed, bottom tabs. */
export function MatchCentre({ match, deliveries, recent, lastSeq }: MatchCentreProps) {
  const router = useRouter();
  const [live] = useState(
    () =>
      new LiveScore(
        {
          teamA: match.teamA,
          teamB: match.teamB,
          oversPerInnings: match.oversPerInnings,
          cycle: match.cycle,
        },
        deliveries,
      ),
  );
  const [scoreboard, setScoreboard] = useState(live.scoreboard);
  const [status, setStatus] = useState<MatchStatus>(match.status);
  const [feed, setFeed] = useState<BallMessage[]>(() => [...recent].reverse());
  const [commentary, setCommentary] = useState<Record<number, string>>({});
  const [feedState, setFeedState] = useState<FeedState>("connecting");
  const [celebration, setCelebration] = useState<{ kind: CelebrationKind; seq: number } | null>(
    null,
  );
  const [announcement, setAnnouncement] = useState({ polite: "", urgent: "" });
  const [tab, setTab] = useState<MatchTab>("live");
  const celebrating = useRef(false);

  const endCelebration = useCallback(() => {
    celebrating.current = false;
    setCelebration(null);
  }, []);

  useEffect(() => {
    let resyncTimer: ReturnType<typeof setTimeout> | undefined;
    const feedClient = new MatchFeed({
      matchId: match.id,
      initialSeq: lastSeq,
      fetchBallsSince: (matchId, since) => api.ballsSince(matchId, since),
      onState: setFeedState,
      onBall: (ball) => {
        const cycleBefore = live.cycle;
        live.add(ball);
        const newCycle = live.cycle !== cycleBefore;
        if (!live.agreesWith(ball)) {
          // Should never happen; if it does, reload the page data once (jittered).
          clearTimeout(resyncTimer);
          resyncTimer = setTimeout(() => router.refresh(), Math.random() * 3_000);
        }
        const board = live.scoreboard;
        setScoreboard(board);
        setFeed((list) =>
          newCycle ? [ball] : [ball, ...list.filter((b) => b.seq < ball.seq)].slice(0, FEED_LIMIT),
        );

        const card = board.cards.find((c) => c.innings === ball.innings);
        const outName = ball.wicket
          ? card?.batters.find((b) => b.id === ball.wicket!.playerOutId)?.name
          : undefined;
        const team = card ? teamName(match, card.battingTeam) : "";
        const said = scoreAnnouncement(team, ball, outName);
        setAnnouncement(
          said.urgent ? { polite: "", urgent: said.text } : { polite: said.text, urgent: "" },
        );

        const fresh = Date.now() - Date.parse(ball.createdAt) < CELEBRATE_IF_YOUNGER_MS;
        const kind: CelebrationKind | null = ball.wicket
          ? "wicket"
          : ball.isSix
            ? "six"
            : ball.isFour
              ? "four"
              : null;
        // §10: never more than one celebration at a time.
        if (fresh && kind && !celebrating.current) {
          celebrating.current = true;
          setCelebration({ kind, seq: ball.seq });
        }
      },
      onMessage: (message) => {
        if (message.type === "status") {
          setStatus(message.status);
          if (message.cycle > live.cycle && message.status === "live") {
            live.startCycle(message.cycle);
            setScoreboard(live.scoreboard);
            setFeed([]);
          }
        } else if (message.type === "commentary") {
          setCommentary((all) => ({ ...all, [message.ballSeq]: message.text }));
        }
      },
    });
    feedClient.start();
    return () => {
      clearTimeout(resyncTimer);
      feedClient.stop();
    };
  }, [live, match, lastSeq, router]);

  const items = useMemo<FeedItem[]>(() => {
    const out = new Map(
      scoreboard.cards.flatMap((card) =>
        card.batters.filter((b) => b.out).map((b) => [b.id, b] as const),
      ),
    );
    return feed.map((ball) => ({
      ball,
      commentary: commentary[ball.seq],
      dismissed: ball.wicket ? out.get(ball.wicket.playerOutId) : undefined,
    }));
  }, [feed, commentary, scoreboard]);

  return (
    <div className={`min-h-dvh pb-24 ${celebration?.kind === "wicket" ? "animate-shake" : ""}`}>
      <ScoreBar
        match={match}
        status={status}
        scoreboard={scoreboard}
        feedState={feedState}
        pulse={celebration?.kind === "wicket"}
      />

      <main className="mx-auto max-w-3xl space-y-4 px-4 py-4">
        {tab === "live" ? (
          <>
            <AtTheCrease scoreboard={scoreboard} />
            <BallFeed items={items} aiWritten={Object.keys(commentary).length > 0} />
          </>
        ) : (
          <ComingSoon tab={tab} />
        )}
      </main>

      {tab === "live" && <AskAiButton onClick={() => setTab("ask")} />}
      <BottomTabs tab={tab} onChange={setTab} />

      {celebration && (
        <Celebration key={celebration.seq} kind={celebration.kind} onDone={endCelebration} />
      )}

      {/* §10: the score is announced once per ball; wickets interrupt. */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement.polite}
      </div>
      <div className="sr-only" aria-live="assertive" aria-atomic="true">
        {announcement.urgent}
      </div>
    </div>
  );
}

const SOON: Record<Exclude<MatchTab, "live">, { title: string; text: string }> = {
  predict: {
    title: "How many runs in the next over?",
    text: "Guess the runs in each over, win points and climb the leaderboard. Opening very soon!",
  },
  chat: {
    title: "Chat with your stand",
    text: "Cheer, react and talk cricket with fans in your stand. Opening very soon!",
  },
  ask: {
    title: "Ask anything about this match",
    text: "Who's the top scorer? How many sixes so far? Ask by typing or by voice. Opening very soon!",
  },
};

function ComingSoon({ tab }: { tab: Exclude<MatchTab, "live"> }) {
  return (
    <section className="card p-6" aria-label={TAB_LABEL[tab]}>
      <h2 className="text-xl font-extrabold">{SOON[tab].title}</h2>
      <p className="mt-2 text-ink-muted">{SOON[tab].text}</p>
    </section>
  );
}

function teamName(match: PublicMatch, shortName: string): string {
  return [match.teamA, match.teamB].find((t) => t.shortName === shortName)?.name ?? shortName;
}
