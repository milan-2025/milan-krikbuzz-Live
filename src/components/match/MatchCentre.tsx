"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/client/api";
import { EMPTY_CHAT, withMessages, withStand, type ChatState } from "@/client/chat";
import { scoreAnnouncement } from "@/client/commentary";
import { LiveScore } from "@/client/live-score";
import { useIsDesktop } from "@/client/media";
import { MatchFeed, type FeedState } from "@/client/ws";
import type { BallMessage, Delivery, MatchStatus, PublicMatch } from "@/shared/types";
import { AtTheCrease } from "./AtTheCrease";
import { BallFeed, type FeedItem } from "./BallFeed";
import { AskAiButton, BottomTabs, type MatchTab } from "./BottomTabs";
import { Celebration, type CelebrationKind } from "./Celebration";
import { ScoreBar } from "./ScoreBar";
import { Scorecard } from "./Scorecard";
import { PredictPanel, type LeaderboardPush, type ScoredPush } from "./PredictPanel";
import { AskPanel } from "./SidePanels";

/** §10 Performance: the Chat tab's code loads only when it is first shown. */
const ChatPanel = dynamic(() => import("./ChatPanel").then((m) => m.ChatPanel), {
  loading: () => (
    <section className="card p-5" aria-label="Chat" aria-busy="true">
      <p className="text-xs font-extrabold tracking-wider text-brand-text uppercase">Chat</p>
      <div className="mt-3 h-64 animate-pulse rounded-2xl bg-surface-sunken" />
    </section>
  ),
});

type LiveView = "commentary" | "scorecard";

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
  /** AI lines already written for `recent`, by ball seq. */
  commentary?: Record<number, string>;
  /** The latest stored seq when the page was rendered. */
  lastSeq: number;
}

/**
 * The match page. Phones: score bar, one section at a time, bottom tabs. Desktop (≥ 1024px):
 * the feed in the centre with Predict + Leaderboard and Chat side panels (§10).
 */
export function MatchCentre({
  match,
  deliveries,
  recent,
  commentary: initialCommentary = {},
  lastSeq,
}: MatchCentreProps) {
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
  const [commentary, setCommentary] = useState<Record<number, string>>(initialCommentary);
  const [feedState, setFeedState] = useState<FeedState>("connecting");
  const [celebration, setCelebration] = useState<{ kind: CelebrationKind; seq: number } | null>(
    null,
  );
  const [announcement, setAnnouncement] = useState({ polite: "", urgent: "" });
  const [tab, setTab] = useState<MatchTab>("live");
  const [view, setView] = useState<LiveView>("commentary");
  const [leaderboardPush, setLeaderboardPush] = useState<LeaderboardPush | null>(null);
  const [scoredPush, setScoredPush] = useState<ScoredPush | null>(null);
  const [chat, setChat] = useState<ChatState>(EMPTY_CHAT);
  const isDesktop = useIsDesktop();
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
        } else if (message.type === "leaderboard") {
          setLeaderboardPush({ top: message.top, at: Date.now() });
        } else if (message.type === "predictions" && message.state === "scored") {
          setScoredPush({ innings: message.innings, over: message.over, at: Date.now() });
        } else if (message.type === "commentary") {
          setCommentary((all) => ({ ...all, [message.ballSeq]: message.text }));
        } else if (message.type === "stand") {
          setChat((state) => withStand(state, message.stand, message.fans));
        } else if (message.type === "chat") {
          setChat((state) => withMessages(state, message.stand, message.messages));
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

  const aiWritten = Object.keys(commentary).length > 0;
  // On phones only the chosen tab shows; on desktop both side panels always show.
  const shown = (section: MatchTab) => (tab === section ? "" : "hidden lg:block");

  return (
    <div
      className={`min-h-dvh pb-24 lg:pb-8 ${celebration?.kind === "wicket" ? "animate-shake" : ""}`}
    >
      <ScoreBar
        match={match}
        status={status}
        scoreboard={scoreboard}
        feedState={feedState}
        pulse={celebration?.kind === "wicket"}
      />

      <main className="mx-auto max-w-3xl px-4 py-4 lg:grid lg:max-w-7xl lg:grid-cols-[18rem_minmax(0,1fr)_20rem] lg:items-start lg:gap-6 xl:grid-cols-[20rem_minmax(0,1fr)_22rem]">
        <aside className={`${shown("predict")} lg:order-1`} aria-label="Predict and leaderboard">
          <PredictPanel
            match={match}
            deliveries={live.balls}
            scoreboard={scoreboard}
            status={status}
            cycle={live.cycle}
            active={tab === "predict" || isDesktop}
            leaderboardPush={leaderboardPush}
            scoredPush={scoredPush}
          />
        </aside>

        <div
          className={`${tab === "live" || tab === "ask" ? "" : "hidden lg:block"} space-y-4 lg:order-2`}
        >
          {tab === "ask" ? (
            <AskPanel onBack={() => setTab("live")} />
          ) : (
            <>
              <AtTheCrease scoreboard={scoreboard} />
              <div className="flex items-center justify-between gap-3">
                <div
                  role="group"
                  aria-label="Show"
                  className="inline-flex rounded-full border border-line bg-surface p-1"
                >
                  {(["commentary", "scorecard"] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={view === option}
                      onClick={() => setView(option)}
                      className={`min-h-11 rounded-full px-4 text-sm font-bold ${
                        view === option ? "bg-brand text-brand-ink shadow-card" : "text-ink-muted"
                      }`}
                    >
                      {option === "commentary" ? "Commentary" : "Scorecard"}
                    </button>
                  ))}
                </div>
                {view === "commentary" && (
                  <p className="text-right text-sm text-ink-muted">
                    {aiWritten ? "Written by AI from ball data" : "Ball by ball"}
                  </p>
                )}
              </div>
              {view === "commentary" ? (
                <BallFeed items={items} />
              ) : (
                <Scorecard match={match} scoreboard={scoreboard} />
              )}
            </>
          )}
        </div>

        <aside className={`${shown("chat")} lg:order-3`} aria-label="Chat panel">
          {(tab === "chat" || isDesktop) && (
            <ChatPanel
              matchId={match.id}
              chat={chat}
              deliveries={live.balls}
              scoreboard={scoreboard}
              feedState={feedState}
              onSent={(message) => setChat((state) => withMessages(state, null, [message]))}
            />
          )}
        </aside>
      </main>

      {/* §10: floats bottom-right on the Live tab. On desktop the Live view is always there. */}
      {tab !== "ask" && (
        <AskAiButton
          onClick={() => setTab("ask")}
          className={tab === "live" ? "" : "hidden lg:inline-flex"}
        />
      )}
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

function teamName(match: PublicMatch, shortName: string): string {
  return [match.teamA, match.teamB].find((t) => t.shortName === shortName)?.name ?? shortName;
}
