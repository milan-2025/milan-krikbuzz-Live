import { describe, expect, it } from "vitest";
import { getJson, postJson, uniqueEmail, uniqueIp } from "../support/http";

interface AuthBody {
  token: string;
  user: { id: string; email: string; name: string; role: string };
}
interface ErrorBody {
  error: { code: string; message: string };
}

const expectError = (body: unknown, code: string) =>
  expect(body).toEqual({ error: { code, message: expect.any(String) } });

async function signup(overrides: Record<string, unknown> = {}) {
  const ip = uniqueIp();
  const body = { email: uniqueEmail(), password: "secret123", name: "Priya", ...overrides };
  const res = await postJson<AuthBody>("/api/auth/signup", body, { ip });
  return { ...res, input: body, ip };
}

describe("POST /api/auth/signup", () => {
  it("201 { token, user: { id, email, name, role } } and the role is fan", async () => {
    const { status, body, input } = await signup({
      email: uniqueEmail("Mixed.Case").toUpperCase(),
    });
    expect(status).toBe(201);
    expect(body).toEqual({
      token: expect.any(String),
      user: {
        id: expect.any(String),
        email: input.email.toLowerCase(),
        name: "Priya",
        role: "fan",
      },
    });
    expect(Object.keys(body.user).sort()).toEqual(["email", "id", "name", "role"]);
  });

  it("ignores a role sent in the body", async () => {
    const { status, body } = await signup({ role: "admin" });
    expect(status).toBe(201);
    expect(body.user.role).toBe("fan");
  });

  it("makes ADMIN_EMAILS accounts admin", async () => {
    const { status, body } = await signup({ email: "admin@test.local" });
    expect(status).toBe(201);
    expect(body.user.role).toBe("admin");
  });

  it("409 email_taken for an existing email, whatever its case", async () => {
    const first = await signup();
    const again = await postJson(
      "/api/auth/signup",
      { ...first.input, email: first.input.email.toUpperCase() },
      { ip: uniqueIp() },
    );
    expect(again.status).toBe(409);
    expectError(again.body, "email_taken");
  });

  it.each([
    ["a bad email", { email: "not-an-email" }],
    ["a short password", { password: "short" }],
    ["an empty name", { name: "   " }],
    ["a name over 40 chars", { name: "x".repeat(41) }],
    ["a missing field", { name: undefined }],
  ])("400 validation_error for %s", async (_label, overrides) => {
    const { status, body } = await signup(overrides);
    expect(status).toBe(400);
    expectError(body, "validation_error");
  });

  it("400 validation_error for a body that is not JSON", async () => {
    const { status, body } = await postJson("/api/auth/signup", "{nope", { ip: uniqueIp() });
    expect(status).toBe(400);
    expectError(body, "validation_error");
  });
});

describe("POST /api/auth/login", () => {
  it("200 { token, user } with the right password", async () => {
    const { input, body: created } = await signup();
    const { status, body } = await postJson<AuthBody>(
      "/api/auth/login",
      { email: input.email, password: input.password },
      { ip: uniqueIp() },
    );
    expect(status).toBe(200);
    expect(body).toEqual({ token: expect.any(String), user: created.user });
  });

  it("401 invalid_credentials for a wrong password or an unknown email", async () => {
    const { input } = await signup();
    const wrong = await postJson(
      "/api/auth/login",
      { email: input.email, password: "wrong-pass" },
      { ip: uniqueIp() },
    );
    expect(wrong.status).toBe(401);
    expectError(wrong.body, "invalid_credentials");

    const unknown = await postJson(
      "/api/auth/login",
      { email: uniqueEmail(), password: "secret123" },
      { ip: uniqueIp() },
    );
    expect(unknown.status).toBe(401);
    expectError(unknown.body, "invalid_credentials");
  });

  it("400 validation_error without a password", async () => {
    const { status, body } = await postJson(
      "/api/auth/login",
      { email: uniqueEmail() },
      { ip: uniqueIp() },
    );
    expect(status).toBe(400);
    expectError(body, "validation_error");
  });
});

describe("rate limit on sign-up and login (10 per minute per IP)", () => {
  it("the 11th login attempt from one IP → 429 rate_limited with Retry-After", async () => {
    const ip = uniqueIp();
    const attempt = () =>
      postJson<ErrorBody>(
        "/api/auth/login",
        { email: uniqueEmail(), password: "secret123" },
        { ip },
      );
    for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expectError(blocked.body, "rate_limited");
    expect(Number(blocked.res.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);

    const otherIp = await postJson(
      "/api/auth/login",
      { email: uniqueEmail(), password: "secret123" },
      { ip: uniqueIp() },
    );
    expect(otherIp.status).toBe(401);
  });
});

describe("GET /api/auth/me (token check)", () => {
  it("returns the user for a valid token", async () => {
    const { body } = await signup();
    const me = await getJson("/api/auth/me", { token: body.token });
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ user: body.user });
  });

  it("401 unauthorized without a token or with a bad one", async () => {
    const none = await getJson("/api/auth/me");
    expect(none.status).toBe(401);
    expectError(none.body, "unauthorized");
    const bad = await getJson("/api/auth/me", { token: "garbage" });
    expect(bad.status).toBe(401);
    expectError(bad.body, "unauthorized");
  });
});
