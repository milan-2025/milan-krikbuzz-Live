import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LeaderboardRow, ServerMessage } from "@/shared/types";
import { adminToken, baseUrl, fanToken, getJson, postJson } from "../support/http";
import { TestSocket } from "../support/ws-client";

type Predictions = Extract<ServerMessage, { type: "predictions" }>;
type Leaderboard = Extract<ServerMessage, { type: "leaderboard" }>;

let admin: string;
const MATCH_CACHE_MS = 1_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const DOT = { runsBat: 0, extras: { type: null, runs: 0 }, wicket: null };

const simulate = async (body: unknown) => {
  const res = await postJson("/api/matches/demo/simulate", body, { token: admin });
  expect(res.status).toBe(200);
};
const board = (token?: string) =>
  getJson<{ leaderboard: LeaderboardRow[] }>("/api/matches/demo/leaderboard", { token });

beforeAll(async () => {
  admin = await adminToken();
  await simulate({ action: "pause" });
});

afterAll(async () => {
  await simulate({ action: "resume" });
});

describe("GET /api/matches/:id/leaderboard (§6)", () => {
  it("200 with rows of { rank, userId, name, points }, best first; 404 for an unknown match", async () => {
    const { status, body } = await board();
    expect(status).toBe(200);
    expect(Array.isArray(body.leaderboard)).toBe(true);
    body.leaderboard.forEach((row, i) => {
      expect(Object.keys(row).sort()).toEqual(["name", "points", "rank", "userId"]);
      expect(row.rank).toBe(i + 1);
      if (i > 0) expect(row.points).toBeLessThanOrEqual(body.leaderboard[i - 1]!.points);
    });
    const missing = await getJson<{ error: { code: string } }>("/api/matches/nope/leaderboard");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("not_found");
  });
});

describe("predict, bowl the over, see the points (§8 M4)", () => {
  it("scores the over, broadcasts it, and ranks fans: top 50 plus your own row", async () => {
    await simulate({ action: "reset" });
    await sleep(MATCH_CACHE_MS + 100);
    const socket = await TestSocket.open(baseUrl(), { matchId: "demo" });

    try {
      // 50 fans guess 0–5 (10 points for a 0-run over); one guesses 11+ (0 points).
      const winners = await Promise.all(Array.from({ length: 50 }, () => fanToken()));
      const loser = await fanToken();
      const guesses = await Promise.all([
        ...winners.map((token) =>
          postJson(
            "/api/matches/demo/predictions",
            { innings: 1, over: 0, bucket: "0-5" },
            { token },
          ),
        ),
        postJson(
          "/api/matches/demo/predictions",
          { innings: 1, over: 0, bucket: "11+" },
          { token: loser },
        ),
      ]);
      expect(guesses.every((g) => g.status === 201)).toBe(true);

      for (let i = 0; i < 6; i++) await simulate({ action: "next", outcome: DOT });

      const scored = await socket.waitFor(
        (m): m is Predictions =>
          m.type === "predictions" && m.innings === 1 && m.over === 0 && m.state === "scored",
      );
      expect(scored.result).toEqual({ runs: 0, bucket: "0-5" });
      const pushed = await socket.waitFor((m): m is Leaderboard => m.type === "leaderboard");
      expect(pushed.top.length).toBeLessThanOrEqual(10);
      expect(pushed.top[0]!.points).toBeGreaterThanOrEqual(10);

      await sleep(MATCH_CACHE_MS + 100);
      const { body } = await board(loser);
      expect(body.leaderboard.length).toBe(51);
      const own = body.leaderboard.at(-1)!;
      expect(own.points).toBe(0);
      expect(own.name).toBe("Fan");
      expect(own.rank).toBeGreaterThanOrEqual(51);
      // Without a token: the top 50 only.
      expect((await board()).body.leaderboard.length).toBe(50);
    } finally {
      socket.close();
    }
  });
});
