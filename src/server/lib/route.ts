import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { toErrorResponse } from "./errors";
import { logger } from "./logger";

type RouteHandler<C> = (req: Request, context: C) => Promise<Response> | Response;

/**
 * Wraps a route handler so every failure becomes the standard error shape (§6).
 * Unknown errors are logged with a request id and returned as `500 internal_error`,
 * never with a stack trace.
 */
export function route<C = unknown>(handler: RouteHandler<C>): RouteHandler<C> {
  return async (req, context) => {
    try {
      return await handler(req, context);
    } catch (error) {
      const { status, body, headers } = toErrorResponse(error);
      if (status >= 500) {
        const requestId = req.headers.get("x-request-id") ?? randomUUID();
        logger.error(
          { err: error, requestId, method: req.method, url: req.url },
          "route handler failed",
        );
      }
      return NextResponse.json(body, { status, headers });
    }
  };
}
