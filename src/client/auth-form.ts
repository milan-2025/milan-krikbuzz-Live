import { loginSchema, signupSchema } from "@/shared/schemas";
import { ApiError } from "./api";

export type AuthMode = "join" | "signin";
export type AuthField = "name" | "email" | "password";
export type AuthValues = Record<AuthField, string>;
export type FieldErrors = Partial<Record<AuthField, string>>;

/** Checks the form with the same rules as the server, so most mistakes show before sending. */
export function validateAuth(mode: AuthMode, values: AuthValues): FieldErrors {
  const result =
    mode === "join"
      ? signupSchema.safeParse(values)
      : loginSchema.safeParse({ email: values.email, password: values.password });
  if (result.success) return {};
  const errors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (isField(field) && !errors[field]) errors[field] = issue.message;
  }
  return errors;
}

export interface AuthErrorView {
  /** Shown under this field; otherwise above the button. */
  field?: AuthField;
  message: string;
  /** Offer to switch forms ("Sign in instead"). */
  switchTo?: AuthMode;
}

/** Turns an API error into plain words in the right place (§10: no codes, errors inline). */
export function authErrorView(error: unknown, mode: AuthMode): AuthErrorView {
  if (!(error instanceof ApiError)) {
    return { message: "Something went wrong. Please try again." };
  }
  switch (error.code) {
    case "email_taken":
      return { field: "email", message: "This email already has an account.", switchTo: "signin" };
    case "invalid_credentials":
      return {
        message: "Wrong email or password. Please try again.",
        switchTo: mode === "signin" ? "join" : undefined,
      };
    case "rate_limited":
      return {
        message: `Too many tries. Please wait ${
          error.retryAfter ? `${error.retryAfter} seconds` : "a minute"
        } and try again.`,
      };
    case "validation_error": {
      // The server writes "field: message" in words meant for people.
      const match = /^(name|email|password): (.+)$/.exec(error.message);
      return match
        ? { field: match[1] as AuthField, message: match[2]! }
        : { message: error.message };
    }
  }
  if (error.status === 0) return { message: error.message };
  return { message: "Something went wrong on our side. Please try again." };
}

function isField(value: unknown): value is AuthField {
  return value === "name" || value === "email" || value === "password";
}
