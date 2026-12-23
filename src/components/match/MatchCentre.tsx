"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/client/api";
import {
  askProblem,
  exampleQuestions,
  retrying,
  withAnswer,
  withFailure,
  withQuestion,
  type AskExchange,
} from "@/client/ask";
import type { Session } from "@/client/session";
import { EMPTY_CHAT, withMessages, withStand, type ChatState } from "@/client/chat";
import { scoreAnnouncement, withSummaries, type InningsSummaryView } from "@/client/commentary";
import { LiveScore } from "@/client/live-score";
import { useIsDesktop } from "@/client/media";
import { playMoment } from "@/client/sound";
import {
  makeSnapshot,
  offlineBanner,
  snapshotHeadline,
  snapshotStore,
} from "@/client/offline-store";
import { MatchFeed, type FeedState } from "@/client/ws";
import type { BallMessage, Delivery, MatchStatus, PublicMatch } from "@/shared/types";
import { AtTheCrease } from "./AtTheCrease";
import { BreakTimer } from "./BreakTimer";
import { BallFeed, type FeedEntry, type FeedItem } from "./BallFeed";
import { AskAiButton, BottomTabs, type MatchTab } from "./BottomTabs";
import { Celebration, type CelebrationKind } from "./Celebration";
import { ScoreBar } from "./ScoreBar";
import { Scorecard } from "./Scorecard";
import { LiveAskBox } from "./LiveAskBox";
import { PredictPanel, type LeaderboardPush, type ScoredPush } from "./PredictPanel";
import { useAuth } from "../auth/AuthProvider";
import { SoundToggle } from "../SoundToggle";
import { WicketAlertButton } from "../WicketAlertButton";

/** §10 Performance: the Chat tab's code loads only when it is first shown. */
const ChatPanel = dynamic(() => import("./ChatPanel").then((m) => m.ChatPanel), {
  loading: () => (
    <section className="card p-5" aria-label="Chat" aria-busy="true">
      <p className="text-xs font-extrabold tracking-wider text-brand-text uppercase">Chat</p>
      <div className="mt-3 h-64 animate-pulse rounded-2xl bg-surface-sunken" />
    </section>
  ),
});

/** §10 Performance: so is the Ask tab's. */
const AskPanel = dynamic(() => import("./AskPanel").then((m) => m.AskPanel), {
  loading: () => (
    <section className="card p-5" aria-label="Ask AI" aria-busy="true">
      <p className="text-xs font-extrabold tracking-wider text-brand-text uppercase">Ask AI</p>
      <div className="mt-3 h-48 animate-pulse rounded-2xl bg-surface-sunken" />
    </section>
  ),
});

type LiveView = "commentary" | "scorecard";

/** Keep the feed light on low-end phones. */
const FEED_LIMIT = 60;
/** Updates arrive in bursts (ball, then commentary): save once they settle. */
const SAVE_AFTER_MS = 500;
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
  /** During a break (decision 10): when play resumes (epoch ms). */
  resumesAt?: number | null;
  /** This cycle's innings summaries already written (§8 G2). */
  summaries?: InningsSummaryView[];
  /** The latest stored seq when the page was rendered. */
  lastSeq: number;
  /** When this data was the live score (epoch ms): the page render, or a saved snapshot. */
  savedAt: number;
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
  summaries: initialSummaries = [],
  resumesAt: initialResumesAt = null,
  lastSeq,
  savedAt: initialSavedAt,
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
  const [summaries, setSummaries] = useState<InningsSummaryView[]>(initialSummaries);
  const [resumesAt, setResumesAt] = useState<number | null>(initialResumesAt);
  const [feedState, setFeedState] = useState<FeedState>("connecting");
  const [savedAt, setSavedAt] = useState(initialSavedAt);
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
  const { session, requireSignIn, signOut } = useAuth();
  const [asks, setAsks] = useState<AskExchange[]>([]);
  const [askFocus, setAskFocus] = useState(0);
  const askIds = useRef(0);

  /** Sends one question; the answer (or what went wrong) lands in the same bubble. */
  const runAsk = useCallback(
    async function run(id: number, question: string, signedIn: Session): Promise<void> {
      try {
        const answer = await api.ask(match.id, { question }, { token: signedIn.token });
        const upTo = live.balls.length > 0 ? live.scoreboard.overs : null;
        setAsks((list) => withAnswer(list, id, answer, upTo));
      } catch (error) {
        const problem = askProblem(error);
        if (problem.kind === "sign_in_again") {
          setAsks((list) => withFailure(list, id, "Please sign in again to ask.", true));
          signOut();
          requireSignIn({
            mode: "signin",
            fresh: true,
            reason: "Please sign in again to ask your question.",
            onSignedIn: (fresh) => {
              setAsks((list) => retrying(list, id));
              void run(id, question, fresh);
            },
          });
        } else {
          setAsks((list) => withFailure(list, id, problem.message, problem.retry));
        }
      }
    },
    [match.id, live, signOut, requireSignIn],
  );

  /** Signed out: the join sheet first, then the question goes (§10 Onboarding). */
  const ask = useCallback(
    (raw: string) => {
      const question = raw.trim();
      if (!question) return;
      const id = ++askIds.current;
      const start = (signedIn: Session) => {
        setAsks((list) => withQuestion(list, id, question));
        void runAsk(id, question, signedIn);
      };
      if (session) start(session);
      else
        requireSignIn({
          reason: "Join free to ask the AI anything about this match.",
          onSignedIn: start,
        });
    },
    [session, requireSignIn, runAsk],
  );

  const retryAsk = useCallback(
    (id: number) => {
      const exchange = asks.find((e) => e.id === id);
      if (!exchange) return;
      const again = (signedIn: Session) => {
        setAsks((list) => retrying(list, id));
        void runAsk(id, exchange.question, signedIn);
      };
      if (session) again(session);
      else requireSignIn({ reason: "Join free to ask the AI.", onSignedIn: again });
    },
    [asks, session, requireSignIn, runAsk],
  );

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
        if (newCycle) setSummaries([]);
        setResumesAt(null); // a ball means play is on again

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
          playMoment(kind); // only if the fan turned sound on
        }
      },
      onMessage: (message) => {
        if (message.type === "status") {
          setStatus(message.status);
          setResumesAt(
            message.status !== "live" && message.resumesAt ? Date.parse(message.resumesAt) : null,
          );
          if (message.cycle > live.cycle && message.status === "live") {
            live.startCycle(message.cycle);
            setScoreboard(live.scoreboard);
            setFeed([]);
            setSummaries([]);
          }
        } else if (message.type === "leaderboard") {
          setLeaderboardPush({ top: message.top, at: Date.now() });
        } else if (message.type === "predictions" && message.state === "scored") {
          setScoredPush({ innings: message.innings, over: message.over, at: Date.now() });
        } else if (message.type === "innings_summary") {
          // The message has no cycle: only take it for an innings this cycle has finished, so a
          // late summary of the last match never lands on the new one.
          const card = live.scoreboard.cards.find((c) => c.innings === message.innings);
          if (card?.complete) {
            const view: InningsSummaryView = {
              innings: message.innings,
              summary: message.summary,
              highlights: message.highlights,
            };
            setSummaries((all) => [...all.filter((s) => s.innings !== view.innings), view]);
          }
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

  // §13.11 Extra 2: while connected, every update is saved for the offline scorecard.
  useEffect(() => {
    if (feedState !== "live") return;
    const timer = setTimeout(() => {
      const snapshot = makeSnapshot(
        {
          matchId: match.id,
          match: { ...match, status, cycle: live.cycle, currentInnings: scoreboard.innings },
          deliveries: [...live.balls],
          feed,
          commentary,
          summaries,
          lastSeq: Math.max(lastSeq, scoreboard.lastSeq),
          headline: snapshotHeadline(match, scoreboard),
        },
        Date.now(),
      );
      void snapshotStore()
        .save(snapshot)
        .then((saved) => {
          if (saved) setSavedAt(snapshot.savedAt);
        });
    }, SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [feedState, match, status, live, scoreboard, feed, commentary, summaries, lastSeq]);

  const items = useMemo<FeedEntry[]>(() => {
    const out = new Map(
      scoreboard.cards.flatMap((card) =>
        card.batters.filter((b) => b.out).map((b) => [b.id, b] as const),
      ),
    );
    const balls: FeedItem[] = feed.map((ball) => ({
      ball,
      commentary: commentary[ball.seq],
      dismissed: ball.wicket ? out.get(ball.wicket.playerOutId) : undefined,
    }));
    return withSummaries(balls, summaries);
  }, [feed, commentary, scoreboard, summaries]);

  const aiWritten = Object.keys(commentary).length > 0;
  /** No network (the pill says Offline): actions that need the server wait. */
  const offline = feedState === "offline";
  const chasing =
    scoreboard.innings === 2 && scoreboard.cards[1]
      ? teamName(match, scoreboard.cards[1].battingTeam)
      : null;
  const examples = exampleQuestions(scoreboard, chasing);
  const askPanel = (
    <AskPanel
      exchanges={asks}
      examples={examples}
      signedIn={session === undefined ? undefined : session !== null}
      onAsk={ask}
      onRetry={retryAsk}
      focusRequest={askFocus}
      offline={offline}
    />
  );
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

      {offline && (
        <div className="mx-auto max-w-3xl px-4 pt-4 lg:max-w-7xl">
          <p
            role="status"
            className="flex items-center gap-2 rounded-2xl border border-line bg-surface-sunken px-4 py-3 text-sm font-semibold text-ink"
          >
            <span aria-hidden="true">📴</span>
            {offlineBanner(savedAt)}
          </p>
        </div>
      )}

      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-3xl px-4 py-4 lg:grid lg:max-w-7xl lg:grid-cols-[18rem_minmax(0,1fr)_20rem] lg:items-start lg:gap-6 xl:grid-cols-[20rem_minmax(0,1fr)_22rem]"
      >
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
            offline={offline}
          />
        </aside>

        <div
          className={`${tab === "live" || tab === "ask" ? "" : "hidden lg:block"} space-y-4 lg:order-2`}
        >
          {tab === "ask" && !isDesktop ? (
            askPanel
          ) : (
            <>
              <AtTheCrease scoreboard={scoreboard} />
              <div className="card flex flex-wrap items-start justify-between gap-x-3 px-4 pt-3 pb-1">
                <WicketAlertButton
                  matchId={match.id}
                  matchName={`${match.teamA.name} v ${match.teamB.name}`}
                  offline={offline}
                />
                <div className="pb-2">
                  <SoundToggle />
                </div>
              </div>
              {/* Desktop: the whole Ask panel sits here. Phones: one line that opens the tab. */}
              {isDesktop ? (
                askPanel
              ) : (
                <LiveAskBox
                  offline={offline}
                  onAsk={(question) => {
                    setTab("ask");
                    ask(question);
                  }}
                />
              )}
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
                      className={`min-h-12 rounded-full px-4 text-sm font-bold ${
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
      {(tab !== "ask" || isDesktop) && (
        <AskAiButton
          onClick={() => (isDesktop ? setAskFocus((n) => n + 1) : setTab("ask"))}
          className={tab === "live" ? "" : "hidden lg:inline-flex"}
        />
      )}
      <BottomTabs tab={tab} onChange={setTab} />

      {resumesAt !== null && status !== "live" && (
        <BreakTimer status={status} resumesAt={resumesAt} />
      )}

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
