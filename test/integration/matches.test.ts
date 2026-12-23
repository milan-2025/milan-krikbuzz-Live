import { expect, it } from "vitest";
import { AWAY, HOME } from "@/shared/__fixtures__/innings";
import { DEMO_MATCH_ID, liveRealMatches, matchesCollection } from "@/server/services/matches";
import { connectIntegrationServices, createMatch } from "../support/integration-helpers";

connectIntegrationServices();

it("a deploy waits for real matches in play or at the innings break, not for others", async () => {
  const [live, onBreak, upcoming, completed] = await Promise.all(
    [1, 2, 3, 4].map(() => createMatch(HOME, AWAY)),
  );
  const setStatus = (_id: string, status: "innings_break" | "upcoming" | "completed") =>
    matchesCollection().updateOne({ _id }, { $set: { status } });
  await setStatus(onBreak!, "innings_break");
  await setStatus(upcoming!, "upcoming");
  await setStatus(completed!, "completed");

  const found = await liveRealMatches();
  expect(found).toEqual(expect.arrayContaining([live, onBreak]));
  for (const id of [upcoming, completed, DEMO_MATCH_ID]) expect(found).not.toContain(id);
});
