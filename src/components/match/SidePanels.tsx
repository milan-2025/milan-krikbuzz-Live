import type { ReactNode } from "react";

/**
 * The Predict + Leaderboard, Chat and Ask AI sections. On phones each one is a tab; on desktop
 * (≥ 1024px) Predict + Leaderboard and Chat sit beside the feed (§10). Their phases fill them in;
 * until then each says plainly what is coming.
 */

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
      {onBack && (
        <button type="button" onClick={onBack} className="btn btn-secondary mt-4">
          Back to live
        </button>
      )}
    </Panel>
  );
}
