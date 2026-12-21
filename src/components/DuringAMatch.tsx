import type { ReactNode } from "react";

const FEATURES: Array<{ title: string; text: string; icon: ReactNode; tint: string }> = [
  {
    title: "Predict",
    text: "the runs in each over and climb the leaderboard",
    tint: "bg-boundary text-boundary-ink",
    icon: (
      <path
        d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-4a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0-4a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
        strokeLinejoin="round"
      />
    ),
  },
  {
    title: "Chat",
    text: "with fans in your stand",
    tint: "bg-run text-run-ink",
    icon: (
      <path
        d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12Z"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    ),
  },
  {
    title: "Ask AI",
    text: "any question about the match, by typing or voice",
    tint: "bg-brand text-brand-ink",
    icon: (
      <path
        d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Zm6 11l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9L18 14Z"
        strokeLinejoin="round"
      />
    ),
  },
];

/** Home: what a fan can do once a match is on (design "During a match you can"). */
export function DuringAMatch() {
  return (
    <section className="card p-5" aria-labelledby="during-a-match">
      <h2 id="during-a-match" className="text-lg font-bold">
        During a match you can
      </h2>
      <ul className="mt-4 space-y-4">
        {FEATURES.map((feature) => (
          <li key={feature.title} className="flex items-start gap-3">
            <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${feature.tint}`}>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="size-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                {feature.icon}
              </svg>
            </span>
            <p className="pt-1.5">
              <strong className="font-bold">{feature.title}</strong>{" "}
              <span className="text-ink-muted">{feature.text}</span>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
