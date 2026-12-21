import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "./api";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

describe("api client", () => {
  it("GETs same-origin paths and unwraps the contract's response shapes", async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url) === "/api/matches") return json(200, { matches: [{ id: "demo" }] });
      return json(200, { balls: [{ type: "ball", seq: 5 }] });
    });
    const api = createApiClient({ fetchImpl });
    expect(await api.matches()).toEqual([{ id: "demo" }]);
    expect(await api.ballsSince("demo", 4)).toEqual([{ type: "ball", seq: 5 }]);
    expect(String(fetchImpl.mock.calls[1]![0])).toBe("/api/matches/demo/balls?since=4");
  });

  it("sends the bearer token and a JSON body", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json(201, { ok: true }));
    const api = createApiClient({ fetchImpl });
    await api.request("POST", "/api/x", { a: 1 }, { token: "jwt" });
    const init = fetchImpl.mock.calls[0]![1]!;
    expect(init.headers).toMatchObject({
      Authorization: "Bearer jwt",
      "Content-Type": "application/json",
    });
    expect(init.body).toBe('{"a":1}');
  });

  it("turns the error shape into ApiError with code, message and Retry-After", async () => {
    const fetchImpl = vi.fn(async () =>
      json(429, { error: { code: "rate_limited", message: "Slow down." } }, { "Retry-After": "6" }),
    );
    const error = await createApiClient({ fetchImpl })
      .request("POST", "/api/x")
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 429, code: "rate_limited", message: "Slow down." });
    expect((error as ApiError).retryAfter).toBe(6);
    expect((error as ApiError).retryable).toBe(false);
  });

  it("a non-JSON error page still becomes a friendly ApiError", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>bad gateway</html>", { status: 502 }));
    const error = (await createApiClient({ fetchImpl })
      .matches()
      .catch((e: unknown) => e)) as ApiError;
    expect(error).toMatchObject({ status: 502, code: "internal_error" });
    expect(error.retryable).toBe(true);
  });

  it("network failures and timeouts are ApiErrors with status 0", async () => {
    const down = createApiClient({
      fetchImpl: async () => {
        throw new TypeError("fetch failed");
      },
    });
    expect(await down.matches().catch((e: unknown) => e)).toMatchObject({
      status: 0,
      code: "network_error",
    });

    const slow = createApiClient({
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError"))),
        ),
    });
    const error = (await slow.matches({ timeoutMs: 20 }).catch((e: unknown) => e)) as ApiError;
    expect(error).toMatchObject({ status: 0, code: "timeout" });
    expect(error.retryable).toBe(true);
  });
});
