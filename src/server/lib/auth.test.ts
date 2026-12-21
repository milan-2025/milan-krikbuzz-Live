import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import {
  getUser,
  hashPassword,
  requireRole,
  requireUser,
  signToken,
  verifyPassword,
  verifyToken,
} from "./auth";
import { AppError } from "./errors";

const fan = { id: "64b000000000000000000001", role: "fan" as const, name: "Priya" };
const admin = { ...fan, role: "admin" as const };
const withToken = (token?: string) =>
  new Request(
    "http://localhost/api/x",
    token ? { headers: { Authorization: `Bearer ${token}` } } : {},
  );
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof AppError ? `${error.status} ${error.code}` : "other";
  }
  return "none";
};

describe("passwords", () => {
  it("hashes with bcrypt and verifies", async () => {
    const hash = await hashPassword("secret123");
    expect(hash).toMatch(/^\$2[aby]\$10\$/);
    expect(await verifyPassword("secret123", hash)).toBe(true);
    expect(await verifyPassword("wrong-one", hash)).toBe(false);
  });

  it("returns false for an unknown user (no hash)", async () => {
    expect(await verifyPassword("anything", null)).toBe(false);
  });
});

describe("tokens", () => {
  it("round-trips { sub, role, name } with HS256 and a 7-day expiry", () => {
    const token = signToken(fan);
    expect(verifyToken(token)).toEqual(fan);
    const decoded = jwt.decode(token, { complete: true });
    expect(decoded?.header.alg).toBe("HS256");
    const payload = decoded?.payload as { exp: number; iat: number; sub: string };
    expect(payload.sub).toBe(fan.id);
    expect(payload.exp - payload.iat).toBe(7 * 24 * 60 * 60);
  });

  it("rejects tampered, foreign, expired and unsigned tokens", () => {
    const token = signToken(fan);
    expect(verifyToken(`${token.slice(0, -2)}xx`)).toBeNull();
    expect(
      verifyToken(
        jwt.sign({ role: "admin", name: "x" }, "another-secret-another-secret-xx", {
          subject: "1",
        }),
      ),
    ).toBeNull();
    expect(
      verifyToken(
        jwt.sign({ role: "fan", name: "x" }, process.env.JWT_SECRET as string, {
          subject: "1",
          expiresIn: -10,
        }),
      ),
    ).toBeNull();
    expect(
      verifyToken(jwt.sign({ role: "admin", name: "x", sub: "1" }, "", { algorithm: "none" })),
    ).toBeNull();
    expect(verifyToken("not-a-token")).toBeNull();
  });

  it("rejects a validly signed token with an unknown role", () => {
    const token = jwt.sign({ role: "superuser", name: "x" }, process.env.JWT_SECRET as string, {
      subject: "1",
    });
    expect(verifyToken(token)).toBeNull();
  });
});

describe("requireUser / requireRole", () => {
  it("reads the Bearer token", () => {
    expect(getUser(withToken(signToken(fan)))).toEqual(fan);
    expect(getUser(withToken())).toBeNull();
    expect(
      getUser(new Request("http://x", { headers: { Authorization: "Basic abc" } })),
    ).toBeNull();
  });

  it("401 without a valid token", () => {
    expect(codeOf(() => requireUser(withToken()))).toBe("401 unauthorized");
    expect(codeOf(() => requireUser(withToken("garbage")))).toBe("401 unauthorized");
  });

  it("403 for a fan on an admin-only route, ok for an admin", () => {
    expect(codeOf(() => requireRole(withToken(signToken(fan)), "admin"))).toBe("403 forbidden");
    expect(requireRole(withToken(signToken(admin)), "admin")).toEqual(admin);
    expect(codeOf(() => requireRole(withToken(), "admin"))).toBe("401 unauthorized");
  });
});
