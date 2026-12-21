import { describe, expect, it } from "vitest";
import { getJson } from "../support/http";

describe("GET /api/health/deep", () => {
  it("reports MongoDB and Redis as ok", async () => {
    const { status, body } = await getJson("/api/health/deep");
    expect(body).toEqual({ status: "ok", mongo: "ok", redis: "ok" });
    expect(status).toBe(200);
  });
});
