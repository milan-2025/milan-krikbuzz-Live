import { useSyncExternalStore } from "react";

/**
 * Light sound effects (§10): a bat crack and a crowd cheer, **off by default**, with an easy
 * toggle. They are made with Web Audio (no audio files to download), are short (< 1.5 s) and
 * quiet, and play only for balls that just happened.
 */

export const SOUND_STORAGE_KEY = "krikbuzz:sound";
const SOUND_EVENT = "krikbuzz:sound";

export type SoundMoment = "four" | "six" | "wicket";
export type SoundEffect = "bat" | "cheer";

/** Which sounds go with a moment: a crack off the bat for boundaries, the crowd for big ones. */
export function effectsFor(moment: SoundMoment): SoundEffect[] {
  switch (moment) {
    case "four":
      return ["bat"];
    case "six":
      return ["bat", "cheer"];
    case "wicket":
      return ["cheer"];
  }
}

function readSoundOn(): boolean {
  try {
    return localStorage.getItem(SOUND_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

function subscribeSound(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SOUND_STORAGE_KEY) onChange();
  };
  window.addEventListener(SOUND_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SOUND_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Sound on? Always off on the server and until the fan turns it on. */
export function useSoundOn(): boolean {
  return useSyncExternalStore(subscribeSound, readSoundOn, () => false);
}

type AudioContextCtor = typeof AudioContext;
let context: AudioContext | null = null;

function audioContext(): AudioContext | null {
  if (context) return context;
  const Ctor =
    typeof window === "undefined"
      ? undefined
      : ((window.AudioContext ??
          (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext) as
          AudioContextCtor | undefined);
  if (!Ctor) return null;
  try {
    context = new Ctor();
  } catch {
    return null;
  }
  return context;
}

/** Turns sound on or off (saved). Turning it on is a tap, which browsers need before audio. */
export function setSoundOn(on: boolean): void {
  try {
    localStorage.setItem(SOUND_STORAGE_KEY, on ? "on" : "off");
  } catch {
    // Private mode: it lasts for this page view only.
  }
  window.dispatchEvent(new Event(SOUND_EVENT));
  if (on) {
    void audioContext()
      ?.resume()
      .catch(() => {});
    playEffect("bat"); // so the fan hears that it works
  }
}

const VOLUME = 0.18;

function noise(ctx: AudioContext, seconds: number): AudioBufferSourceNode {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    // Slightly smoothed white noise: softer than pure hiss.
    last = 0.6 * last + 0.4 * (Math.random() * 2 - 1);
    data[i] = last;
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  return source;
}

function playBat(ctx: AudioContext, at: number): void {
  // A sharp crack: a very short, bright noise burst with a quick low "thock" under it.
  const crack = noise(ctx, 0.08);
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 2_200;
  band.Q.value = 1.2;
  const crackGain = ctx.createGain();
  crackGain.gain.setValueAtTime(VOLUME * 2, at);
  crackGain.gain.exponentialRampToValueAtTime(0.001, at + 0.08);
  crack.connect(band).connect(crackGain).connect(ctx.destination);
  crack.start(at);

  const thock = ctx.createOscillator();
  thock.type = "triangle";
  thock.frequency.setValueAtTime(260, at);
  thock.frequency.exponentialRampToValueAtTime(90, at + 0.09);
  const thockGain = ctx.createGain();
  thockGain.gain.setValueAtTime(VOLUME, at);
  thockGain.gain.exponentialRampToValueAtTime(0.001, at + 0.1);
  thock.connect(thockGain).connect(ctx.destination);
  thock.start(at);
  thock.stop(at + 0.12);
}

function playCheer(ctx: AudioContext, at: number): void {
  // A crowd roar: filtered noise that swells and fades within 1.3 s.
  const roar = noise(ctx, 1.3);
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = 900;
  band.Q.value = 0.6;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(VOLUME, at + 0.25);
  gain.gain.setValueAtTime(VOLUME, at + 0.6);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 1.3);
  roar.connect(band).connect(gain).connect(ctx.destination);
  roar.start(at);
}

export function playEffect(effect: SoundEffect): void {
  const ctx = audioContext();
  if (!ctx) return;
  try {
    const at = ctx.currentTime + 0.01;
    if (effect === "bat") playBat(ctx, at);
    else playCheer(ctx, at);
  } catch {
    // A sound must never break the page.
  }
}

/** Plays a moment's sounds, if the fan turned sound on. */
export function playMoment(moment: SoundMoment): void {
  if (!readSoundOn()) return;
  const effects = effectsFor(moment);
  effects.forEach((effect, i) => {
    if (i === 0) playEffect(effect);
    else setTimeout(() => playEffect(effect), 120);
  });
}
