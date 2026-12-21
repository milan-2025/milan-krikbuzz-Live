"use client";

import { useState } from "react";
import { extrasDetail, scorecardTabs } from "@/client/scorecard";
import type { InningsCard, Scoreboard } from "@/shared/scoreboard";
import type { PublicMatch } from "@/shared/types";

/** The full scorecard: batting, extras, total, yet to bat, fall of wickets, bowling. */
export function Scorecard({ match, scoreboard }: { match: PublicMatch; scoreboard: Scoreboard }) {
  const tabs = scorecardTabs(match, scoreboard);
  // null = follow the innings being played now.
  const [picked, setPicked] = useState<number | null>(null);
  const current = tabs.find((t) => t.innings === (picked ?? scoreboard.innings)) ?? tabs.at(-1);

  if (!current || current.card.batters.length === 0) {
    return (
      <section className="card p-6" aria-label="Scorecard">
        <p className="text-ink-muted">The scorecard fills in from the first ball.</p>
      </section>
    );
  }

  const { card, yetToBat, yetToBatLabel } = current;
  return (
    <section className="card overflow-hidden" aria-label="Scorecard">
      {tabs.length > 1 && (
        <div className="flex gap-2 border-b border-line p-3" role="group" aria-label="Innings">
          {tabs.map((tab) => (
            <button
              key={tab.innings}
              type="button"
              aria-pressed={tab.innings === current.innings}
              onClick={() => setPicked(tab.innings)}
              className={`min-h-12 rounded-full px-4 text-sm font-bold ${
                tab.innings === current.innings
                  ? "bg-brand text-brand-ink"
                  : "border border-line text-ink-muted"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-baseline justify-between gap-3 px-4 pt-4">
        <h3 className="text-lg font-extrabold">{current.label}</h3>
        <p className="tabular-nums">
          <strong className="text-xl font-extrabold">
            {card.runs}/{card.wickets}
          </strong>{" "}
          <span className="text-sm text-ink-muted">
            {card.overs} ov · RR {card.runRate.toFixed(2)}
          </span>
        </p>
      </div>

      <BattingTable card={card} />

      <dl className="space-y-2 border-t border-line px-4 py-3 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="font-semibold">
            Extras <span className="font-normal text-ink-muted">({extrasDetail(card.extras)})</span>
          </dt>
          <dd className="font-bold tabular-nums">{card.extras.total}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="font-semibold">Total</dt>
          <dd className="font-bold tabular-nums">
            {card.runs}/{card.wickets} ({card.overs} ov)
          </dd>
        </div>
        {yetToBat.length > 0 && (
          <div>
            <dt className="font-semibold">{yetToBatLabel}</dt>
            <dd className="text-ink-muted">{yetToBat.map((p) => p.name).join(", ")}</dd>
          </div>
        )}
        {card.fallOfWickets.length > 0 && (
          <div>
            <dt className="font-semibold">Fall of wickets</dt>
            <dd className="text-ink-muted tabular-nums">
              {card.fallOfWickets
                .map((f) => `${f.runs}-${f.wicket} (${f.name}, ${f.overs} ov)`)
                .join(", ")}
            </dd>
          </div>
        )}
      </dl>

      <BowlingTable card={card} />
    </section>
  );
}

const TH = "px-2 py-2 text-right font-semibold";

function BattingTable({ card }: { card: InningsCard }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <caption className="sr-only">Batting</caption>
        <thead className="text-ink-muted">
          <tr>
            <th scope="col" className="py-2 pl-4 text-left font-semibold">
              Batter
            </th>
            <th scope="col" className={TH}>
              R
            </th>
            <th scope="col" className={TH}>
              B
            </th>
            <th scope="col" className={TH}>
              4s
            </th>
            <th scope="col" className={TH}>
              6s
            </th>
            <th scope="col" className={`${TH} pr-4`}>
              SR
            </th>
          </tr>
        </thead>
        <tbody>
          {card.batters.map((b) => (
            <tr key={b.id} className="border-t border-line align-top">
              <th scope="row" className="py-2 pl-4 text-left font-normal">
                <span className="font-semibold">{b.name}</span>
                <span className="block text-xs text-ink-muted">{b.dismissal ?? "not out"}</span>
              </th>
              <td className="px-2 py-2 text-right text-base font-bold">{b.runs}</td>
              <td className="px-2 py-2 text-right">{b.balls}</td>
              <td className="px-2 py-2 text-right">{b.fours}</td>
              <td className="px-2 py-2 text-right">{b.sixes}</td>
              <td className="py-2 pr-4 pl-2 text-right text-ink-muted">
                {b.strikeRate.toFixed(1)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BowlingTable({ card }: { card: InningsCard }) {
  if (card.bowlers.length === 0) return null;
  return (
    <div className="overflow-x-auto border-t border-line">
      <table className="w-full text-sm tabular-nums">
        <caption className="sr-only">Bowling</caption>
        <thead className="text-ink-muted">
          <tr>
            <th scope="col" className="py-2 pl-4 text-left font-semibold">
              Bowler
            </th>
            <th scope="col" className={TH} title="Overs">
              O
            </th>
            <th scope="col" className={TH} title="Maidens">
              M
            </th>
            <th scope="col" className={TH} title="Runs">
              R
            </th>
            <th scope="col" className={TH} title="Wickets">
              W
            </th>
            <th scope="col" className={`${TH} pr-4`} title="Economy">
              Econ
            </th>
          </tr>
        </thead>
        <tbody>
          {card.bowlers.map((b) => (
            <tr key={b.id} className="border-t border-line">
              <th scope="row" className="py-2 pl-4 text-left font-semibold">
                {b.name}
              </th>
              <td className="px-2 py-2 text-right">{b.overs}</td>
              <td className="px-2 py-2 text-right">{b.maidens}</td>
              <td className="px-2 py-2 text-right">{b.runs}</td>
              <td className="px-2 py-2 text-right font-bold">{b.wickets}</td>
              <td className="py-2 pr-4 pl-2 text-right text-ink-muted">{b.economy.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
