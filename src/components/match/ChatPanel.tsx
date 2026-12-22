"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { api } from "@/client/api";
import {
  chatLines,
  fansHere,
  initials,
  QUICK_PHRASES,
  QUICK_REACTIONS,
  sendProblem,
  slowDown,
  timeAgo,
  wicketMarks,
  type ChatState,
  type SendProblem,
} from "@/client/chat";
import type { Session } from "@/client/session";
import type { FeedState } from "@/client/ws";
import type { Scoreboard } from "@/shared/scoreboard";
import type { ChatMessage, Delivery } from "@/shared/types";
import { useAuth } from "../auth/AuthProvider";

const MAX_LENGTH = 280;
/** Show the "characters left" count only near the limit. */
const COUNT_FROM = 240;
/** Within this many pixels of the bottom counts as "reading the latest". */
const NEAR_BOTTOM_PX = 80;
const TIME_TICK_MS = 30_000;

/** Readable in light and dark: a few bright tokens with a dark letter on top. */
const AVATAR_COLOURS = [
  "bg-team-a text-boundary-ink",
  "bg-team-b text-boundary-ink",
  "bg-boundary text-boundary-ink",
  "bg-run text-run-ink",
];

/** Read in event handlers and timers only, never while rendering. */
const clock = () => Date.now();

function avatarColour(userId: string): string {
  let hash = 0;
  for (const c of userId) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return AVATAR_COLOURS[Math.abs(hash) % AVATAR_COLOURS.length]!;
}

/**
 * The Chat tab / desktop panel (§10 Screens: Chat, §11.4 stands): the fan's stand, its messages
 * with wicket dividers, quick reactions and a message box. Anyone can read; sending asks to
 * join (§10 Onboarding). Messages are always shown as plain text, never as HTML.
 */
export function ChatPanel({
  matchId,
  chat,
  deliveries,
  scoreboard,
  feedState,
  onSent,
}: {
  matchId: string;
  chat: ChatState;
  deliveries: readonly Delivery[];
  scoreboard: Scoreboard;
  feedState: FeedState;
  /** The fan's own message, shown at once (the stand's batch brings it again; ids merge). */
  onSent: (message: ChatMessage) => void;
}) {
  const { session, requireSignIn, signOut } = useAuth();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<SendProblem | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const inputRef = useRef<HTMLInputElement>(null);

  const lines = useMemo(
    () => chatLines(chat.messages, wicketMarks(deliveries, scoreboard)),
    [chat.messages, deliveries, scoreboard],
  );

  // "2 min" ages, and the slow-down countdown each second while it runs.
  const slowUntil = problem?.kind === "slow_down" ? problem.until : null;
  useEffect(() => {
    const every = slowUntil ? 1_000 : TIME_TICK_MS;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (slowUntil && t >= slowUntil) setProblem(null);
    }, every);
    return () => clearInterval(timer);
  }, [slowUntil]);

  const waiting = slowUntil !== null && now < slowUntil;

  async function send(message: string, signedIn: Session) {
    const trimmed = message.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const sent = await api.chat(matchId, { text: trimmed }, { token: signedIn.token });
      onSent(sent);
      if (message === text) setText("");
    } catch (error) {
      const next = sendProblem(error, clock());
      if (next.kind === "sign_in_again") {
        signOut();
        requireSignIn({
          mode: "signin",
          fresh: true,
          reason: "Please sign in again to send your message.",
          onSignedIn: (fresh) => void send(message, fresh),
        });
      } else {
        setNow(clock());
        setProblem(next);
      }
    } finally {
      setBusy(false);
    }
  }

  function sendAsFan(message: string) {
    requireSignIn({
      reason: "Join free to chat with fans in your stand.",
      onSignedIn: (signedIn) => void send(message, signedIn),
    });
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (session) void send(text, session);
  }

  const canType = Boolean(session);
  const offline = feedState === "offline";

  return (
    <section className="card flex flex-col p-0" aria-label="Chat">
      <header className="border-b border-line px-5 pt-5 pb-4">
        <p className="text-xs font-extrabold tracking-wider text-brand-text uppercase">Chat</p>
        {chat.stand ? (
          <>
            <h2 className="mt-1 text-xl font-extrabold">
              You&apos;re in Stand {chat.stand} <span aria-hidden="true">🏟️</span>
            </h2>
            {chat.fans !== null && (
              <p className="text-sm font-semibold text-ink-muted">{fansHere(chat.fans)}</p>
            )}
          </>
        ) : (
          <h2 className="mt-1 text-xl font-extrabold">Chat with your stand</h2>
        )}
        <p className="mt-2 text-sm text-ink-muted">
          Fans are split into stands of about 2,000 so chat stays readable. Be kind — abusive
          messages are blocked.
        </p>
      </header>

      <MessageList
        stand={chat.stand}
        lines={lines}
        now={now}
        myId={session?.user.id ?? null}
        offline={offline}
      />

      <div className="border-t border-line px-5 pt-3 pb-5">
        <div
          className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2"
          role="group"
          aria-label="Quick reactions"
        >
          {QUICK_REACTIONS.map((r) => (
            <QuickButton
              key={r.text}
              disabled={busy || waiting}
              onClick={() => (session ? void send(r.text, session) : sendAsFan(r.text))}
              label={`Send ${r.label} ${r.text}`}
            >
              <span aria-hidden="true">{r.text}</span>
              <span className="text-sm">{r.label}</span>
            </QuickButton>
          ))}
          {QUICK_PHRASES.map((phrase) => (
            <QuickButton
              key={phrase}
              disabled={busy || waiting}
              onClick={() => (session ? void send(phrase, session) : sendAsFan(phrase))}
            >
              <span className="text-sm">{phrase}</span>
            </QuickButton>
          ))}
        </div>

        {canType ? (
          <form onSubmit={onSubmit} className="flex items-end gap-2">
            <label className="min-w-0 grow">
              <span className="sr-only">Message</span>
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={MAX_LENGTH}
                placeholder="Message"
                autoComplete="off"
                enterKeyHint="send"
                className="min-h-12 w-full rounded-2xl border border-line bg-surface px-4 text-base focus-visible:border-focus"
              />
            </label>
            <button
              type="submit"
              disabled={busy || waiting || text.trim() === ""}
              className="btn btn-primary shrink-0 px-5 disabled:opacity-50"
            >
              <span aria-hidden="true">➤</span> Send
            </button>
          </form>
        ) : (
          session !== undefined && (
            <button
              type="button"
              className="btn btn-primary w-full"
              onClick={() =>
                requireSignIn({
                  reason: "Join free to chat with fans in your stand.",
                  onSignedIn: () => setTimeout(() => inputRef.current?.focus(), 0),
                })
              }
            >
              Join free to chat
            </button>
          )
        )}

        <p role="status" className="mt-2 min-h-5 text-sm font-semibold">
          {waiting && slowUntil
            ? slowDown((slowUntil - now) / 1000)
            : problem?.kind === "blocked" || problem?.kind === "error"
              ? problem.message
              : text.length >= COUNT_FROM
                ? `${MAX_LENGTH - text.length} characters left`
                : ""}
        </p>
        <p className="text-xs text-ink-muted">You can send 5 messages every 10 seconds.</p>
      </div>
    </section>
  );
}

function QuickButton({
  children,
  label,
  disabled,
  onClick,
}: {
  children: ReactNode;
  label?: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface-raised px-4 font-bold whitespace-nowrap shadow-card transition-transform active:scale-95 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function MessageList({
  stand,
  lines,
  now,
  myId,
  offline,
}: {
  stand: string | null;
  lines: ReturnType<typeof chatLines>;
  now: number;
  myId: string | null;
  offline: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const [unseen, setUnseen] = useState(false);
  const last = lines.at(-1);
  const lastKey = last ? (last.kind === "message" ? last.message.id : `w${last.wicket.seq}`) : "";
  const lastIsMine = last?.kind === "message" && last.message.userId === myId;

  // Follow new messages while the fan is at the bottom (or just sent one); otherwise offer a
  // "New messages" button instead of yanking them away from what they are reading.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !lastKey) return;
    if (nearBottom.current || lastIsMine) {
      list.scrollTop = list.scrollHeight;
      setUnseen(false);
    } else {
      setUnseen(true);
    }
  }, [lastKey, lastIsMine]);

  function onScroll() {
    const list = listRef.current;
    if (!list) return;
    nearBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_BOTTOM_PX;
    if (nearBottom.current) setUnseen(false);
  }

  function jumpToLatest() {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
    nearBottom.current = true;
    setUnseen(false);
  }

  return (
    <div className="relative">
      <div
        ref={listRef}
        onScroll={onScroll}
        role="log"
        aria-label={stand ? `Messages in Stand ${stand}` : "Messages"}
        tabIndex={0}
        className="h-[50dvh] min-h-64 overflow-y-auto px-5 py-4 lg:h-[26rem]"
      >
        {stand === null ? (
          offline ? (
            <p className="text-ink-muted">Chat comes back as soon as you&apos;re online.</p>
          ) : (
            <div className="space-y-4" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex gap-3">
                  <div className="size-10 shrink-0 animate-pulse rounded-full bg-surface-sunken" />
                  <div className="h-12 grow animate-pulse rounded-2xl bg-surface-sunken" />
                </div>
              ))}
            </div>
          )
        ) : lines.length === 0 ? (
          <p className="grid h-full place-items-center text-center text-lg font-bold text-ink-muted">
            No messages yet — say hi! 👋
          </p>
        ) : (
          <ol className="space-y-3">
            {lines.map((line) =>
              line.kind === "wicket" ? (
                <li key={`w${line.wicket.seq}`} className="flex items-center gap-3 py-1">
                  <span className="h-px grow bg-wicket/40" aria-hidden="true" />
                  <span className="rounded-full bg-wicket px-3 py-1 text-xs font-extrabold text-wicket-ink">
                    <span className="sr-only">Wicket: </span>
                    {line.wicket.label}
                  </span>
                  <span className="h-px grow bg-wicket/40" aria-hidden="true" />
                </li>
              ) : (
                <Message
                  key={line.message.id}
                  message={line.message}
                  mine={line.message.userId === myId}
                  now={now}
                />
              ),
            )}
          </ol>
        )}
      </div>
      {unseen && (
        <button
          type="button"
          onClick={jumpToLatest}
          className="btn btn-primary absolute bottom-3 left-1/2 -translate-x-1/2 shadow-card"
        >
          New messages <span aria-hidden="true">↓</span>
        </button>
      )}
    </div>
  );
}

function Message({ message, mine, now }: { message: ChatMessage; mine: boolean; now: number }) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden="true"
        className={`grid size-10 shrink-0 place-items-center rounded-full text-sm font-extrabold ${
          mine ? "bg-brand text-brand-ink" : avatarColour(message.userId)
        }`}
      >
        {mine ? "ME" : initials(message.name)}
      </span>
      <div
        className={`min-w-0 grow rounded-2xl px-3 py-2 ${
          mine ? "bg-[color-mix(in_srgb,var(--brand)_14%,transparent)]" : "bg-surface-sunken"
        }`}
      >
        <p className="text-sm">
          <span className="font-extrabold">{mine ? "You" : message.name}</span>
          <span className="text-ink-muted">
            {" · "}
            <time dateTime={message.createdAt}>{timeAgo(message.createdAt, now)}</time>
          </span>
        </p>
        {/* Plain text only (§11.2): React escapes it; long words wrap instead of overflowing. */}
        <p className="text-base break-words whitespace-pre-wrap">{message.text}</p>
      </div>
    </li>
  );
}
