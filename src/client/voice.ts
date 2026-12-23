/**
 * Voice "Ask the match" (§13.11 Extra 3): the browser's Web Speech API turns speech into text
 * (`SpeechRecognition`, en-IN or hi-IN) and reads answers aloud (`speechSynthesis`). Nothing is
 * recorded by the app: the browser does the listening. The mic is asked for only on a tap.
 */

export type VoiceLang = "en-IN" | "hi-IN";
export const VOICE_LANGS: ReadonlyArray<{ lang: VoiceLang; label: string }> = [
  { lang: "en-IN", label: "English" },
  { lang: "hi-IN", label: "हिंदी" },
];
export const VOICE_LANG_KEY = "krikbuzz:voice:lang";

/** The parts of the browser's SpeechRecognition this app uses (tests pass a fake). */
export interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}

export type RecognitionCtor = new () => RecognitionLike;

/** The browser's recognizer, or null where there is none (Firefox, older Safari): hide the mic. */
export function recognitionCtor(win: unknown = typeof window === "undefined" ? undefined : window) {
  const w = win as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w?.SpeechRecognition ?? w?.webkitSpeechRecognition ?? null;
}

/** Plain words for what went wrong (the API's error codes). */
export function voiceErrorMessage(code: string): string | null {
  switch (code) {
    case "aborted":
      return null; // the fan stopped it
    case "not-allowed":
    case "service-not-allowed":
      return "The microphone is blocked. Allow it for this site in your browser settings.";
    case "no-speech":
      return "I didn't hear anything. Tap the mic and try again.";
    case "audio-capture":
      return "No microphone was found on this device.";
    case "network":
      return "Voice needs the internet. Please type your question instead.";
    case "language-not-supported":
      return "This language isn't available here. Try the other one, or type your question.";
    default:
      return "Couldn't hear that. Please try again.";
  }
}

export interface ListenHandlers {
  /** The words so far, while the fan is still speaking. */
  onWords: (text: string) => void;
  /** What was heard, once they stop. Empty when nothing was understood. */
  onDone: (text: string) => void;
  /** A message for the fan, or null when there is nothing to say (they stopped it). */
  onError: (message: string | null) => void;
}

/**
 * Listens once (one question). Returns a function that stops listening. The browser asks for
 * the mic the first time `start()` runs, i.e. right after the fan's tap.
 */
export function listen(
  Ctor: RecognitionCtor,
  lang: VoiceLang,
  handlers: ListenHandlers,
): () => void {
  const recognition = new Ctor();
  recognition.lang = lang;
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.maxAlternatives = 1;
  let heard = "";
  let failed = false;
  let finished = false;

  recognition.onresult = (event) => {
    let text = "";
    for (let i = 0; i < event.results.length; i++) text += event.results[i]![0].transcript;
    heard = text.trim();
    handlers.onWords(heard);
  };
  recognition.onerror = (event) => {
    failed = true;
    handlers.onError(voiceErrorMessage(event.error));
  };
  recognition.onend = () => {
    if (finished) return;
    finished = true;
    if (!failed) {
      if (heard) handlers.onDone(heard);
      else handlers.onError(voiceErrorMessage("no-speech"));
    }
  };
  try {
    recognition.start();
  } catch {
    finished = true;
    handlers.onError(voiceErrorMessage("unknown"));
  }
  return () => {
    try {
      recognition.stop(); // ends with what was heard so far
    } catch {
      // Already stopped.
    }
  };
}

/** Answers in Devanagari are read in Hindi, everything else in Indian English. */
export function speechLang(text: string): VoiceLang {
  return /[\u0900-\u097F]/u.test(text) ? "hi-IN" : "en-IN";
}

/** Emoji and symbols sound odd read aloud ("check mark button"): leave them out. */
export function speakable(text: string): string {
  return text
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The parts of speechSynthesis used here. */
export interface SynthLike {
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
  getVoices(): SpeechSynthesisVoice[];
}

export interface SpeakOptions {
  synth: SynthLike;
  makeUtterance: (text: string) => SpeechSynthesisUtterance;
  onStart?: () => void;
  onEnd?: () => void;
}

/** Reads `text` aloud, replacing anything still being read. Returns false if there is nothing. */
export function speak(
  text: string,
  { synth, makeUtterance, onStart, onEnd }: SpeakOptions,
): boolean {
  const words = speakable(text);
  if (!words) return false;
  const lang = speechLang(words);
  const utterance = makeUtterance(words);
  utterance.lang = lang;
  const voices = synth.getVoices();
  const voice =
    voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang.startsWith(lang.slice(0, 2)));
  if (voice) utterance.voice = voice;
  utterance.onstart = () => onStart?.();
  utterance.onend = () => onEnd?.();
  utterance.onerror = () => onEnd?.();
  synth.cancel();
  synth.speak(utterance);
  return true;
}

/** The browser's speech output, or null where there is none. */
export function browserSynth(): SynthLike | null {
  return typeof window !== "undefined" && "speechSynthesis" in window
    ? window.speechSynthesis
    : null;
}

export function savedLang(): VoiceLang {
  try {
    return localStorage.getItem(VOICE_LANG_KEY) === "hi-IN" ? "hi-IN" : "en-IN";
  } catch {
    return "en-IN";
  }
}

export function saveLang(lang: VoiceLang): void {
  try {
    localStorage.setItem(VOICE_LANG_KEY, lang);
  } catch {
    // Private mode: it just isn't remembered.
  }
}
