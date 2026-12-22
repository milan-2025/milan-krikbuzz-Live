import { AWAY, HOME, playScript } from "@/shared/__fixtures__/innings";
import type { MatchDoc } from "@/server/services/matches";
import { askData } from "../ask-tools";

/** A one-over-a-side match in the chase: MNK 14/1 (1.0), DHK 7/1 (0.4) chasing 15. */
export const ASK_MATCH: MatchDoc = {
  _id: "m1",
  title: "Monsoon Kings vs Desert Hawks",
  teamA: HOME,
  teamB: AWAY,
  format: "T20",
  oversPerInnings: 1,
  status: "live",
  cycle: 1,
  currentInnings: 2,
  lastSeq: 0,
  createdAt: new Date(0),
};

// Innings 1 (MNK): 1, 4, MNKPlayer2 bowled, 6, wide, 0, 2 → 14/1 in 1.0.
export const INNINGS_1 = playScript("1 4 W 6 wd 0 2", { matchId: "m1" });
// Innings 2 (DHK, target 15): 4, no-ball, 1 leg-bye, DHKPlayer2 caught, 1 → 7/1 in 0.4.
export const INNINGS_2 = playScript("4 nb lb1 C 1", {
  matchId: "m1",
  innings: 2,
  batting: AWAY,
  bowling: HOME,
  startSeq: INNINGS_1.length + 1,
});

export const chaseData = () => askData(ASK_MATCH, [...INNINGS_1, ...INNINGS_2]);
export const notStartedData = () => askData({ ...ASK_MATCH, status: "upcoming" }, []);
