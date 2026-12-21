import type { ReactNode } from "react";

export type MatchTab = "live" | "predict" | "chat" | "ask";

const TABS: Array<{ id: MatchTab; label: string; icon: ReactNode }> = [
  {
    id: "live",
    label: "Live",
    icon: <path d="M3 12h3l3-7 4 14 3-7h5" strokeLinecap="round" strokeLinejoin="round" />,
  },
  {
    id: "predict",
    label: "Predict",
    icon: (
      <>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="5" />
        <circle cx="12" cy="12" r="1" />
      </>
    ),
  },
  {
    id: "chat",
    label: "Chat",
    icon: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12Z" strokeLinejoin="round" />,
  },
  {
    id: "ask",
    label: "Ask AI",
    icon: (
      <path
        d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Zm6 11l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9L18 14Z"
        strokeLinejoin="round"
      />
    ),
  },
];

export const TAB_LABEL: Record<MatchTab, string> = {
  live: "Live",
  predict: "Predict",
  chat: "Chat",
  ask: "Ask AI",
};

/** The bottom tab bar (§10): 4 tabs, icon + text label, tap targets ≥ 48px. */
export function BottomTabs({
  tab,
  onChange,
}: {
  tab: MatchTab;
  onChange: (tab: MatchTab) => void;
}) {
  return (
    <nav
      aria-label="Match sections"
      className="glass fixed inset-x-0 bottom-0 z-30 border-t border-line pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="mx-auto grid max-w-3xl grid-cols-4">
        {TABS.map((item) => {
          const active = item.id === tab;
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onChange(item.id)}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-16 w-full flex-col items-center justify-center gap-1 text-xs font-bold ${
                  active ? "text-brand-text" : "text-ink-muted"
                }`}
              >
                <span
                  className={`grid h-7 w-12 place-items-center rounded-full transition-colors ${active ? "bg-[color-mix(in_srgb,var(--brand)_16%,transparent)]" : ""}`}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="size-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    {item.icon}
                  </svg>
                </span>
                {item.label}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Floats bottom-right on the Live tab (§10 AI-first). */
export function AskAiButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="btn btn-primary fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 rounded-full shadow-pop"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        {TABS[3]!.icon}
      </svg>
      Ask AI
    </button>
  );
}
