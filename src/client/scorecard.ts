import type { InningsCard, Scoreboard } from "@/shared/scoreboard";
import type { Player, PublicMatch, Team } from "@/shared/types";

export interface ScorecardTab {
  innings: InningsCard["innings"];
  /** "MNK innings" */
  label: string;
  card: InningsCard;
  /** Batting team players who have not batted, in batting order. */
  yetToBat: Player[];
  /** "Yet to bat" while the innings goes on, "Did not bat" once it is over. */
  yetToBatLabel: string;
}

function teamByShortName(match: PublicMatch, shortName: string): Team | undefined {
  return [match.teamA, match.teamB].find((t) => t.shortName === shortName);
}

/** One tab per innings that has started, in innings order. */
export function scorecardTabs(match: PublicMatch, scoreboard: Scoreboard): ScorecardTab[] {
  return [...scoreboard.cards]
    .sort((a, b) => a.innings - b.innings)
    .map((card) => {
      const batted = new Set(card.batters.map((b) => b.id));
      const team = teamByShortName(match, card.battingTeam);
      return {
        innings: card.innings,
        label: `${card.battingTeam} innings`,
        card,
        yetToBat: (team?.players ?? []).filter((p) => !batted.has(p.id)),
        yetToBatLabel: card.complete ? "Did not bat" : "Yet to bat",
      };
    });
}

/** "Extras 7 (w 4, nb 1, b 0, lb 2)" parts, like a printed scorecard. */
export function extrasDetail(extras: InningsCard["extras"]): string {
  return `w ${extras.wides}, nb ${extras.noballs}, b ${extras.byes}, lb ${extras.legbyes}`;
}
