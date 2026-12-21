import type { Team } from "@/shared/types";

/**
 * The demo match teams. Fictional teams and players only (architecture.md §14): no real players,
 * no real team names or logos. Ids are unique across both teams. In each list the first six bat
 * in that order and the last five are the bowlers.
 */
export const MONSOON_KINGS: Team = {
  name: "Monsoon Kings",
  shortName: "MNK",
  players: [
    { id: "p1", name: "R. Kapoor", role: "batter" },
    { id: "p2", name: "A. Verma", role: "batter" },
    { id: "p3", name: "D. Sethi", role: "batter" },
    { id: "p4", name: "V. Bhalla", role: "batter" },
    { id: "p5", name: "M. Khanna", role: "allrounder" },
    { id: "p6", name: "T. Desai", role: "keeper" },
    { id: "p7", name: "H. Joshi", role: "allrounder" },
    { id: "p8", name: "N. Ansari", role: "bowler" },
    { id: "p9", name: "P. Menon", role: "bowler" },
    { id: "p10", name: "Y. Grewal", role: "bowler" },
    { id: "p11", name: "I. Qureshi", role: "bowler" },
  ],
};

export const DESERT_HAWKS: Team = {
  name: "Desert Hawks",
  shortName: "DHK",
  players: [
    { id: "p12", name: "S. Pillai", role: "batter" },
    { id: "p13", name: "F. Malik", role: "batter" },
    { id: "p14", name: "G. Dhillon", role: "batter" },
    { id: "p15", name: "L. Fernandes", role: "batter" },
    { id: "p16", name: "O. Rathore", role: "allrounder" },
    { id: "p17", name: "B. Chopra", role: "keeper" },
    { id: "p18", name: "J. Mehra", role: "allrounder" },
    { id: "p19", name: "K. Rana", role: "bowler" },
    { id: "p20", name: "U. Bakshi", role: "bowler" },
    { id: "p21", name: "C. Talwar", role: "bowler" },
    { id: "p22", name: "E. Mirza", role: "bowler" },
  ],
};
