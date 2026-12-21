import { describe, expect, it } from "vitest";
import { getJson } from "../support/http";

describe("GET /api/health", () => {
  it("returns 200 { status: 'ok' } as JSON", async () => {
    const { status, body, res } = await getJson("/api/health");
    expect(status).toBe(200);
    expect(body).toEqual({ status: "ok" });
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  it("is never cached", async () => {
    const { res } = await getJson("/api/health");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
});

describe("unknown API route", () => {
  it("returns 404 with the standard error shape", async () => {
    const { status, body } = await getJson("/api/does-not-exist");
    expect(status).toBe(404);
    expect(body).toEqual({
      error: { code: "not_found", message: expect.any(String) },
    });
  });
});
