import { describe, expect, it } from "vitest";
import { getJson } from "../support/http";

interface TeamJson {
  name: string;
  shortName: string;
  players: Array<{ id: string; name: string; role: string }>;
}
interface MatchJson {
  id: string;
  title: string;
  teamA: TeamJson;
  teamB: TeamJson;
  status: string;
  scoreboard: { runs: number; wickets: number; overs: string; runRate: number };
}

const expectError = (body: unknown, code: string) =>
  expect(body).toEqual({ error: { code, message: expect.any(String) } });

describe("GET /api/matches", () => {
  it("200 { matches: [{ id, title, teamA, teamB, status, scoreboard }] } with the demo match first", async () => {
    const { status, body } = await getJson<{ matches: MatchJson[] }>("/api/matches");
    expect(status).toBe(200);
    const [demo] = body.matches;
    expect(demo).toMatchObject({
      id: "demo",
      title: expect.any(String),
      status: "live",
      teamA: { name: expect.any(String), shortName: expect.any(String) },
      teamB: { name: expect.any(String), shortName: expect.any(String) },
      scoreboard: {
        runs: expect.any(Number),
        wickets: expect.any(Number),
        overs: expect.stringMatching(/^\d+\.[0-5]$/),
        runRate: expect.any(Number),
      },
    });
    expect(Object.keys(demo ?? {}).sort()).toEqual([
      "id",
      "scoreboard",
      "status",
      "teamA",
      "teamB",
      "title",
    ]);
  });

  it("the demo teams have 11 players each with unique ids", async () => {
    const { body } = await getJson<{ matches: MatchJson[] }>("/api/matches");
    const demo = body.matches[0] as MatchJson;
    expect(demo.teamA.players).toHaveLength(11);
    expect(demo.teamB.players).toHaveLength(11);
    const ids = [...demo.teamA.players, ...demo.teamB.players].map((p) => p.id);
    expect(new Set(ids).size).toBe(22);
  });
});

describe("GET /api/matches/:id", () => {
  it("200 { match, scoreboard } for the demo match", async () => {
    const { status, body } = await getJson<{ match: { id: string }; scoreboard: unknown }>(
      "/api/matches/demo",
    );
    expect(status).toBe(200);
    expect(body.match.id).toBe("demo");
    expect(body.scoreboard).toMatchObject({
      innings: expect.any(Number),
      overs: expect.any(String),
    });
  });

  it.each(["no-such-match", "bad%20id"])("404 not_found for %s", async (id) => {
    const { status, body } = await getJson(`/api/matches/${id}`);
    expect(status).toBe(404);
    expectError(body, "not_found");
  });
});

describe("GET /api/matches/:id/balls", () => {
  it("200 { balls: [...] }, with since defaulting to 0", async () => {
    const { status, body } = await getJson<{ balls: Array<{ type: string; seq: number }> }>(
      "/api/matches/demo/balls",
    );
    expect(status).toBe(200);
    expect(Array.isArray(body.balls)).toBe(true);
    const seqs = body.balls.map((ball) => ball.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(body.balls.every((ball) => ball.type === "ball")).toBe(true);
  });

  it("returns only balls after since", async () => {
    const { body } = await getJson<{ balls: Array<{ seq: number }> }>(
      "/api/matches/demo/balls?since=1000000",
    );
    expect(body.balls).toEqual([]);
  });

  it.each(["abc", "-1", "1.5"])("400 validation_error for since=%s", async (since) => {
    const { status, body } = await getJson(`/api/matches/demo/balls?since=${since}`);
    expect(status).toBe(400);
    expectError(body, "validation_error");
  });

  it("404 not_found for an unknown match", async () => {
    const { status, body } = await getJson("/api/matches/no-such-match/balls");
    expect(status).toBe(404);
    expectError(body, "not_found");
  });
});
