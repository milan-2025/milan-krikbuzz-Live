import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PublicPrediction, ServerMessage } from "@/shared/types";
import { adminToken, baseUrl, fanToken, postJson } from "../support/http";
import { TestSocket } from "../support/ws-client";

type ErrorBody = { error: { code: string; message: string } };
type Predictions = Extract<ServerMessage, { type: "predictions" }>;

let admin: string;
const sockets: TestSocket[] = [];

const simulate = (body: unknown) =>
  postJson("/api/matches/demo/simulate", body, { token: admin }).then((r) => {
    expect(r.status).toBe(200);
    return r;
  });
const predict = (body: unknown, token?: string, id = "demo") =>
  postJson<{ prediction: PublicPrediction } & ErrorBody>(`/api/matches/${id}/predictions`, body, {
    token,
  });
const isWindow =
  (innings: number, over: number, state: Predictions["state"]) =>
  (m: ServerMessage): m is Predictions =>
    m.type === "predictions" && m.innings === innings && m.over === over && m.state === state;

beforeAll(async () => {
  admin = await adminToken();
  await simulate({ action: "pause" });
});

afterAll(async () => {
  await simulate({ action: "resume" });
});

/** A copy may route a prediction with a match up to 1s old (requireRecentMatch). */
const MATCH_CACHE_MS = 1_000;

beforeEach(async () => {
  // A fresh cycle: no balls yet, every over of innings 1 is open.
  await simulate({ action: "reset" });
  await new Promise((resolve) => setTimeout(resolve, MATCH_CACHE_MS + 100));
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.close();
});

describe("POST /api/matches/:id/predictions (§6, §8 M4)", () => {
  it("201 with the prediction, for an over that has not started", async () => {
    const fan = await fanToken();
    const { status, body } = await predict({ innings: 1, over: 2, bucket: "6-10" }, fan);
    expect(status).toBe(201);
    expect(body.prediction).toMatchObject({
      matchId: "demo",
      innings: 1,
      over: 2,
      bucket: "6-10",
      status: "open",
      points: null,
    });
    expect(typeof body.prediction.userId).toBe("string");
    expect(Number.isInteger(body.prediction.cycle)).toBe(true);
    expect(Date.parse(body.prediction.createdAt)).not.toBeNaN();
  });

  it("409 already_predicted for a second guess on the same over", async () => {
    const fan = await fanToken();
    expect((await predict({ innings: 1, over: 3, bucket: "0-5" }, fan)).status).toBe(201);
    const { status, body } = await predict({ innings: 1, over: 3, bucket: "11+" }, fan);
    expect(status).toBe(409);
    expect(body.error.code).toBe("already_predicted");
    // Another fan can still guess it.
    expect((await predict({ innings: 1, over: 3, bucket: "11+" }, await fanToken())).status).toBe(
      201,
    );
  });

  it("423 prediction_locked once the over's first ball is bowled, and for past overs", async () => {
    const fan = await fanToken();
    await simulate({ action: "next" }); // over 0 starts
    const started = await predict({ innings: 1, over: 0, bucket: "0-5" }, fan);
    expect(started.status).toBe(423);
    expect(started.body.error.code).toBe("prediction_locked");
    expect(started.body.error.message).toMatch(/Try the next one/);
    // Over 1 is still open.
    expect((await predict({ innings: 1, over: 1, bucket: "0-5" }, fan)).status).toBe(201);
  });

  it("400 for a bad bucket, a bad over or innings 2 before it opens", async () => {
    const fan = await fanToken();
    for (const body of [
      { innings: 1, over: 4, bucket: "7-9" },
      { innings: 1, over: 20, bucket: "0-5" },
      { innings: 3, over: 1, bucket: "0-5" },
      { innings: 1, over: 1.5, bucket: "0-5" },
      { innings: 2, over: 0, bucket: "0-5" },
      "{not json",
    ]) {
      const { status, body: error } = await predict(body, fan);
      expect(status, JSON.stringify(body)).toBe(400);
      expect(error.error.code).toBe("validation_error");
    }
  });

  it("401 without a token, 404 for an unknown match", async () => {
    const anonymous = await predict({ innings: 1, over: 5, bucket: "0-5" });
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.error.code).toBe("unauthorized");
    const missing = await predict({ innings: 1, over: 5, bucket: "0-5" }, await fanToken(), "nope");
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("not_found");
  });

  it("many fans at once: every one is answered 201", async () => {
    const fans = await Promise.all(Array.from({ length: 20 }, () => fanToken()));
    const results = await Promise.all(
      fans.map((token) => predict({ innings: 1, over: 6, bucket: "6-10" }, token)),
    );
    expect(results.map((r) => r.status)).toEqual(fans.map(() => 201));
  });
});

describe("predictions messages on /ws (§7)", () => {
  it("a new cycle opens over 0; its first ball locks it and opens over 1", async () => {
    const socket = await TestSocket.open(baseUrl(), { matchId: "demo" });
    sockets.push(socket);
    await simulate({ action: "reset" });
    await socket.waitFor(isWindow(1, 0, "open"));

    await simulate({ action: "next" });
    const locked = await socket.waitFor(isWindow(1, 0, "locked"));
    const opened = await socket.waitFor(isWindow(1, 1, "open"));
    expect(socket.messages.indexOf(locked)).toBeLessThan(socket.messages.indexOf(opened));
    // The ball goes out before the window message.
    const ballAt = socket.messages.findLastIndex((m) => m.type === "ball");
    expect(ballAt).toBeLessThan(socket.messages.indexOf(locked));
  });
});
