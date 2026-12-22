"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ASK_MAX_LENGTH, isAsking, type AskExchange } from "@/client/ask";
import { OFFLINE_ASK } from "@/client/offline-store";

/**
 * The Ask AI tab / desktop panel (§10 Screens: Ask AI): example chips, a question box and the
 * answers as chat bubbles, like chatting with a friendly commentator. Answers come only from the
 * match's stored ball data (§8 M6 b). Anyone can look; asking needs a free account.
 */
export function AskPanel({
  exchanges,
  examples,
  signedIn,
  onAsk,
  onRetry,
  focusRequest = 0,
  offline = false,
}: {
  exchanges: readonly AskExchange[];
  examples: readonly string[];
  signedIn: boolean | undefined;
  /** Sends the question; asks the fan to join first when signed out. */
  onAsk: (question: string) => void;
  onRetry: (id: number) => void;
  /** Bumped to move focus to the question box (the floating "Ask AI" button on desktop). */
  focusRequest?: number;
  /** No network: asking needs the server, so the box, chips and "Try again" wait. */
  offline?: boolean;
}) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const asking = isAsking(exchanges);
  const blocked = asking || offline;

  useEffect(() => {
    if (focusRequest === 0) return;
    panelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    inputRef.current?.focus({ preventScroll: true });
  }, [focusRequest]);

  function ask(question: string) {
    if (blocked || !question.trim()) return;
    onAsk(question);
    if (question === text) setText("");
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    ask(text);
  }

  return (
    <section ref={panelRef} className="card flex flex-col p-0" aria-label="Ask AI">
      <header className="flex items-start gap-3 border-b border-line px-5 pt-5 pb-4">
        <AiAvatar />
        <div>
          <p className="text-xs font-extrabold tracking-wider text-brand-text uppercase">Ask AI</p>
          <h2 className="mt-0.5 text-xl font-extrabold">Ask the match</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Answers use only this match&apos;s ball-by-ball data.
          </p>
        </div>
      </header>

      <Thread exchanges={exchanges} onRetry={onRetry} offline={offline} />

      <div className="border-t border-line px-5 pt-3 pb-5">
        <p className="mb-2 text-sm font-bold text-ink-muted" id="ask-examples">
          Try asking
        </p>
        <div
          className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-3"
          role="group"
          aria-labelledby="ask-examples"
        >
          {examples.map((question) => (
            <button
              key={question}
              type="button"
              disabled={blocked}
              onClick={() => ask(question)}
              className="inline-flex min-h-12 shrink-0 items-center rounded-full border border-line bg-surface-raised px-4 text-sm font-bold whitespace-nowrap shadow-card transition-transform active:scale-95 disabled:opacity-50"
            >
              {question}
            </button>
          ))}
        </div>

        <form onSubmit={onSubmit} className="flex items-end gap-2">
          <label className="min-w-0 grow">
            <span className="sr-only">Your question</span>
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={ASK_MAX_LENGTH}
              disabled={offline}
              placeholder="Your question"
              autoComplete="off"
              enterKeyHint="send"
              className="min-h-12 w-full rounded-2xl border border-line bg-surface px-4 text-base focus-visible:border-focus disabled:cursor-not-allowed disabled:opacity-60"
            />
          </label>
          <button
            type="submit"
            disabled={blocked || text.trim() === ""}
            className="btn btn-primary shrink-0 px-5 disabled:opacity-50"
          >
            {signedIn === false ? "Join & ask" : "Ask"}
          </button>
        </form>
        <p className="mt-2 text-xs text-ink-muted">
          {offline
            ? OFFLINE_ASK
            : signedIn === false
              ? "Asking needs a free account. Watching never does."
              : "In English, Hindi or Hinglish. Up to 10 questions a minute."}
        </p>
      </div>
    </section>
  );
}

function Thread({
  exchanges,
  onRetry,
  offline,
}: {
  exchanges: readonly AskExchange[];
  onRetry: (id: number) => void;
  offline: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const last = exchanges.at(-1);
  const lastKey = last ? `${last.id}:${last.status}` : "";

  // Newest at the bottom, like a chat: keep the latest question and answer in view.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && lastKey) list.scrollTop = list.scrollHeight;
  }, [lastKey]);

  if (exchanges.length === 0) {
    return (
      <div className="px-5 py-6 text-center">
        <p className="text-3xl" aria-hidden="true">
          🏏
        </p>
        <p className="mt-2 font-bold">Ask me anything about this match</p>
        <p className="mt-1 text-sm text-ink-muted">
          Scores, top scorers, bowling figures, the chase… Tap a question below or type your own.
        </p>
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      role="log"
      aria-live="polite"
      aria-label="Questions and answers"
      className="max-h-[28rem] min-h-48 space-y-4 overflow-y-auto px-5 py-4"
    >
      {exchanges.map((exchange) => (
        <div key={exchange.id} className="space-y-2">
          <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand px-4 py-2.5 font-semibold text-brand-ink">
            <span className="sr-only">You asked: </span>
            {exchange.question}
          </p>
          <div className="flex items-end gap-2">
            <AiAvatar small />
            <Answer exchange={exchange} onRetry={onRetry} offline={offline} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Answer({
  exchange,
  onRetry,
  offline,
}: {
  exchange: AskExchange;
  onRetry: (id: number) => void;
  offline: boolean;
}) {
  const bubble =
    "max-w-[85%] rounded-2xl rounded-bl-md border border-line bg-surface-raised px-4 py-3 shadow-card";

  if (exchange.status === "pending") {
    return (
      <div className={bubble}>
        <span className="sr-only">The AI is looking it up…</span>
        <span aria-hidden="true" className="flex h-5 items-center gap-1.5">
          {[0, 1, 2].map((dot) => (
            <span
              key={dot}
              className="ask-typing-dot size-2 rounded-full bg-ink-muted"
              style={{ animationDelay: `${dot * 160}ms` }}
            />
          ))}
        </span>
      </div>
    );
  }

  if (exchange.status === "failed") {
    return (
      <div className={bubble} role="alert">
        <p>{exchange.message}</p>
        {exchange.retry && (
          <button
            type="button"
            onClick={() => onRetry(exchange.id)}
            disabled={offline}
            className="btn btn-secondary mt-2 min-h-11 text-sm disabled:opacity-50"
          >
            Try again
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`${bubble} animate-ball-in`}>
      <p className="text-xs font-extrabold tracking-wider text-brand-text uppercase">Answer</p>
      <p className="mt-1">{exchange.answer}</p>
      {exchange.note && <p className="mt-2 text-xs text-ink-muted">{exchange.note}</p>}
    </div>
  );
}

function AiAvatar({ small = false }: { small?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full text-brand-ink shadow-card ${
        small ? "size-8 text-sm" : "size-11 text-xl"
      }`}
      style={{ background: "linear-gradient(135deg, #2ee68a, #ffc83d)" }}
    >
      🤖
    </span>
  );
}
