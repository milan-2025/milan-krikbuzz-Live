import { describe, expect, it, vi } from "vitest";
import {
  listen,
  recognitionCtor,
  speak,
  speakable,
  speechLang,
  voiceErrorMessage,
  type RecognitionLike,
  type RecognitionResultEvent,
  type SynthLike,
} from "./voice";

class FakeRecognition implements RecognitionLike {
  static last: FakeRecognition;
  lang = "";
  interimResults = false;
  continuous = true;
  maxAlternatives = 5;
  onresult: RecognitionLike["onresult"] = null;
  onerror: RecognitionLike["onerror"] = null;
  onend: RecognitionLike["onend"] = null;
  started = false;
  stopped = false;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.started = true;
  }
  stop() {
    this.stopped = true;
    this.onend?.();
  }
  abort() {}
  // test helpers
  say(...parts: Array<[string, boolean]>) {
    const results = parts.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } }));
    this.onresult?.({ resultIndex: 0, results } as RecognitionResultEvent);
  }
}

function handlers() {
  return { onWords: vi.fn(), onDone: vi.fn(), onError: vi.fn() };
}

describe("recognitionCtor", () => {
  it("finds the standard or the webkit recognizer, or none (then the mic is hidden)", () => {
    const Std = class {};
    const Webkit = class {};
    expect(recognitionCtor({ SpeechRecognition: Std, webkitSpeechRecognition: Webkit })).toBe(Std);
    expect(recognitionCtor({ webkitSpeechRecognition: Webkit })).toBe(Webkit);
    expect(recognitionCtor({})).toBeNull();
    expect(recognitionCtor(undefined)).toBeNull();
  });
});

describe("listen", () => {
  it("listens once in the chosen language and shows the words as they come", () => {
    const h = handlers();
    listen(FakeRecognition, "hi-IN", h);
    const r = FakeRecognition.last;
    expect(r).toMatchObject({
      lang: "hi-IN",
      interimResults: true,
      continuous: false,
      started: true,
    });

    r.say(["who is", false]);
    r.say(["who is the top scorer", true]);
    expect(h.onWords).toHaveBeenLastCalledWith("who is the top scorer");
    r.onend?.();
    expect(h.onDone).toHaveBeenCalledWith("who is the top scorer");
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("stopping early keeps what was heard so far", () => {
    const h = handlers();
    const stop = listen(FakeRecognition, "en-IN", h);
    FakeRecognition.last.say(["how many sixes", false]);
    stop();
    expect(FakeRecognition.last.stopped).toBe(true);
    expect(h.onDone).toHaveBeenCalledWith("how many sixes");
  });

  it("says when nothing was heard, or the mic is blocked", () => {
    const silent = handlers();
    listen(FakeRecognition, "en-IN", silent);
    FakeRecognition.last.onend?.();
    expect(silent.onError).toHaveBeenCalledWith(voiceErrorMessage("no-speech"));
    expect(silent.onDone).not.toHaveBeenCalled();

    const blocked = handlers();
    listen(FakeRecognition, "en-IN", blocked);
    FakeRecognition.last.onerror?.({ error: "not-allowed" });
    FakeRecognition.last.onend?.();
    expect(blocked.onError).toHaveBeenCalledTimes(1);
    expect(blocked.onError.mock.calls[0]![0]).toMatch(/microphone is blocked/);
    expect(blocked.onDone).not.toHaveBeenCalled();
  });

  it("never throws if the browser refuses to start", () => {
    class Broken extends FakeRecognition {
      start() {
        throw new Error("already started");
      }
    }
    const h = handlers();
    expect(() => listen(Broken, "en-IN", h)).not.toThrow();
    expect(h.onError).toHaveBeenCalled();
  });
});

describe("voiceErrorMessage", () => {
  it("has plain words for each problem, and nothing when the fan stopped it", () => {
    expect(voiceErrorMessage("aborted")).toBeNull();
    expect(voiceErrorMessage("audio-capture")).toMatch(/No microphone/);
    expect(voiceErrorMessage("network")).toMatch(/internet/);
    expect(voiceErrorMessage("something-new")).toMatch(/try again/);
  });
});

describe("reading answers aloud", () => {
  it("reads Hindi answers in Hindi and the rest in Indian English", () => {
    expect(speechLang("Top scorer R. Kapoor, 45 runs")).toBe("en-IN");
    expect(speechLang("सबसे ज़्यादा रन कपूर ने बनाए")).toBe("hi-IN");
  });

  it("leaves out emoji", () => {
    expect(speakable("Your guess is saved ✅  6 to 10 🎉")).toBe("Your guess is saved 6 to 10");
  });

  it("speaks with a matching voice and replaces anything being read", () => {
    const spoken: Array<{ text: string; lang: string; voice: unknown }> = [];
    const hindi = { lang: "hi-IN", name: "Hindi" } as SpeechSynthesisVoice;
    const synth: SynthLike = {
      speak: (u) => spoken.push({ text: u.text, lang: u.lang, voice: u.voice }),
      cancel: vi.fn(),
      getVoices: () => [{ lang: "en-US", name: "US" } as SpeechSynthesisVoice, hindi],
    };
    const makeUtterance = (text: string) =>
      ({ text, lang: "", voice: null }) as unknown as SpeechSynthesisUtterance;

    expect(speak("कपूर 45 रन 🏏", { synth, makeUtterance })).toBe(true);
    expect(synth.cancel).toHaveBeenCalled();
    expect(spoken).toEqual([{ text: "कपूर 45 रन", lang: "hi-IN", voice: hindi }]);

    // No en-IN voice: any English voice will do.
    speak("Kapoor 45", { synth, makeUtterance });
    expect(spoken[1]).toMatchObject({ lang: "en-IN", voice: { lang: "en-US" } });
    expect(speak("🎉", { synth, makeUtterance })).toBe(false);
  });
});
