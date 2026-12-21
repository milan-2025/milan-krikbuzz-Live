import type { z } from "zod";
import { AppError } from "./errors";

/** Reads a JSON body and validates it. Bad JSON or a bad shape → 400 validation_error. */
export async function readJson<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new AppError("validation_error", "The request body must be valid JSON.");
  }
  return schema.parse(body);
}

/**
 * The caller's IP. In production Caddy sets X-Forwarded-For (and drops values sent by clients),
 * so the first entry is the real client.
 */
export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || req.headers.get("x-real-ip") || "unknown";
}
