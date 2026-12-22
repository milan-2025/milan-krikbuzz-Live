import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminToken, baseUrl, fanToken, getJson, postJson } from "../support/http";

type Body = { settings: { aiCommentary: boolean } };
const expectError = (body: unknown, code: string) =>
  expect(body).toEqual({ error: { code, message: expect.any(String) } });

let admin: string;
beforeAll(async () => {
  admin = await adminToken();
});
afterAll(async () => {
  await postJson("/api/admin/settings", { aiCommentary: true }, { token: admin });
});

describe("/api/admin/settings (decision 8)", () => {
  it("401 without a token, 403 for a fan, for both GET and POST", async () => {
    expect((await getJson("/api/admin/settings")).status).toBe(401);
    expect((await postJson("/api/admin/settings", { aiCommentary: false })).status).toBe(401);
    const fan = await fanToken();
    const get = await getJson("/api/admin/settings", { token: fan });
    const post = await postJson("/api/admin/settings", { aiCommentary: false }, { token: fan });
    expect([get.status, post.status]).toEqual([403, 403]);
    expectError(post.body, "forbidden");
  });

  it("turns AI commentary off and on", async () => {
    const off = await postJson<Body>(
      "/api/admin/settings",
      { aiCommentary: false },
      { token: admin },
    );
    expect(off).toMatchObject({ status: 200, body: { settings: { aiCommentary: false } } });
    expect((await getJson<Body>("/api/admin/settings", { token: admin })).body).toEqual({
      settings: { aiCommentary: false },
    });
    const on = await postJson<Body>(
      "/api/admin/settings",
      { aiCommentary: true },
      { token: admin },
    );
    expect(on.body).toEqual({ settings: { aiCommentary: true } });
  });

  it("400 validation_error for a bad body", async () => {
    for (const body of [{}, { aiCommentary: "off" }, { aiCommentary: true, extra: 1 }]) {
      const { status, body: error } = await postJson("/api/admin/settings", body, { token: admin });
      expect(status).toBe(400);
      expectError(error, "validation_error");
    }
  });

  it("the /admin page renders for anyone; the API decides who may change settings", async () => {
    const res = await fetch(`${baseUrl()}/admin`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Admin settings");
  });
});
