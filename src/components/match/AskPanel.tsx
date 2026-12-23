"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { ASK_MAX_LENGTH, isAsking, type AskExchange } from "@/client/ask";
import { OFFLINE_ASK } from "@/client/offline-store";
import {
  browserSynth,
  listen,
  recognitionCtor,
  saveLang,
  savedLang,
  speak,
  VOICE_LANGS,
  type VoiceLang,
} from "@/client/voice";

const noSubscribe = () => () => {};
/** §13.11 Extra 3: feature-detect speech recognition; the server never shows the mic. */
const useVoiceSupported = () =>
  useSyncExternalStore(
    noSubscribe,
    () => recognitionCtor() !== null,
    () => false,
  );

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

  // Voice (§13.11 Extra 3).
  const voiceSupported = useVoiceSupported();
  const [lang, setLang] = useState<VoiceLang>("en-IN");
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState("");
  const [fromVoice, setFromVoice] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const stopListening = useRef<(() => void) | null>(null);
  /** The spoken question whose answer should be read aloud when it comes. */
  const readAnswerOf = useRef<string | null>(null);

  useEffect(() => {
    let current = true;
    void Promise.resolve().then(() => {
      if (current) setLang(savedLang());
    });
    return () => {
      current = false;
      stopListening.current?.();
      browserSynth()?.cancel();
    };
  }, []);

  // A spoken question's answer (or what went wrong) is read aloud once it arrives.
  useEffect(() => {
    const question = readAnswerOf.current;
    if (question === null) return;
    const exchange = exchanges.findLast((e) => e.question === question);
    if (!exchange || exchange.status === "pending") return;
    readAnswerOf.current = null;
    const synth = browserSynth();
    if (!synth) return;
    speak(exchange.status === "answered" ? exchange.answer : exchange.message, {
      synth,
      makeUtterance: (words) => new SpeechSynthesisUtterance(words),
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
    });
  }, [exchanges]);

  function startListening() {
    const Ctor = recognitionCtor();
    if (!Ctor || blocked) return;
    browserSynth()?.cancel();
    setListening(true);
    setVoiceNote(lang === "hi-IN" ? "सुन रहा हूँ… अब बोलिए" : "Listening… ask your question");
    stopListening.current = listen(Ctor, lang, {
      onWords: (words) => setText(words.slice(0, ASK_MAX_LENGTH)),
      onDone: (words) => {
        stopListening.current = null;
        setListening(false);
        setText(words.slice(0, ASK_MAX_LENGTH));
        setFromVoice(true);
        setVoiceNote(
          lang === "hi-IN"
            ? "सुन लिया ✅ शब्द देख लें, फिर Ask दबाएँ।"
            : "Heard you ✅ Check the words, then tap Ask.",
        );
        inputRef.current?.focus({ preventScroll: true });
      },
      onError: (message) => {
        stopListening.current = null;
        setListening(false);
        setVoiceNote(message ?? "");
      },
    });
  }

  function chooseLang(next: VoiceLang) {
    setLang(next);
    saveLang(next);
  }

  useEffect(() => {
    if (focusRequest === 0) return;
    panelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    inputRef.current?.focus({ preventScroll: true });
  }, [focusRequest]);

  function ask(question: string, spoken = false) {
    if (blocked || !question.trim()) return;
    readAnswerOf.current = spoken ? question : null;
    onAsk(question);
    if (question === text) setText("");
    setFromVoice(false);
    setVoiceNote("");
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    ask(text, fromVoice);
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
          {voiceSupported && (
            <button
              type="button"
              onClick={() => (listening ? stopListening.current?.() : startListening())}
              disabled={!listening && blocked}
              aria-pressed={listening}
              aria-label={listening ? "Stop listening" : "Ask by voice"}
              className={`grid size-12 shrink-0 place-items-center rounded-full text-xl shadow-card transition-transform active:scale-95 disabled:opacity-50 ${
                listening ? "animate-pulse bg-wicket text-white" : "bg-brand text-brand-ink"
              }`}
            >
              <span aria-hidden="true">{listening ? "■" : "🎙️"}</span>
            </button>
          )}
          <label className="min-w-0 grow">
            <span className="sr-only">Your question</span>
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (!e.target.value) setFromVoice(false);
              }}
              maxLength={ASK_MAX_LENGTH}
              disabled={offline}
              placeholder={listening ? "Listening…" : "Your question"}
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
        {voiceSupported && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Voice language"
              className="inline-flex rounded-full border border-line bg-surface p-0.5"
            >
              {VOICE_LANGS.map((option) => (
                <button
                  key={option.lang}
                  type="button"
                  lang={option.lang}
                  aria-pressed={lang === option.lang}
                  disabled={listening}
                  onClick={() => chooseLang(option.lang)}
                  className={`min-h-12 rounded-full px-4 text-sm font-bold ${
                    lang === option.lang ? "bg-brand text-brand-ink" : "text-ink-muted"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {speaking && (
              <button
                type="button"
                onClick={() => {
                  browserSynth()?.cancel();
                  setSpeaking(false);
                }}
                className="btn btn-secondary min-h-12 px-4 text-sm"
              >
                <span aria-hidden="true">🔇</span> Stop reading
              </button>
            )}
            {listening && (
              <span aria-hidden="true" className="flex h-6 items-center gap-1">
                {[0, 1, 2, 3, 4].map((bar) => (
                  <span
                    key={bar}
                    className="mic-wave h-full w-1 rounded-full bg-wicket"
                    style={{ animationDelay: `${bar * 110}ms` }}
                  />
                ))}
              </span>
            )}
            <p role="status" className="min-h-5 text-sm font-semibold">
              {voiceNote}
            </p>
          </div>
        )}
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
            className="btn btn-secondary mt-2 min-h-12 text-sm disabled:opacity-50"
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
