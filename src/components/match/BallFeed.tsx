import { ballTitle, dismissalLine, overLabel, templateLine } from "@/client/commentary";
import type { BatterLine } from "@/shared/scoreboard";
import type { BallMessage, Innings } from "@/shared/types";

export interface FeedItem {
  kind?: "ball";
  ball: BallMessage;
  /** AI commentary for this ball, once it arrives (phase 21). */
  commentary?: string;
  /** For a wicket: the dismissed batter's scorecard line. */
  dismissed?: BatterLine;
}

/** §8 G2: the AI innings summary, shown as a special card in the feed (§10). */
export interface SummaryItem {
  kind: "summary";
  innings: Innings;
  summary: string;
  highlights: string[];
}

export type FeedEntry = FeedItem | SummaryItem;

/** The ball-by-ball feed, newest on top (§10 Screens: Live). */
export function BallFeed({ items }: { items: FeedEntry[] }) {
  return (
    <section aria-labelledby="commentary" className="space-y-3">
      <h2 id="commentary" className="sr-only">
        Commentary
      </h2>
      {items.length === 0 ? (
        <p className="card p-5 text-ink-muted">The first ball is coming up. Stay tuned!</p>
      ) : (
        <ol className="space-y-3">
          {items.map((item) =>
            item.kind === "summary" ? (
              <SummaryCard key={`summary-${item.innings}`} item={item} />
            ) : (
              <BallCard key={item.ball.seq} item={item} />
            ),
          )}
        </ol>
      )}
    </section>
  );
}

function SummaryCard({ item }: { item: SummaryItem }) {
  return (
    <li
      className="card animate-ball-in border-brand/60 p-5"
      style={{
        background:
          "linear-gradient(135deg, color-mix(in srgb, var(--brand) 14%, var(--surface)), color-mix(in srgb, var(--boundary) 12%, var(--surface)))",
      }}
      aria-label={`Innings ${item.innings} summary`}
    >
      <p className="text-xs font-extrabold tracking-wider text-brand-text uppercase">
        <span aria-hidden="true">✨ </span>Innings {item.innings} summary
      </p>
      <p className="mt-2 text-lg leading-snug font-bold">{item.summary}</p>
      <ul className="mt-3 space-y-2">
        {item.highlights.map((highlight, i) => (
          <li key={i} className="flex gap-2.5">
            <span aria-hidden="true" className="shrink-0">
              {["🏏", "🎯", "🔥"][i] ?? "⭐"}
            </span>
            <span>{highlight}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-ink-muted">From this innings&apos; ball-by-ball data</p>
    </li>
  );
}

function BallCard({ item }: { item: FeedItem }) {
  const { ball } = item;
  const tone = ball.wicket ? "wicket" : ball.isFour || ball.isSix ? "boundary" : "plain";
  const chip = ball.wicket ? "W" : ball.extras.type ? extraChip(ball) : String(ball.runsBat);
  return (
    <li
      className={`card flex animate-ball-in gap-4 p-4 [contain-intrinsic-size:auto_6rem] [content-visibility:auto] ${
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
