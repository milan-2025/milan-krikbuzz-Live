import { ballTitle, dismissalLine, overLabel, templateLine } from "@/client/commentary";
import type { BatterLine } from "@/shared/scoreboard";
import type { BallMessage } from "@/shared/types";

export interface FeedItem {
  ball: BallMessage;
  /** AI commentary for this ball, once it arrives (phase 21). */
  commentary?: string;
  /** For a wicket: the dismissed batter's scorecard line. */
  dismissed?: BatterLine;
}

/** The ball-by-ball feed, newest on top (§10 Screens: Live). */
export function BallFeed({ items, aiWritten }: { items: FeedItem[]; aiWritten: boolean }) {
  return (
    <section aria-labelledby="commentary" className="space-y-3">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h2 id="commentary" className="text-lg font-bold">
          Commentary
        </h2>
        <p className="text-sm text-ink-muted">
          {aiWritten ? "Written by AI from ball data" : "Ball by ball"}
        </p>
      </div>
      {items.length === 0 ? (
        <p className="card p-5 text-ink-muted">The first ball is coming up. Stay tuned!</p>
      ) : (
        <ol className="space-y-3">
          {items.map((item) => (
            <BallCard key={item.ball.seq} item={item} />
          ))}
        </ol>
      )}
    </section>
  );
}

function BallCard({ item }: { item: FeedItem }) {
  const { ball } = item;
  const tone = ball.wicket ? "wicket" : ball.isFour || ball.isSix ? "boundary" : "plain";
  const chip = ball.wicket ? "W" : ball.extras.type ? extraChip(ball) : String(ball.runsBat);
  return (
    <li
      className={`card flex animate-ball-in gap-4 p-4 ${
        tone === "wicket"
          ? "border-wicket/60 bg-[color-mix(in_srgb,var(--wicket)_8%,var(--surface))]"
          : tone === "boundary"
            ? "border-boundary/70 bg-[color-mix(in_srgb,var(--boundary)_10%,var(--surface))]"
            : ""
      }`}
    >
      <div className="flex w-12 shrink-0 flex-col items-center gap-1.5 pt-0.5">
        <span className="text-sm font-semibold tabular-nums text-ink-muted">{overLabel(ball)}</span>
        <span
          aria-hidden="true"
          className={`grid size-9 place-items-center rounded-full text-sm font-extrabold ${
            tone === "wicket"
              ? "bg-wicket text-wicket-ink"
              : tone === "boundary"
                ? "bg-boundary text-boundary-ink"
                : ball.totalRuns > 0
                  ? "bg-run text-run-ink"
                  : "bg-surface-sunken text-ink"
          }`}
        >
          {chip}
        </span>
      </div>
      <div className="min-w-0">
        <p className="text-base leading-snug">{item.commentary ?? templateLine(ball)}</p>
        <p
          className={`mt-1 text-sm font-semibold ${
            tone === "wicket"
              ? "text-wicket-text"
              : tone === "boundary"
                ? "text-boundary-text"
                : "text-ink-muted"
          }`}
        >
          {overLabel(ball)} · {ballTitle(ball)}
        </p>
        {item.dismissed && (
          <p className="mt-2 rounded-lg bg-surface-sunken px-3 py-2 text-sm tabular-nums">
            {dismissalLine(item.dismissed)}
          </p>
        )}
      </div>
    </li>
  );
}

function extraChip(ball: BallMessage): string {
  switch (ball.extras.type) {
    case "wide":
      return ball.extras.runs > 1 ? `${ball.extras.runs}wd` : "wd";
    case "noball":
      return "nb";
    case "bye":
      return `${ball.extras.runs}b`;
    case "legbye":
      return `${ball.extras.runs}lb`;
    default:
      return String(ball.totalRuns);
  }
}
