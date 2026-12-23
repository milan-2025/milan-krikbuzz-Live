"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { api } from "@/client/api";
import {
  authErrorView,
  validateAuth,
  type AuthField,
  type AuthMode,
  type AuthValues,
  type FieldErrors,
} from "@/client/auth-form";
import { saveSession, sessionFrom, type Session } from "@/client/session";

const COPY: Record<AuthMode, { title: string; button: string; busy: string }> = {
  join: { title: "Join Krikbuzz Live, free", button: "Join free", busy: "Creating your account…" },
  signin: { title: "Welcome back", button: "Sign in", busy: "Signing you in…" },
};

/**
 * Create account / sign in (§10 Onboarding: name, email and password, a clear "Join free").
 * Errors show inline under the field they belong to; nothing is ever a raw code.
 */
export function AuthForm({
  initialMode = "join",
  reason,
  onSignedIn,
  onModeChange,
  autoFocus = true,
}: {
  initialMode?: AuthMode;
  /** Why we're asking, e.g. "Join free to guess the runs in each over." */
  reason?: string;
  onSignedIn: (session: Session) => void;
  /** The fan switched between joining and signing in. */
  onModeChange?: (mode: AuthMode) => void;
  autoFocus?: boolean;
}) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [values, setValues] = useState<AuthValues>({ name: "", email: "", password: "" });
  const [errors, setErrors] = useState<FieldErrors>({});
  /** "Sign in instead" right under the email that already has an account. */
  const [emailSwitch, setEmailSwitch] = useState(false);
  const [formError, setFormError] = useState<{ message: string; switchTo?: AuthMode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const id = useId();
  const copy = COPY[mode];

  const focusField = (field: AuthField) =>
    formRef.current?.querySelector<HTMLInputElement>(`[name="${field}"]`)?.focus();

  const switchMode = (next: AuthMode) => {
    setMode(next);
    onModeChange?.(next);
    setErrors({});
    setFormError(null);
    setEmailSwitch(false);
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found = validateAuth(mode, values);
    setErrors(found);
    setFormError(null);
    const first = (["name", "email", "password"] as const).find((f) => found[f]);
    if (first) {
      focusField(first);
      return;
    }

    setBusy(true);
    try {
      const auth =
        mode === "join"
          ? await api.signup(values)
          : await api.login({ email: values.email, password: values.password });
      const session = sessionFrom(auth);
      if (!session) throw new Error("token without expiry");
      saveSession(session);
      onSignedIn(session);
    } catch (error) {
      const view = authErrorView(error, mode);
      if (view.field) {
        setErrors({ [view.field]: view.message });
        focusField(view.field);
      }
      setEmailSwitch(view.field === "email" && view.switchTo === "signin");
      setFormError(view.field ? null : { message: view.message, switchTo: view.switchTo });
    } finally {
      setBusy(false);
    }
  }

  const field = (name: AuthField) => ({
    id: `${id}-${name}`,
    name,
    value: values[name],
    onChange: (e: { target: { value: string } }) => {
      setValues((v) => ({ ...v, [name]: e.target.value }));
      if (errors[name]) setErrors((all) => ({ ...all, [name]: undefined }));
    },
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `${id}-${name}-error` : undefined,
    className: `mt-1.5 block min-h-12 w-full rounded-xl border bg-surface px-4 text-base text-ink placeholder:text-ink-muted ${
      errors[name] ? "border-wicket" : "border-line"
    }`,
  });

  return (
    <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
      <div>
        <h2 className="text-2xl font-extrabold tracking-tight">{copy.title}</h2>
        <p className="mt-1 text-ink-muted">
          {reason ?? "Predict each over, chat with fans and ask the AI. Watching stays free."}
        </p>
      </div>

      {mode === "join" && (
        <div>
          <label htmlFor={`${id}-name`} className="font-semibold">
            Your name
          </label>
          <input
            {...field("name")}
            type="text"
            autoComplete="nickname"
            maxLength={40}
            placeholder="What fans will see"
            autoFocus={autoFocus}
          />
          <FieldError id={`${id}-name-error`} message={errors.name} />
        </div>
      )}

      <div>
        <label htmlFor={`${id}-email`} className="font-semibold">
          Email
        </label>
        <input
          {...field("email")}
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={autoFocus && mode === "signin"}
        />
        <FieldError id={`${id}-email-error`} message={errors.email} />
        {emailSwitch && errors.email && (
          <button
            type="button"
            onClick={() => switchMode("signin")}
            className="min-h-12 text-sm font-bold text-brand-text underline"
          >
            Sign in instead
          </button>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between">
          <label htmlFor={`${id}-password`} className="font-semibold">
            Password
          </label>
          <button
            type="button"
            onClick={() => setShowPassword((s) => !s)}
            aria-pressed={showPassword}
            className="min-h-12 rounded-lg px-2 text-sm font-semibold text-brand-text"
          >
            {showPassword ? "Hide password" : "Show password"}
          </button>
        </div>
        <input
          {...field("password")}
          type={showPassword ? "text" : "password"}
          autoComplete={mode === "join" ? "new-password" : "current-password"}
          maxLength={72}
          placeholder={mode === "join" ? "At least 8 characters" : undefined}
        />
        <FieldError id={`${id}-password-error`} message={errors.password} />
      </div>

      {formError && (
        <div role="alert" className="rounded-xl bg-wicket/10 p-3 text-sm">
          <p className="font-semibold">{formError.message}</p>
          {formError.switchTo && (
            <button
              type="button"
              onClick={() => switchMode(formError.switchTo!)}
              className="mt-1 min-h-12 font-bold text-brand-text underline"
            >
              {formError.switchTo === "signin" ? "Sign in instead" : "New here? Join free"}
            </button>
          )}
        </div>
      )}

      <button type="submit" disabled={busy} className="btn btn-primary w-full text-lg">
        {busy ? copy.busy : copy.button}
      </button>

      <p className="text-center text-sm text-ink-muted">
        {mode === "join" ? "Already have an account?" : "New here?"}{" "}
        <button
          type="button"
          onClick={() => switchMode(mode === "join" ? "signin" : "join")}
          className="min-h-12 font-bold text-brand-text"
        >
          {mode === "join" ? "Sign in" : "Join free"}
        </button>
      </p>
    </form>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1.5 text-sm font-semibold text-wicket-text">
      {message}
    </p>
  );
}
