"use client";

import type { ReactNode } from "react";
import { useAuth } from "../auth/AuthProvider";

/**
 * The Ask AI section, until its phase fills it in: it says plainly what is coming. Watching
 * needs no account; it asks for one only when the fan wants to take part (§10 Onboarding).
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
