import { describe, expect, it } from "vitest";
import { AWAY, HOME, playScript } from "@/shared/__fixtures__/innings";
import type { Delivery, NewDelivery } from "@/shared/types";
import { loadAskData, runAskTool } from "@/server/ai/ask-tools";
import { recordBall } from "@/server/services/balls";
import { connectIntegrationServices, createMatch } from "../support/integration-helpers";

connectIntegrationServices();

const deliveries = (script: string): NewDelivery[] =>
  playScript(script, { batting: HOME, bowling: AWAY }).map((d: Delivery) => {
    const { matchId, seq, createdAt, ...rest } = d;
    void matchId;
    void seq;
    void createdAt;
    return rest;
  });

describe("loadAskData (tools on MongoDB)", () => {
  it("answers from the stored balls, matching the scoreboard", async () => {
    const matchId = await createMatch(HOME, AWAY);
    for (const d of deliveries("1 4 W 6")) await recordBall(matchId, d);
    const data = await loadAskData(matchId);
    expect(data).not.toBeNull();
    expect(runAskTool("getScore", {}, data!).result).toMatchObject({
      score: "11/1",
      overs: "0.4",
      battingTeam: "Monsoon Kings",
    });
    expect(runAskTool("getTopScorers", { n: 1 }, data!).result).toMatchObject({
      players: [{ name: "M. MNKPlayer3", runs: 6 }],
    });
  });

  it("null for a match that doesn't exist", async () => {
    await expect(loadAskData("no-such-match")).resolves.toBeNull();
  });
});
