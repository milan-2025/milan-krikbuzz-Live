import { describe, expect, it } from "vitest";
import { AppError } from "./errors";
import { route } from "./route";

const req = () => new Request("http://localhost/api/test");

describe("route", () => {
  it("passes successful responses through", async () => {
    const handler = route(() => Response.json({ ok: true }, { status: 201 }));
    const res = await handler(req(), undefined);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("turns a thrown AppError into the standard error response", async () => {
    const handler = route(() => {
      throw new AppError("forbidden", "Admins only.");
    });
    const res = await handler(req(), undefined);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: "forbidden", message: "Admins only." } });
  });

  it("sends Retry-After on rate limits", async () => {
    const handler = route(async () => {
      throw new AppError("rate_limited", "Slow down.", { retryAfter: 6 });
    });
    const res = await handler(req(), undefined);
    expect(res.headers.get("retry-after")).toBe("6");
  });

  it("returns 500 internal_error for unexpected failures", async () => {
    const handler = route(() => {
      throw new TypeError("boom");
    });
    const res = await handler(req(), undefined);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: { code: "internal_error", message: expect.any(String) },
    });
  });
});
