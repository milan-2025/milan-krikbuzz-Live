import { afterEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";

const globalState = globalThis as typeof globalThis & { __krikbuzzShuttingDown?: boolean };

describe("GET /api/health during shutdown", () => {
  afterEach(() => {
    globalState.__krikbuzzShuttingDown = undefined;
  });

  it("returns 200 while running", async () => {
    const res = await GET(new Request("http://localhost/api/health"), undefined);
    expect(res.status).toBe(200);
  });

  it("returns 503 once shutdown has started, so traffic drains", async () => {
    const { markShuttingDown } = await import("@/server/lib/lifecycle");
    markShuttingDown();
    const res = await GET(new Request("http://localhost/api/health"), undefined);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "shutting_down" });
  });
});
