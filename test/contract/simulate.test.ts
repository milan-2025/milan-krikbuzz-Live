import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminToken, fanToken, getJson, postJson } from "../support/http";

interface SimulateBody {
  ok: true;
  ball?: { type: string; seq: number; runsBat: number; isFour: boolean; isSix: boolean };
  state: {
    paused: boolean;
    intervalMs: number;
    cycle: number;
    innings: number;
    lastSeq: number;
    status: string;
  };
}

const expectError = (body: unknown, code: string) =>
  expect(body).toEqual({ error: { code, message: expect.any(String) } });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const lastSeq = async () => {
  const { body } = await getJson<{ balls: Array<{ seq: number }> }>("/api/matches/demo/balls");
  return body.balls.at(-1)?.seq ?? 0;
};

let admin: string;
const simulate = (body: unknown, token = admin, id = "demo") =>
  postJson<SimulateBody>(`/api/matches/${id}/simulate`, body, { token });

beforeAll(async () => {
  admin = await adminToken();
});

afterAll(async () => {
  await simulate({ action: "resume" });
  await simulate({ action: "speed", intervalMs: 2500 });
});

describe("POST /api/matches/:id/simulate — access", () => {
  it("401 unauthorized without a token", async () => {
    const { status, body } = await postJson("/api/matches/demo/simulate", { action: "next" });
    expect(status).toBe(401);
    expectError(body, "unauthorized");
  });

  it("403 forbidden for a fan", async () => {
    const { status, body } = await simulate({ action: "next" }, await fanToken());
    expect(status).toBe(403);
    expectError(body, "forbidden");
  });

  it("404 not_found for an unknown match", async () => {
    const { status, body } = await simulate({ action: "pause" }, admin, "no-such-match");
    expect(status).toBe(404);
    expectError(body, "not_found");
  });

  it.each([
    ["an unknown action", { action: "explode" }],
    ["speed above 3000", { action: "speed", intervalMs: 5000 }],
    [
      "an impossible outcome",
      { action: "next", outcome: { runsBat: 2, extras: { type: "wide", runs: 1 }, wicket: null } },
    ],
  ])("400 validation_error for %s", async (_label, body) => {
    const res = await simulate(body);
    expect(res.status).toBe(400);
    expectError(res.body, "validation_error");
  });
});

describe("POST /api/matches/:id/simulate — actions", () => {
  it("the simulator bowls on its own, at least one ball every 3 seconds", async () => {
    const before = await lastSeq();
    await expect.poll(lastSeq, { timeout: 6_500, interval: 250 }).toBeGreaterThan(before);
  });

  it("next: 200 { ok, ball, state } and the ball is served by /balls", async () => {
    const before = await lastSeq();
    const { status, body } = await simulate({ action: "next" });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      ball: { type: "ball", seq: expect.any(Number) },
      state: expect.any(Object),
    });
    expect(body.ball?.seq).toBeGreaterThan(before);
    const { body: balls } = await getJson<{ balls: Array<{ seq: number }> }>(
      `/api/matches/demo/balls?since=${(body.ball?.seq ?? 1) - 1}`,
    );
    expect(balls.balls[0]?.seq).toBe(body.ball?.seq);
  });

  it("next with a forced outcome", async () => {
    const { body } = await simulate({
      action: "next",
      outcome: { runsBat: 4, extras: { type: null, runs: 0 }, wicket: null },
    });
    expect(body.ball).toMatchObject({ runsBat: 4, isFour: true, isSix: false });
  });

  it("pause stops the auto loop and resume starts it again", async () => {
    const paused = await simulate({ action: "pause" });
    expect(paused.body.state.paused).toBe(true);
    await sleep(3_000); // a ball already being written may still land
    const frozen = await lastSeq();
    await sleep(3_000);
    expect(await lastSeq()).toBe(frozen);

    const resumed = await simulate({ action: "resume" });
    expect(resumed.body.state.paused).toBe(false);
    await expect.poll(lastSeq, { timeout: 6_500, interval: 250 }).toBeGreaterThan(frozen);
  });

  it("speed changes the interval", async () => {
    const { body } = await simulate({ action: "speed", intervalMs: 2000 });
    expect(body.state.intervalMs).toBe(2000);
  });

  it("reset starts a new cycle and seq keeps increasing", async () => {
    const before = (await simulate({ action: "pause" })).body.state;
    const { body } = await simulate({ action: "reset" });
    expect(body.state.cycle).toBe(before.cycle + 1);
    const next = await simulate({ action: "next" });
    expect(next.body.ball?.seq).toBeGreaterThan(before.lastSeq);
    await simulate({ action: "resume" });
  });
});
