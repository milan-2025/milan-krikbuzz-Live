import type { BallChip, Scoreboard } from "@/shared/scoreboard";

const CHIP_STYLE: Record<BallChip["kind"], string> = {
  wicket: "bg-wicket text-wicket-ink",
  four: "bg-boundary text-boundary-ink",
  six: "bg-boundary text-boundary-ink ring-2 ring-boundary/40",
  runs: "bg-run text-run-ink",
  dot: "bg-surface-sunken text-ink",
  extra: "bg-surface text-ink border border-line",
};

const CHIP_NAME: Record<BallChip["kind"], string> = {
  wicket: "wicket",
  four: "four",
  six: "six",
  runs: "runs",
  dot: "no run",
  extra: "extra",
};

/** Batters at the crease, the bowler, and this over's balls (design: Live tab, under the score). */
export function AtTheCrease({ scoreboard }: { scoreboard: Scoreboard }) {
  const { batters, bowler, thisOver } = scoreboard;
  return (
    <section className="card p-4" aria-label="At the crease">
      {batters.length > 0 ? (
        <table className="w-full text-sm tabular-nums">
          <caption className="sr-only">Batters at the crease</caption>
          <thead className="text-ink-muted">
            <tr>
              <th scope="col" className="py-1 text-left font-semibold">
                Batter
              </th>
              <th scope="col" className="w-10 text-right font-semibold">
                R
              </th>
              <th scope="col" className="w-10 text-right font-semibold">
                B
              </th>
              <th scope="col" className="w-10 text-right font-semibold">
                4s
              </th>
              <th scope="col" className="w-10 text-right font-semibold">
                6s
              </th>
              <th scope="col" className="w-14 text-right font-semibold">
                SR
              </th>
            </tr>
          </thead>
          <tbody>
            {batters.map((batter) => (
              <tr key={batter.id} className="border-t border-line">
                <th scope="row" className="py-2 text-left font-semibold">
                  {batter.name}
                  {batter.onStrike && (
                    <span className="text-brand-text" aria-label="on strike">
                      {" "}
                      *
                    </span>
                  )}
                </th>
                <td className="text-right text-base font-bold">{batter.runs}</td>
                <td className="text-right">{batter.balls}</td>
                <td className="text-right">{batter.fours}</td>
                <td className="text-right">{batter.sixes}</td>
                <td className="text-right text-ink-muted">{batter.strikeRate.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-ink-muted">The batters are walking out.</p>
      )}

      {bowler && (
        <p className="mt-3 border-t border-line pt-3 text-sm tabular-nums">
          <strong className="font-semibold">{bowler.name}</strong>{" "}
          <span className="text-ink-muted">bowling</span>{" "}
          <span
            aria-label={`${bowler.overs} overs, ${bowler.maidens} maidens, ${bowler.runs} runs, ${bowler.wickets} wickets`}
          >
            {bowler.overs}–{bowler.maidens}–{bowler.runs}–{bowler.wickets}
          </span>{" "}
          <span className="text-ink-muted">· Econ {bowler.economy.toFixed(2)}</span>
        </p>
      )}

      <div className="mt-3 flex items-center gap-3 border-t border-line pt-3">
        <span className="shrink-0 text-sm font-semibold text-ink-muted">
          Over {thisOver.over + 1}
        </span>
        <ol className="flex flex-wrap gap-1.5" aria-label={`Over ${thisOver.over + 1} so far`}>
          {thisOver.balls.length === 0 && <li className="text-sm text-ink-muted">New over</li>}
          {thisOver.balls.map((chip) => (
            <li
              key={chip.seq}
              className={`grid h-8 min-w-8 animate-ball-in place-items-center rounded-full px-2 text-sm font-bold ${CHIP_STYLE[chip.kind]}`}
            >
              <span aria-hidden="true">{chip.label}</span>
              <span className="sr-only">
                {chip.kind === "runs"
                  ? `${chip.label} runs`
                  : chip.kind === "extra"
                    ? chip.label
                    : CHIP_NAME[chip.kind]}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
