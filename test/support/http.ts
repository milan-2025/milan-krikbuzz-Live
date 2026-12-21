import { randomUUID } from "node:crypto";
import { inject } from "vitest";

export function baseUrl(): string {
  return inject("baseUrl");
}

/** A second app copy (cross-copy tests), or "" when there is none. */
export function baseUrlB(): string {
  return inject("baseUrlB");
}

export interface JsonResponse<T = unknown> {
  status: number;
  body: T;
  res: Response;
}

interface RequestOptions {
  token?: string;
  /** Sent as X-Forwarded-For, so each test gets its own rate-limit bucket. */
  ip?: string;
}

function headers({ token, ip }: RequestOptions, json: boolean): Record<string, string> {
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(ip ? { "X-Forwarded-For": ip } : {}),
  };
}

async function parse<T>(res: Response): Promise<JsonResponse<T>> {
  return { status: res.status, body: (await res.json()) as T, res };
}

export async function getJson<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<JsonResponse<T>> {
  return parse<T>(await fetch(`${baseUrl()}${path}`, { headers: headers(options, false) }));
}

/** `body` is sent as-is when it is a string (to test bad JSON), otherwise as JSON. */
export async function postJson<T = unknown>(
  path: string,
  body: unknown,
  options: RequestOptions = {},
): Promise<JsonResponse<T>> {
  return parse<T>(
    await fetch(`${baseUrl()}${path}`, {
      method: "POST",
      headers: headers(options, true),
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

export function uniqueEmail(prefix = "fan"): string {
  return `${prefix}-${randomUUID().slice(0, 8)}@test.local`;
}

export function uniqueIp(): string {
  const n = () => Math.floor(Math.random() * 254) + 1;
  return `10.${n()}.${n()}.${n()}`;
}

/**
 * Signs in as an ADMIN_EMAILS account of the test server (creating it on first use). It is not
 * admin@test.local, which the auth tests sign up themselves and expect to be new.
 */
export async function adminToken(): Promise<string> {
  const credentials = { email: "sim-admin@test.local", password: "secret123", name: "Admin" };
  const signup = await postJson<{ token?: string }>("/api/auth/signup", credentials, {
    ip: uniqueIp(),
  });
  if (signup.status === 201 && signup.body.token) return signup.body.token;
  const login = await postJson<{ token: string }>("/api/auth/login", credentials, {
    ip: uniqueIp(),
  });
  if (login.status !== 200) throw new Error(`admin login failed: ${login.status}`);
  return login.body.token;
}

export async function fanToken(): Promise<string> {
  const { body } = await postJson<{ token: string }>(
    "/api/auth/signup",
    { email: uniqueEmail(), password: "secret123", name: "Fan" },
    { ip: uniqueIp() },
  );
  return body.token;
}
