"use client";

import { useEffect } from "react";

export type CelebrationKind = "four" | "six" | "wicket";

/** §10: effects last under 1.5s. */
export const CELEBRATION_MS: Record<CelebrationKind, number> = {
  four: 1_100,
  six: 1_400,
  wicket: 1_300,
};

const CONFETTI = Array.from({ length: 14 }, (_, i) => {
  const angle = (i / 14) * Math.PI * 2;
  return {
    x: Math.round(Math.cos(angle) * (90 + (i % 3) * 30)),
    y: Math.round(Math.sin(angle) * (70 + (i % 4) * 22)) - 40,
    color: ["var(--boundary)", "var(--run)", "var(--team-b)", "var(--team-a)"][i % 4],
    delay: (i % 5) * 30,
  };
});

/**
 * One big moment at a time (§10 "Moments"). It never takes taps (pointer-events: none) and the
 * meaning is also announced in words by the score announcer, so it is aria-hidden.
 */
export function Celebration({ kind, onDone }: { kind: CelebrationKind; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, CELEBRATION_MS[kind]);
    return () => clearTimeout(timer);
  }, [kind, onDone]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-40 overflow-hidden">
      <div
        className={`celebrate-tint absolute inset-0 ${kind === "wicket" ? "bg-wicket" : "bg-boundary"}`}
      />
      <div className="absolute inset-x-0 top-[42%] grid place-items-center">
        {kind === "four" && (
          <span className="celebrate-burst text-[7rem] leading-none font-black text-boundary drop-shadow-[0_6px_24px_rgb(0_0_0/0.25)]">
            4
          </span>
        )}
        {kind === "six" && (
          <>
            <span className="celebrate-fly text-[8rem] leading-none font-black text-boundary drop-shadow-[0_6px_24px_rgb(0_0_0/0.25)]">
              6
            </span>
            {CONFETTI.map((piece, i) => (
              <span
                key={i}
                className="celebrate-confetti absolute size-2.5 rounded-sm"
                style={
                  {
                    background: piece.color,
                    "--x": `${piece.x}px`,
                    "--y": `${piece.y}px`,
                    animationDelay: `${piece.delay}ms`,
                  } as React.CSSProperties
                }
              />
            ))}
          </>
        )}
        {kind === "wicket" && (
          <span className="celebrate-stamp rounded-2xl border-[6px] border-wicket px-6 py-1 text-7xl font-black tracking-tight text-wicket">
            OUT!
          </span>
        )}
      </div>
    </div>
  );
}
