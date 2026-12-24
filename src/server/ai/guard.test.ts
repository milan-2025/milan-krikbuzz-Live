import { describe, expect, it } from "vitest";
import { templateLine } from "@/shared/commentary";
import type { BallMessage, WicketKind } from "@/shared/types";
import { inventedDetails } from "./guard";

describe("inventedDetails (commentary says only what was recorded)", () => {
  it.each([
    "K. Rana strays onto the pads and V. Bhalla takes one.",
    "Bhalla nudges it for a quick single.",
    "Cut hard past point and it races away for four.",
    "A lovely cover drive for FOUR!",
    "Yorker! No run.",
    "Good length outside off, no run.",
    "SIX! The crowd goes wild.",
    "Defended solidly, no run.",
    "Edged and caught!",
    "Bowled! The off stump is gone.",
    "S. Pillai gets off the mark with a single.",
    "No ball, and a free hit to come.",
    "C. Talwar bowls D. Sethi out for 0.",
    "O. Rathore keeps the strike with a single.",
    "N. Ansari offers a loose one, and it goes for four.",
  ])("finds the invented part of: %s", (line) => {
    expect(inventedDetails(line)).not.toEqual([]);
  });

  it.each([
    "FOUR! V. Bhalla finds the boundary off K. Rana, and it's 43/2.",
    "Nothing doing there: K. Rana wins that one against V. Bhalla.",
    "SIX! Over the ropes, and Monsoon Kings race to 88/3.",
    "At this point the bowler is on top. Dot ball.",
    "Bowled! K. Rana hits the stumps and Bhalla has to go.",
  ])("lets through: %s", (line) => {
    expect(inventedDetails(line)).toEqual([]);
  });

  it("allows pads and the keeper only where the ball data implies them", () => {
    expect(inventedDetails("Hit on the pads, out!")).toEqual(["pads"]);
    expect(inventedDetails("Hit on the pads, out!", ["lbw"])).toEqual([]);
    expect(inventedDetails("The keeper has it.", ["caught"])).toEqual(["keeper"]);
    expect(inventedDetails("Rana strikes! Bhalla is gone.", ["bowled"])).toEqual([]);
    expect(inventedDetails("Rana strikes, and Bhalla takes one.")).toEqual(["strikes"]);
    expect(inventedDetails("Stumped! Quick from the keeper.", ["stumped"])).toEqual([]);
  });

  it("never mistakes a player's name for a detail", () => {
    expect(inventedDetails("A single for M. Cover.", [], ["M. Cover"])).toEqual([]);
    expect(inventedDetails("A single for M. Cover.")).toEqual(["cover"]);
    expect(inventedDetails("M. Slips takes one.", [], ["M. Slips"])).toEqual([]);
  });

  it("the built-in lines pass it too, for every kind of ball", () => {
    const plain: BallMessage = {
      type: "ball",
      seq: 0,
      matchId: "m1",
      innings: 1,
      over: 2,
      ballInOver: 3,
      legal: true,
      batter: { id: "b1", name: "R. Batter" },
      bowler: { id: "w1", name: "K. Bowler" },
      runsBat: 0,
      extras: { type: null, runs: 0 },
      totalRuns: 0,
      wicket: null,
      isFour: false,
      isSix: false,
      scoreboard: { runs: 27, wickets: 1, overs: "2.3", runRate: 10.8 },
      createdAt: "2026-12-22T10:00:00.000Z",
    };
    const extra = (type: "wide" | "noball" | "bye" | "legbye") => ({
      extras: { type, runs: 1 },
      totalRuns: 1,
    });
    const out = (kind: WicketKind) => ({ wicket: { kind, playerOutId: "b1" } });
    const balls: Array<[string, Partial<BallMessage>]> = [
      ["dot", {}],
      ["one", { runsBat: 1, totalRuns: 1 }],
      ["two", { runsBat: 2, totalRuns: 2 }],
      ["four", { runsBat: 4, totalRuns: 4, isFour: true }],
      ["six", { runsBat: 6, totalRuns: 6, isSix: true }],
      ...(["wide", "noball", "bye", "legbye"] as const).map(
        (type): [string, Partial<BallMessage>] => [type, extra(type)],
      ),
      ...(["bowled", "caught", "lbw", "runout", "stumped"] as const).map(
        (kind): [string, Partial<BallMessage>] => [kind, out(kind)],
      ),
    ];
    for (const [kind, change] of balls) {
      for (let seq = 0; seq < 6; seq++) {
        const line = templateLine({ ...plain, ...change, seq });
        expect(inventedDetails(line, [kind]), line).toEqual([]);
      }
    }
  });
});
