"use client";

import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/client/api";
import { saveGuess, useGuesses } from "@/client/guess-store";
import {
  ANSWERS,
  answerLabel,
  guessResult,
  lockHint,
  medal,
  questionFor,
  resultLine,
  type Question,
} from "@/client/predict";
import { OFFLINE_PREDICT } from "@/client/offline-store";
import type { Session } from "@/client/session";
import { toHumanOver } from "@/shared/overs";
import type { Scoreboard } from "@/shared/scoreboard";
import type { Bucket, Delivery, LeaderboardRow, MatchStatus, PublicMatch } from "@/shared/types";
import { useAuth } from "../auth/AuthProvider";

const ANSWER_STYLE: Record<Bucket, string> = {
  "0-5": "bg-run text-run-ink",
  "6-10": "bg-boundary text-boundary-ink",
  "11+": "bg-ink text-surface",
};
const RANK_UP_SHOWN_MS = 3_000;
/** Spread the refetch after a broadcast, so 100k fans don't all ask in the same instant. */
const REFETCH_JITTER_MS = 1_500;
const BOARD_ROWS = 10;

export interface LeaderboardPush {
  top: LeaderboardRow[];
  at: number;
}

export interface ScoredPush {
  innings: 1 | 2;
  over: number;
  at: number;
}

type Feedback = { kind: "saved" | "already" | "too_late" } | { kind: "error"; message: string };

/** The Predict tab / desktop panel (§10 Screens: Predict). */
export function PredictPanel({
  match,
  deliveries,
  scoreboard,
  status,
  cycle,
  active,
  leaderboardPush,
  scoredPush,
  offline = false,
}: {
  match: PublicMatch;
  deliveries: readonly Delivery[];
  scoreboard: Scoreboard;
  status: MatchStatus;
  cycle: number;
  /** On screen now (the Predict tab on phones, always on desktop). */
  active: boolean;
  leaderboardPush: LeaderboardPush | null;
  scoredPush: ScoredPush | null;
  /** No network: guessing needs the server, so the buttons wait (with a note). */
  offline?: boolean;
}) {
  const { session, requireSignIn, signOut } = useAuth();
  const userId = session?.user.id ?? null;
  const guesses = useGuesses(match.id, userId).filter((g) => g.cycle === cycle);
  const question = questionFor(deliveries, scoreboard, status, match.oversPerInnings);

  const [busy, setBusy] = useState<Bucket | null>(null);
  const [feedback, setFeedback] = useState<{ key: string; value: Feedback } | null>(null);

  const questionKey =
    question.kind === "open" ? `${cycle}:${question.innings}:${question.over}` : "";
  const saved =
    question.kind === "open"
      ? guesses.find((g) => g.innings === question.innings && g.over === question.over)
      : undefined;
  const shownFeedback = feedback?.key === questionKey ? feedback.value : null;

  async function submit(bucket: Bucket, signedIn: Session) {
    if (question.kind !== "open" || busy) return;
    const { innings, over } = question;
    const key = questionKey;
    setBusy(bucket);
    try {
      await api.predict(match.id, { innings, over, bucket }, { token: signedIn.token });
      saveGuess(match.id, signedIn.user.id, { cycle, innings, over, bucket });
      setFeedback({ key, value: { kind: "saved" } });
    } catch (error) {
      if (error instanceof ApiError && error.code === "already_predicted") {
        saveGuess(match.id, signedIn.user.id, { cycle, innings, over, bucket: null });
        setFeedback({ key, value: { kind: "already" } });
      } else if (error instanceof ApiError && error.code === "prediction_locked") {
        setFeedback({ key, value: { kind: "too_late" } });
      } else if (error instanceof ApiError && error.status === 401) {
        signOut();
        requireSignIn({
          mode: "signin",
          fresh: true,
          reason: "Please sign in again to save your guess.",
          onSignedIn: (fresh) => void submit(bucket, fresh),
        });
      } else {
        const message =
          error instanceof ApiError && error.status > 0 && error.status < 500
            ? error.message
            : "Couldn't save your guess. Please try again.";
        setFeedback({ key, value: { kind: "error", message } });
      }
    } finally {
      setBusy(null);
    }
  }

  function choose(bucket: Bucket) {
    if (offline) return;
    requireSignIn({
      reason: "Join free to guess the runs in each over and climb the leaderboard.",
      onSignedIn: (signedIn) => void submit(bucket, signedIn),
    });
  }

  // "+10 🎉" when the server says one of your overs was scored (§10 Moments). Pure CSS, keyed
  // by the message, so it plays once; the "You got 10 points!" line says the same in words.
  const scoredGuess = scoredPush
    ? guesses.find((g) => g.innings === scoredPush.innings && g.over === scoredPush.over)
    : undefined;
  const scoredResult = scoredGuess ? guessResult(scoredGuess, deliveries, scoreboard) : null;
  const burst =
    scoredPush && scoredResult?.kind === "scored" && scoredResult.points
      ? { key: String(scoredPush.at), points: scoredResult.points }
      : null;

  return (
    <div className="space-y-4">
      <QuestionCard
        match={match}
        scoreboard={scoreboard}
        question={question}
        saved={saved?.bucket ?? (saved ? null : undefined)}
        busy={busy}
        feedback={shownFeedback}
        offline={offline}
        onChoose={choose}
      />
      <YourOvers
        guesses={guesses}
        deliveries={deliveries}
        scoreboard={scoreboard}
        burst={burst}
        signedIn={Boolean(session)}
      />
      <LeaderboardCard
        matchId={match.id}
        session={session}
        active={active}
        push={leaderboardPush}
      />
    </div>
  );
}

function QuestionCard({
  match,
  scoreboard,
  question,
  saved,
  busy,
  feedback,
  offline,
  onChoose,
}: {
  match: PublicMatch;
  scoreboard: Scoreboard;
  question: Question;
  /** The saved bucket; null = saved on another device; undefined = no guess yet. */
  saved: Bucket | null | undefined;
  busy: Bucket | null;
  feedback: Feedback | null;
  offline: boolean;
  onChoose: (bucket: Bucket) => void;
}) {
  if (question.kind === "none") {
    return (
      <section className="card p-5" aria-label="Predict">
        <p className="text-xs font-extrabold tracking-wider text-brand-text uppercase">Predict</p>
        <h2 className="mt-1 text-xl font-extrabold">
          {question.reason === "match_over" ? "Match over!" : "Last over!"}
        </h2>
        <p className="mt-2 text-ink-muted">
          {question.reason === "match_over"
            ? "A new match starts in a moment. Get ready for the first over."
            : scoreboard.innings === 1
              ? "The next question opens when the second innings starts."
              : "This is the last over of the match. A new match starts right after."}
        </p>
      </section>
    );
  }

  const battingShort =
    question.innings === scoreboard.innings ? scoreboard.battingTeam : scoreboard.bowlingTeam;
  const batting =
    [match.teamA, match.teamB].find((t) => t.shortName === battingShort)?.name ?? battingShort;
  const hasGuess = saved !== undefined;

  return (
    <section className="card p-5" aria-label="Predict">
      <p className="text-xs font-extrabold tracking-wider text-brand-text uppercase">
        Predict · Over {toHumanOver(question.over)} · {batting} batting
      </p>
      <h2 className="mt-1 text-xl font-extrabold">
        {question.over === 0 && question.innings === 1
          ? "How many runs in the first over?"
          : "How many runs in the next over?"}
      </h2>
      <p className="mt-1 text-sm text-ink-muted">{lockHint(question)}</p>

      <div className="mt-4 grid grid-cols-3 gap-2" role="group" aria-label="Your guess">
        {ANSWERS.map(({ bucket, label }) => {
          const chosen = saved === bucket;
          return (
            <button
              key={bucket}
              type="button"
              disabled={hasGuess || busy !== null || offline}
              aria-pressed={chosen}
              onClick={() => onChoose(bucket)}
              className={`relative grid min-h-16 place-items-center rounded-2xl px-2 text-center text-base leading-tight font-extrabold shadow-card transition-[transform,opacity] active:scale-95 ${ANSWER_STYLE[bucket]} ${
                chosen ? "animate-pop ring-4 ring-ink/25" : hasGuess || offline ? "opacity-40" : ""
              } ${busy === bucket ? "animate-pulse" : ""}`}
            >
              {label}
              {chosen && (
                <span className="absolute -top-2 -right-2 grid size-7 place-items-center rounded-full bg-surface text-sm shadow-card">
                  <span aria-hidden="true">✅</span>
                  <span className="sr-only"> (your guess)</span>
                </span>
              )}
            </button>
          );
        })}
      </div>

      <p role="status" className="mt-3 min-h-6 text-sm font-semibold">
        {offline && !hasGuess
          ? OFFLINE_PREDICT
          : feedback?.kind === "too_late"
            ? "Too late — this over has started. Try the next one!"
            : feedback?.kind === "error"
              ? feedback.message
              : hasGuess
                ? saved
                  ? `Your guess is saved ✅ ${answerLabel(saved)} runs`
                  : "Your guess for this over is already saved ✅"
                : ""}
      </p>
      <p className="text-xs text-ink-muted">
        10 points if you&apos;re right, 3 if you&apos;re one range away.
      </p>
    </section>
  );
}

function YourOvers({
  guesses,
  deliveries,
  scoreboard,
  burst,
  signedIn,
}: {
  guesses: ReturnType<typeof useGuesses>;
  deliveries: readonly Delivery[];
  scoreboard: Scoreboard;
  burst: { key: string; points: number } | null;
  signedIn: boolean;
}) {
  if (!signedIn || guesses.length === 0) return null;
  const rows = guesses.slice(0, 5).map((guess) => ({
    guess,
    result: guessResult(guess, deliveries, scoreboard),
  }));
  const latestDone = rows.find((r) => r.result.kind !== "waiting");

  return (
    <section className="card relative p-5" aria-label="Your overs">
      {burst && (
        <span
          key={burst.key}
          aria-hidden="true"
          className="pointer-events-none absolute top-3 right-4 animate-points-up text-2xl font-black text-boundary-text"
        >
          +{burst.points} 🎉
        </span>
      )}
      <h2 className="text-lg font-extrabold">Your overs</h2>
      {latestDone && (
        <p className="mt-1 text-base font-bold">
          {resultLine(latestDone.result, latestDone.guess.over)}
        </p>
      )}
      <ol className="mt-3 divide-y divide-line">
        {rows.map(({ guess, result }) => (
          <li
            key={`${guess.innings}:${guess.over}`}
            className="flex items-center justify-between gap-3 py-2 text-sm"
          >
            <span>
              <span className="font-semibold">
                {guess.innings === 2 ? "2nd inns · " : ""}Over {toHumanOver(guess.over)}
              </span>
              <span className="text-ink-muted">
                {" "}
                · {guess.bucket ? `${answerLabel(guess.bucket)} runs` : "guess saved"}
              </span>
            </span>
            <span className="shrink-0 text-right font-bold tabular-nums">
              {result.kind === "waiting"
                ? "Waiting…"
                : result.kind === "void"
                  ? "Not bowled"
                  : result.points === null
                    ? `${result.runs} runs`
                    : `${result.runs} runs · +${result.points}`}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function LeaderboardCard({
  matchId,
  session,
  active,
  push,
}: {
  matchId: string;
  session: Session | null | undefined;
  active: boolean;
  push: LeaderboardPush | null;
}) {
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [rankUp, setRankUp] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const lastRank = useRef<number | null>(null);
  const token = session?.token ?? null;
  const userId = session?.user.id ?? null;

  // §11.4: the push carries the top 10; each fan asks for their own rank over REST, only while
  // the Predict panel is on screen.
  useEffect(() => {
    if (!active || session === undefined) return;
    const controller = new AbortController();
    const delay = push ? Math.random() * REFETCH_JITTER_MS : 0;
    let hideRankUp: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      api
        .leaderboard(matchId, { token, signal: controller.signal })
        .then((fresh) => {
          setRows(fresh);
          setFailed(false);
          const own = userId ? fresh.find((r) => r.userId === userId) : undefined;
          if (own && lastRank.current !== null && own.rank < lastRank.current) {
            setRankUp(lastRank.current - own.rank);
            hideRankUp = setTimeout(() => setRankUp(null), RANK_UP_SHOWN_MS);
          }
          if (own) lastRank.current = own.rank;
        })
        .catch(() => {
          // Keeps the rows it has; with none yet, offers "Try again".
          if (!controller.signal.aborted) setFailed(true);
        });
    }, delay);
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(hideRankUp);
    };
  }, [active, matchId, token, userId, session, push, attempt]);

  const list = rows ?? push?.top ?? null;
  const top = list?.slice(0, BOARD_ROWS) ?? [];
  const own = userId ? list?.find((r) => r.userId === userId) : undefined;
  const pinned = own && own.rank > BOARD_ROWS ? own : undefined;

  return (
    <section className="card p-5" aria-label="Leaderboard">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-extrabold">Leaderboard</h2>
        {rankUp && (
          <span className="animate-rank-up text-sm font-extrabold text-brand-text" role="status">
            ▲ Up {rankUp} {rankUp === 1 ? "place" : "places"}!
          </span>
        )}
      </div>
      {list === null ? (
        failed ? (
          <div className="mt-2">
            <p className="text-ink-muted">Couldn&apos;t load the leaderboard.</p>
            <button
              type="button"
              className="btn btn-secondary mt-2"
              onClick={() => setAttempt((n) => n + 1)}
            >
              Try again
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-2" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-10 animate-pulse rounded-xl bg-surface-sunken" />
            ))}
          </div>
        )
      ) : top.length === 0 ? (
        <p className="mt-2 text-ink-muted">No scores yet. Make a guess to get on the board!</p>
      ) : (
        <ol className="mt-3 space-y-1">
          {top.map((row) => (
            <Row key={row.userId} row={row} mine={row.userId === userId} />
          ))}
          {pinned && (
            <>
              <li aria-hidden="true" className="py-1 text-center text-ink-muted">
                ⋯
              </li>
              <Row row={pinned} mine />
            </>
          )}
        </ol>
      )}
      {!session && session !== undefined && list && list.length > 0 && (
        <p className="mt-3 text-sm text-ink-muted">Join free and guess an over to see your rank.</p>
      )}
    </section>
  );
}

function Row({ row, mine }: { row: LeaderboardRow; mine: boolean }) {
  const badge = medal(row.rank);
  return (
    <li
      className={`flex items-center gap-3 rounded-xl px-3 py-2 ${
        mine ? "bg-[color-mix(in_srgb,var(--brand)_14%,transparent)] font-bold" : ""
      }`}
    >
      <span className="w-8 shrink-0 text-center tabular-nums">
        {badge ? (
          <>
            <span aria-hidden="true" className="text-lg">
              {badge}
            </span>
            <span className="sr-only">{row.rank}</span>
          </>
        ) : (
          <span className="text-ink-muted">{row.rank}</span>
        )}
      </span>
      <span className="min-w-0 grow truncate">
        {row.name}
        {mine && <span className="text-brand-text"> (you)</span>}
      </span>
      <span className="shrink-0 font-extrabold tabular-nums">{row.points}</span>
    </li>
  );
}
