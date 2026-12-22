import { describe, expect, it } from "vitest";
import { postJson, uniqueIp } from "../support/http";

const subscription = (n: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/contract-${n}-${Date.now()}`,
  expirationTime: null,
  keys: {
    p256dh:
      "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
    auth: "tBHItJI5svbpez7KI4CCXg",
  },
});

/** POST /api/push/subscribe (§6, extra). */
describe("POST /api/push/subscribe", () => {
  it("saves a subscription for a match: 201 { ok: true }", async () => {
    const res = await postJson(
      "/api/push/subscribe",
      {
        matchId: "demo",
        subscription: subscription("a"),
      },
      { ip: uniqueIp() },
    );
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });
  });

  it("refuses a body that is not a push subscription, or another site's address", async () => {
    const bad = await postJson(
      "/api/push/subscribe",
      { matchId: "demo", subscription: {} },
      { ip: uniqueIp() },
    );
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ error: { code: "validation_error" } });

    const elsewhere = await postJson(
      "/api/push/subscribe",
      {
        matchId: "demo",
        subscription: {
          ...subscription("b"),
          endpoint: "https://169.254.169.254/latest/meta-data",
        },
      },
      { ip: uniqueIp() },
    );
    expect(elsewhere.status).toBe(400);
  });

  it("404 for an unknown match", async () => {
    const res = await postJson(
      "/api/push/subscribe",
      {
        matchId: "no-such-match",
        subscription: subscription("c"),
      },
      { ip: uniqueIp() },
    );
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: { code: "not_found" } });
  });
});
