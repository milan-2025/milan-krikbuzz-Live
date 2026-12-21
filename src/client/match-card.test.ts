import { describe, expect, it } from "vitest";
import { AWAY, HOME, playScript } from "@/shared/__fixtures__/innings";
import { computeScoreboard, toSnapshot, type Scoreboard } from "@/shared/scoreboard";
import type { BallMessage, Delivery } from "@/shared/types";
import { applyBall, ballHeadline, matchCardView, statusBadge } from "./match-card";

const context = { battingFirst: HOME, bowlingFirst: AWAY };
const names = new Map([...HOME.players, ...AWAY.players].map((p) => [p.id, p.name]));

/** The live WebSocket message for deliveries[i], with the snapshot after it. */
function message(deliveries: Delivery[], i: number, ctx = context): BallMessage {
  const d = deliveries[i]!;
  return {
    type: "ball",
    seq: d.seq,
    matchId: d.matchId,
    innings: d.innings,
    over: d.over,
    ballInOver: d.ballInOver,
    legal: d.legal,
    batter: { id: d.batterId, name: names.get(d.batterId)! },
    bowler: { id: d.bowlerId, name: names.get(d.bowlerId)! },
    runsBat: d.runsBat,
    extras: d.extras,
    totalRuns: d.totalRuns,
    wicket: d.wicket,
    isFour: d.isFour,
    isSix: d.isSix,
    scoreboard: toSnapshot(computeScoreboard(deliveries.slice(0, i + 1), ctx)),
    createdAt: d.createdAt,
  };
}

describe("statusBadge", () => {
  it("uses plain words, never the raw status", () => {
    expect(statusBadge("live")).toEqual({ label: "LIVE", tone: "live" });
    expect(statusBadge("innings_break")).toEqual({ label: "Innings break", tone: "break" });
    expect(statusBadge("upcoming").label).toBe("Upcoming");
    expect(statusBadge("completed").label).toBe("Finished");
  });
});

describe("matchCardView", () => {
  it("first innings: the batting side has a score, the other is yet to bat", () => {
    const sb = computeScoreboard(playScript("4 1 W 6 0 2 1"), context);
    const view = matchCardView(HOME, AWAY, sb, "live");
    expect(view.lines).toEqual([
      {
        shortName: "MNK",
        name: "Monsoon Kings",
        score: "14/1",
        overs: "1.1",
        note: null,
        batting: true,
        side: "a",
      },
      {
        shortName: "DHK",
        name: "Desert Hawks",
        score: null,
        overs: null,
        note: "Yet to bat",
        batting: false,
        side: "b",
      },
    ]);
    expect(view.situation).toBeNull();
  });

  it("the chase says what is needed, in plain words", () => {
    const ctx = { ...context, oversPerInnings: 1 };
    const balls = [
      ...playScript("4 4 1 0 0 2"), // 11 → target 12
      ...playScript("1 4", { innings: 2, startSeq: 7, batting: AWAY, bowling: HOME }),
    ];
    const view = matchCardView(HOME, AWAY, computeScoreboard(balls, ctx), "live");
    expect(view.lines.map((l) => [l.score, l.batting])).toEqual([
      ["11/0", false],
      ["5/0", true],
    ]);
    expect(view.situation).toBe("DHK need 7 runs from 4 balls");
  });

  it("lists the team that batted first on top, keeping each team's colour", () => {
    const sb = computeScoreboard(playScript("1 1", { batting: AWAY, bowling: HOME }), {
      battingFirst: AWAY,
      bowlingFirst: HOME,
    });
    const view = matchCardView(HOME, AWAY, sb, "live");
    expect(view.lines.map((l) => [l.shortName, l.side, l.score ?? l.note])).toEqual([
      ["DHK", "b", "2/0"],
      ["MNK", "a", "Yet to bat"],
    ]);
  });

  it("a finished match shows the result", () => {
    const ctx = { ...context, oversPerInnings: 1 };
    const balls = [
      ...playScript("1 1 1 1 1 1"),
      ...playScript("6 1", { innings: 2, startSeq: 7, batting: AWAY, bowling: HOME }),
    ];
    const sb = computeScoreboard(balls, ctx);
    const view = matchCardView(HOME, AWAY, sb, "completed");
    expect(view.situation).toBe(sb.result);
    expect(view.situation).toMatch(/Desert Hawks won/);
    expect(view.lines.every((l) => !l.batting)).toBe(true);
  });
});

describe("ballHeadline", () => {
  const headline = (script: string) => {
    const d = playScript(script);
    return ballHeadline(message(d, d.length - 1));
  };

  it("names the moment, then bowler to batter", () => {
    expect(headline("4")).toEqual({
      label: "FOUR",
      text: "DHKPlayer7 to MNKPlayer1",
      tone: "boundary",
    });
    expect(headline("6").label).toBe("SIX");
    expect(headline("W")).toMatchObject({ label: "OUT", tone: "wicket" });
    expect(headline("0")).toMatchObject({ label: "No run", tone: "dot" });
    expect(headline("1").label).toBe("1 run");
    expect(headline("2").label).toBe("2 runs");
    expect(headline("wd")).toMatchObject({ label: "Wide", tone: "extra" });
    expect(headline("nb").label).toBe("No ball");
    expect(headline("lb2").label).toBe("2 runs (leg byes)");
  });
});

describe("applyBall", () => {
  it("keeps the card live from each ball's snapshot, matching a full recompute", () => {
    const d = playScript("1 4 0 W 6 wd 2 1");
    let sb: Scoreboard | "refetch" = computeScoreboard(d.slice(0, 2), context);
    for (let i = 2; i < d.length; i++) {
      sb = applyBall(sb as Scoreboard, message(d, i));
      expect(sb).not.toBe("refetch");
    }
    const full = computeScoreboard(d, context);
    const live = sb as Scoreboard;
    expect([live.runs, live.wickets, live.overs, live.runRate, live.lastSeq]).toEqual([
      full.runs,
      full.wickets,
      full.overs,
      full.runRate,
      full.lastSeq,
    ]);
    expect(matchCardView(HOME, AWAY, live, "live")).toEqual(
      matchCardView(HOME, AWAY, full, "live"),
    );
  });

  it("updates the chase equation ball by ball", () => {
    const ctx = { ...context, oversPerInnings: 1 };
    const d = [
      ...playScript("4 4 1 0 0 2"),
      ...playScript("1 4 2", { innings: 2, startSeq: 7, batting: AWAY, bowling: HOME }),
    ];
    const before = computeScoreboard(d.slice(0, 7), ctx);
    const after = applyBall(
      applyBall(before, message(d, 7, ctx)) as Scoreboard,
      message(d, 8, ctx),
    );
    const full = computeScoreboard(d, ctx);
    const live = after as Scoreboard;
    expect([live.runs, live.runsNeeded, live.ballsLeft, live.requiredRunRate]).toEqual([
      full.runs,
      full.runsNeeded,
      full.ballsLeft,
      full.requiredRunRate,
    ]);
  });

  it("ignores old balls and asks for a refetch when a new innings starts", () => {
    const d = playScript("1 1");
    const sb = computeScoreboard(d, context);
    expect(applyBall(sb, message(d, 0))).toBe(sb);
    const nextInnings = { ...message(d, 1), seq: 99, innings: 2 as const };
    expect(applyBall(sb, nextInnings)).toBe("refetch");
  });
});
