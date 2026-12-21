import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError, ERROR_STATUS, toErrorResponse } from "./errors";

describe("toErrorResponse", () => {
  it("maps an AppError to its status and code", () => {
    const { status, body, headers } = toErrorResponse(new AppError("email_taken", "Taken."));
    expect(status).toBe(409);
    expect(body).toEqual({ error: { code: "email_taken", message: "Taken." } });
    expect(headers).toEqual({});
  });

  it("adds Retry-After in whole seconds for rate limits", () => {
    const { status, headers } = toErrorResponse(
      new AppError("rate_limited", "Slow down.", { retryAfter: 5.2 }),
    );
    expect(status).toBe(429);
    expect(headers).toEqual({ "Retry-After": "6" });
  });

  it("maps a ZodError to 400 validation_error with the field name", () => {
    const result = z.object({ email: z.email() }).safeParse({ email: "nope" });
    expect(result.success).toBe(false);
    const { status, body } = toErrorResponse(result.error);
    expect(status).toBe(400);
    expect(body.error.code).toBe("validation_error");
    expect(body.error.message).toMatch(/^email: /);
  });

  it("hides the details of unknown errors", () => {
    const { status, body } = toErrorResponse(new Error("secret stack detail"));
    expect(status).toBe(500);
    expect(body.error.code).toBe("internal_error");
    expect(body.error.message).not.toContain("secret");
  });

  it("uses the exact status codes from the contract", () => {
    expect(ERROR_STATUS).toEqual({
      validation_error: 400,
      unauthorized: 401,
      invalid_credentials: 401,
      forbidden: 403,
      not_found: 404,
      email_taken: 409,
      already_predicted: 409,
      message_blocked: 422,
      prediction_locked: 423,
      rate_limited: 429,
      internal_error: 500,
      service_unavailable: 503,
    });
  });
});
