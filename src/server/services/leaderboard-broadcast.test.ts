import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent: unknown[] = [];
vi.mock("./leaderboard", () => ({
  BROADCAST_TOP: 10,
  leaderboardTop: vi.fn(async () => [{ rank: 1, userId: "u1", name: "Asha", points: 10 }]),
}));
vi.mock("./publish", () => ({
  publishToMatch: vi.fn(async (_matchId: string, message: unknown) => {
    sent.push(message);
  }),
}));

const { requestLeaderboardBroadcast } = await import("./leaderboard-broadcast");

describe("requestLeaderboardBroadcast (§7: at most once per 2s)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("sends the first at once, merges the rest into one send 2s later", async () => {
    requestLeaderboardBroadcast("m1");
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([
      { type: "leaderboard", top: [{ rank: 1, userId: "u1", name: "Asha", points: 10 }] },
    ]);

    for (let i = 0; i < 5; i++) requestLeaderboardBroadcast("m1");
    await vi.advanceTimersByTimeAsync(1_999);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(2);
  });

  it("each match has its own 2s window", async () => {
    requestLeaderboardBroadcast("m2");
    requestLeaderboardBroadcast("m3");
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(2);
  });
});
