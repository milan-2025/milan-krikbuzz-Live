import { describe, expect, it } from "vitest";
import { baseUrl, baseUrlB, fanToken, getJson, postJson } from "../support/http";

/** GET /internal/metrics (§11 "Observability"): for this server and its private network only. */

interface Report {
  sockets: { connected: number };
  broadcastMs: { ballDelivery: { count: number; p95: number } | null };
  eventLoopLagMs: { p99: number };
  memory: { heapUsedPercent: number };
  ai: Record<string, { calls: number; answeredByAi: number }>;
  jobs: Record<string, { done: number }>;
}

describe("/internal", () => {
  it("is a plain 404 for anyone coming through the public proxy", async () => {
    const outside = await getJson("/internal/metrics", { ip: "8.8.8.8" });
    expect(outside.status).toBe(404);
    expect(outside.body).toEqual({ error: { code: "not_found", message: expect.any(String) } });
  });

  // Against a deployed server these requests come through Caddy, so only the 404 above applies.
  const local = !process.env.TEST_BASE_URL;

  it.runIf(local)("404s other internal paths and methods", async () => {
    expect((await getJson("/internal")).status).toBe(404);
    expect((await getJson("/internal/other")).status).toBe(404);
    expect((await getJson("/internal/constructor")).status).toBe(404);
    expect((await postJson("/internal/metrics", {})).status).toBe(404);
  });

  it.runIf(local)("tells the deploy script that only the demo match is live", async () => {
    const { status, body } = await getJson("/internal/deploy-check");
    expect(status).toBe(200);
    expect(body).toEqual({ liveMatches: [] });
    expect((await getJson("/internal/deploy-check", { ip: "8.8.8.8" })).status).toBe(404);
  });

  it.runIf(local)("counts sockets, ball delivery and AI use, and holds no secrets", async () => {
    const metrics = () => getJson<Report>("/internal/metrics");
    const asked = (r: Report) => r.ai.ask?.answeredByAi ?? 0;
    const before = (await metrics()).body;

    const socket = new WebSocket(`${baseUrl().replace("http", "ws")}/ws?matchId=demo&since=0`);
    try {
      await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
      });
      // The Ask route is bundled apart from server.ts: its numbers must still show up here.
      await postJson(
        "/api/matches/demo/ask",
        { question: "What's the score?" },
        { token: await fanToken() },
      );

      await expect
        .poll(async () => (await metrics()).body.broadcastMs.ballDelivery?.count ?? 0, {
          timeout: 15_000,
          interval: 500,
        })
        .toBeGreaterThan(0);
      const { status, body } = await metrics();
      expect(status).toBe(200);
      expect(body.sockets.connected).toBeGreaterThanOrEqual(1);
      // §12 point 5: a ball reaches fans in under a second.
      expect(body.broadcastMs.ballDelivery!.p95).toBeLessThan(1000);
      expect(asked(body)).toBe(asked(before) + 1);
      // Commentary is written by the copy that bowls the balls, which may be either one.
      const other = (await (await fetch(`${baseUrlB()}/internal/metrics`)).json()) as Report;
      const lines = [body, other].map((r) => r.jobs.commentary?.done ?? 0);
      expect(lines[0]! + lines[1]!).toBeGreaterThan(0);
      expect(JSON.stringify(body)).not.toMatch(/mongodb:|redis:|secret|@/i);
    } finally {
      socket.close();
    }
  });
});
