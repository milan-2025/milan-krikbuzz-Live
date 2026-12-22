import { describe, expect, it } from "vitest";
import { withSummaries, type InningsSummaryView } from "./commentary";

const ball = (seq: number, innings: 1 | 2) => ({ ball: { seq, innings } });
const summary = (innings: 1 | 2): InningsSummaryView => ({
  innings,
  summary: `Innings ${innings}`,
  highlights: ["a", "b", "c"],
});
const shape = (list: ReturnType<typeof withSummaries>) =>
  list.map((e) =>
    "kind" in e && e.kind === "summary"
      ? `S${e.innings}`
      : `b${(e as ReturnType<typeof ball>).ball.seq}`,
  );

describe("withSummaries (feed is newest on top)", () => {
  it("puts an innings' summary straight above its last ball", () => {
    const feed = [ball(5, 2), ball(4, 2), ball(3, 1), ball(2, 1)];
    expect(shape(withSummaries(feed, [summary(1)]))).toEqual(["b5", "b4", "S1", "b3", "b2"]);
    expect(shape(withSummaries(feed, [summary(1), summary(2)]))).toEqual([
      "S2",
      "b5",
      "b4",
      "S1",
      "b3",
      "b2",
    ]);
  });

  it("keeps the summary at the bottom once its innings has scrolled out of the feed", () => {
    expect(shape(withSummaries([ball(9, 2), ball(8, 2)], [summary(1)]))).toEqual([
      "b9",
      "b8",
      "S1",
    ]);
  });

  it("shows nothing for an innings that has no balls yet", () => {
    expect(shape(withSummaries([ball(3, 1)], [summary(2)]))).toEqual(["b3"]);
    expect(shape(withSummaries([], [summary(1)]))).toEqual([]);
  });
});
