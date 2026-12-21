import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { authErrorView, validateAuth } from "./auth-form";

const empty = { name: "", email: "", password: "" };

describe("validateAuth", () => {
  it("asks for every join field in plain words", () => {
    expect(validateAuth("join", empty)).toEqual({
      name: "Please enter your name.",
      email: "Please enter a valid email address.",
      password: "Password must be at least 8 characters.",
    });
  });

  it("sign in needs only email and password, and any password length", () => {
    expect(validateAuth("signin", { ...empty, email: "fan@example.com", password: "x" })).toEqual(
      {},
    );
    expect(validateAuth("signin", { ...empty, email: "nope" })).toEqual({
      email: "Please enter a valid email address.",
      password: "Please enter your password.",
    });
  });

  it("passes a good join form", () => {
    expect(
      validateAuth("join", { name: "Asha", email: " Fan@Example.com ", password: "long-enough" }),
    ).toEqual({});
  });
});

describe("authErrorView", () => {
  it("duplicate email: under the email field, with 'Sign in instead'", () => {
    expect(authErrorView(new ApiError(409, "email_taken", "x"), "join")).toEqual({
      field: "email",
      message: "This email already has an account.",
      switchTo: "signin",
    });
  });

  it("wrong password: one message, never says which part was wrong", () => {
    const view = authErrorView(new ApiError(401, "invalid_credentials", "x"), "signin");
    expect(view.message).toBe("Wrong email or password. Please try again.");
    expect(view.field).toBeUndefined();
  });

  it("rate limited: says how long to wait", () => {
    expect(authErrorView(new ApiError(429, "rate_limited", "x", 42), "signin").message).toBe(
      "Too many tries. Please wait 42 seconds and try again.",
    );
  });

  it("server validation goes under its field", () => {
    expect(
      authErrorView(new ApiError(400, "validation_error", "name: Please enter your name."), "join"),
    ).toEqual({ field: "name", message: "Please enter your name." });
  });

  it("network trouble and 5xx read as plain words, never codes", () => {
    const offline = new ApiError(
      0,
      "network_error",
      "Can't reach the server. Check your connection.",
    );
    expect(authErrorView(offline, "join").message).toBe(offline.message);
    const view = authErrorView(new ApiError(500, "internal_error", "boom"), "join");
    expect(view.message).not.toMatch(/internal_error|500|boom/);
  });
});
