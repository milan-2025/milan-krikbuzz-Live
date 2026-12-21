"use client";

import type { ReactNode } from "react";
import { useAuth } from "../auth/AuthProvider";

/**
 * The Predict + Leaderboard, Chat and Ask AI sections. On phones each one is a tab; on desktop
 * (≥ 1024px) Predict + Leaderboard and Chat sit beside the feed (§10). Their phases fill them in;
 * until then each says plainly what is coming. Watching needs no account; these ask for one
 * only when the fan wants to take part (§10 Onboarding).
 */

/** Signed out: a "Join free" button that opens the sheet. Signed in: who they are. */
function JoinToTakePart({ action, reason }: { action: string; reason: string }) {
  const { session, requireSignIn } = useAuth();
  if (session === undefined) return null;
  if (session) {
    return (
      <p className="mt-3 text-sm font-semibold">
        You&apos;re in, {session.user.name}! It opens here very soon.
      </p>
    );
  }
  return (
    <button
      type="button"
      onClick={() => requireSignIn({ reason })}
      className="btn btn-primary mt-4 w-full"
    >
      {action}
    </button>
  );
}

function Panel({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  return (
    <section className="card p-5" aria-label={label}>
      <p className="text-xs font-extrabold tracking-wider text-brand-text uppercase">{label}</p>
      <h2 className="mt-1 text-xl font-extrabold">{title}</h2>
      {children}
    </section>
  );
}

const Soon = ({ children }: { children: ReactNode }) => (
  <p className="mt-2 text-ink-muted">{children}</p>
);

export function PredictPanel() {
  return (
    <div className="space-y-4">
      <Panel label="Predict" title="How many runs in the next over?">
        <Soon>Guess the runs in each over, win points and climb the leaderboard.</Soon>
        <ul className="mt-4 grid grid-cols-3 gap-2" aria-label="Answers you will pick from">
          {["0 to 5", "6 to 10", "11 or more"].map((answer) => (
            <li
              key={answer}
              className="grid min-h-12 place-items-center rounded-xl border border-line bg-surface-sunken px-2 text-center text-sm font-bold text-ink-muted"
            >
              {answer}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm font-semibold">Opening very soon!</p>
        <JoinToTakePart
          action="Join free to predict"
          reason="Join free to guess the runs in each over and climb the leaderboard."
        />
      </Panel>
      <Panel label="Leaderboard" title="Top predictors">
        <Soon>The best guessers of this match show up here, with your own rank pinned.</Soon>
      </Panel>
    </div>
  );
}

export function ChatPanel() {
  return (
    <Panel label="Chat" title="Chat with your stand">
      <Soon>Cheer, react and talk cricket with fans in your stand. Opening very soon!</Soon>
      <JoinToTakePart
        action="Join free to chat"
        reason="Join free to chat with fans in your stand."
      />
    </Panel>
  );
}

export function AskPanel({ onBack }: { onBack?: () => void }) {
  return (
    <Panel label="Ask AI" title="Ask anything about this match">
      <Soon>
        Who&apos;s the top scorer? How many sixes so far? Ask by typing or by voice. Opening very
        soon!
      </Soon>
      <JoinToTakePart
        action="Join free to ask"
        reason="Join free to ask the AI anything about this match."
      />
      {onBack && (
        <button type="button" onClick={onBack} className="btn btn-secondary mt-4">
          Back to live
        </button>
      )}
    </Panel>
  );
}
