import { describe, expect, it } from "vitest";
import { AWAY, HOME, playScript } from "./__fixtures__/innings";
import { formatOvers } from "./overs";
import { computeScoreboard } from "./scoreboard";

const TOKENS = [
  "0",
  "0",
  "0",
  "1",
  "1",
  "2",
  "3",
  "4",
  "6",
  "W",
  "C",
  "L",
  "wd",
  "nb",
  "nb4",
  "lb1",
  "b2",
  "ro1",
  "rons",
  "wdst",
  "st",
  "3wd",
];

/** Small seeded generator so a failure can be reproduced from its seed. */
function randomScript(seed: number, length: number): string {
  let state = seed;
  const tokens: string[] = [];
  let wickets = 0;
  for (let i = 0; i < length && wickets < 10; i++) {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    const token = TOKENS[state % TOKENS.length] as string;
    if (/^(W|C|L|st|wdst|ro1|rons)$/.test(token)) wickets += 1;
    tokens.push(token);
  }
  return tokens.join(" ");
}

describe("computeScoreboard invariants (300 random innings)", () => {
  for (let seed = 1; seed <= 300; seed++) {
    it(`seed ${seed}`, () => {
      const balls = playScript(randomScript(seed, 140), { batting: HOME, bowling: AWAY });
      const sb = computeScoreboard(balls, { battingFirst: HOME, bowlingFirst: AWAY });
      const card = sb.cards[0];
      expect(card).toBeDefined();
      if (!card) return;

      const totalRuns = balls.reduce((sum, ball) => sum + ball.totalRuns, 0);
      const legalBalls = balls.filter((ball) => ball.legal).length;
      const batterRuns = card.batters.reduce((sum, line) => sum + line.runs, 0);
      const bowlerRuns = card.bowlers.reduce((sum, line) => sum + line.runs, 0);
      const bowlerBalls = card.bowlers.reduce((sum, line) => sum + line.legalBalls, 0);
      const bowlerWickets = card.bowlers.reduce((sum, line) => sum + line.wickets, 0);
      const runOuts = balls.filter((ball) => ball.wicket?.kind === "runout").length;
      const facedBalls = card.batters.reduce((sum, line) => sum + line.balls, 0);
      const wides = balls.filter((ball) => ball.extras.type === "wide").length;

      expect(sb.runs).toBe(totalRuns);
      expect(batterRuns + card.extras.total).toBe(totalRuns);
      expect(bowlerRuns + card.extras.byes + card.extras.legbyes).toBe(totalRuns);
      expect(bowlerBalls).toBe(legalBalls);
      expect(sb.overs).toBe(formatOvers(legalBalls));
      expect(facedBalls).toBe(balls.length - wides);
      expect(card.fallOfWickets).toHaveLength(sb.wickets);
      expect(bowlerWickets + runOuts).toBe(sb.wickets);
      expect(card.batters.filter((line) => line.out)).toHaveLength(sb.wickets);
      expect(sb.batters.length).toBeLessThanOrEqual(2);
      expect(sb.batters.every((line) => !line.out)).toBe(true);
      expect(sb.batters.filter((line) => line.onStrike).length).toBeLessThanOrEqual(1);
      expect(card.fallOfWickets.map((fall) => fall.runs)).toEqual(
        [...card.fallOfWickets.map((fall) => fall.runs)].sort((a, b) => a - b),
      );
    });
  }
});
