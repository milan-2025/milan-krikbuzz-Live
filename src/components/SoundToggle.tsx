"use client";

import { setSoundOn, useSoundOn } from "@/client/sound";

/** "Sound" on/off (§10: light effects, off by default, easy toggle). Icon + text, 48px tall. */
export function SoundToggle() {
  const on = useSoundOn();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => setSoundOn(!on)}
      className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-full border border-line px-3 text-sm font-bold text-ink hover:bg-surface-sunken"
    >
      <span aria-hidden="true">{on ? "🔊" : "🔈"}</span>
      Sound
      <span
        aria-hidden="true"
        className={`relative h-6 w-10 rounded-full transition-colors ${on ? "bg-brand" : "bg-ink-muted"}`}
      >
        <span
          className={`absolute top-1 size-4 rounded-full bg-white shadow-card transition-[left] ${on ? "left-5" : "left-1"}`}
        />
      </span>
    </button>
  );
}
