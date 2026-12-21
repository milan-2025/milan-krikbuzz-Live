import { ZodError } from "zod";

/** Every error code the API can return (architecture.md §6). Keep this list in one place. */
export const ERROR_STATUS = {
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
  /** Refused WebSocket upgrades: copy full, accept rate hit, or shutting down (§11.4). */
  service_unavailable: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export interface ErrorBody {
  error: { code: ErrorCode; message: string };
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  /** Seconds, sent as the `Retry-After` header (used with `rate_limited`). */
  readonly retryAfter?: number;

  constructor(code: ErrorCode, message: string, options: { retryAfter?: number } = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = ERROR_STATUS[code];
    this.retryAfter = options.retryAfter;
  }
}

function describeZodError(error: ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Invalid request.";
  const path = issue.path.join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

/** Turns any thrown value into the status, body and headers of the standard error response. */
export function toErrorResponse(error: unknown): {
  status: number;
  body: ErrorBody;
  headers: Record<string, string>;
} {
  if (error instanceof AppError) {
    const headers: Record<string, string> =
      error.retryAfter === undefined ? {} : { "Retry-After": String(Math.ceil(error.retryAfter)) };
    return {
      status: error.status,
      body: { error: { code: error.code, message: error.message } },
      headers,
    };
  }
  if (error instanceof ZodError) {
    return {
      status: ERROR_STATUS.validation_error,
      body: { error: { code: "validation_error", message: describeZodError(error) } },
      headers: {},
    };
  }
  return {
    status: ERROR_STATUS.internal_error,
    body: { error: { code: "internal_error", message: "Something went wrong. Please try again." } },
    headers: {},
  };
}
