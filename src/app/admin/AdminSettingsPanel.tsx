"use client";

import { useEffect, useState } from "react";
import type { AdminSettings } from "@/shared/types";
import { api, ApiError } from "@/client/api";
import { useAuth } from "@/components/auth/AuthProvider";

type Load =
  | { state: "loading" }
  | { state: "ready"; settings: AdminSettings }
  | { state: "error"; message: string };

/** The settings card. Signed out: a sign-in button. A fan: "admins only". */
export function AdminSettingsPanel() {
  const { session, requireSignIn } = useAuth();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const token = session?.token;
  const isAdmin = session?.user.role === "admin";

  useEffect(() => {
    if (!token || !isAdmin) return;
    const controller = new AbortController();
    api
      .adminSettings({ token, signal: controller.signal })
      .then((settings) => setLoad({ state: "ready", settings }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({
          state: "error",
          message: error instanceof ApiError ? error.message : "Couldn't load the settings.",
        });
      });
    return () => controller.abort();
  }, [token, isAdmin, attempt]);

  if (session === undefined) return <p className="mt-6 text-ink-muted">Loading…</p>;
  if (session === null) {
    return (
      <div className="card mt-6 p-5">
        <p>Sign in with an admin account to change settings.</p>
        <button
          type="button"
          className="btn btn-primary mt-4"
          onClick={() => requireSignIn({ mode: "signin" })}
        >
          Sign in
        </button>
      </div>
    );
  }
  if (!isAdmin) {
    return (
      <div className="card mt-6 p-5">
        <p className="font-bold">Only admins can see this page.</p>
        <p className="mt-1 text-ink-muted">You&apos;re signed in as {session.user.email}.</p>
      </div>
    );
  }
  if (load.state === "loading") return <p className="mt-6 text-ink-muted">Loading settings…</p>;
  if (load.state === "error") {
    return (
      <div className="card mt-6 p-5" role="alert">
        <p>{load.message}</p>
        <button
          type="button"
          className="btn btn-secondary mt-4"
          onClick={() => {
            setLoad({ state: "loading" });
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  const on = load.settings.aiCommentary;
  const toggle = async () => {
    if (!token) return;
    setSaving(true);
    setProblem(null);
    try {
      const settings = await api.updateAdminSettings({ aiCommentary: !on }, { token });
      setLoad({ state: "ready", settings });
    } catch (error) {
      setProblem(error instanceof ApiError ? error.message : "Couldn't save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card mt-6 p-5" aria-labelledby="ai-commentary-label">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="ai-commentary-label" className="text-lg font-bold">
            🤖 AI commentary
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            {on
              ? "On: the AI writes a line for every ball while somebody is watching, up to a daily limit. Then fans see the built-in lines."
              : "Off: fans see the built-in commentary lines. No AI calls for commentary."}
          </p>
          <p className="mt-2 text-sm text-ink-muted">
            Chat moderation and Ask AI are not affected. Applies to every match straight away.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby="ai-commentary-label"
          disabled={saving}
          onClick={toggle}
          className={`relative mt-1 h-8 w-14 shrink-0 rounded-full transition-colors disabled:opacity-60 ${
            on ? "bg-brand" : "bg-line"
          }`}
        >
          <span
            aria-hidden="true"
            className={`absolute top-1 left-1 size-6 rounded-full bg-white shadow-card transition-transform ${
              on ? "translate-x-6" : ""
            }`}
          />
        </button>
      </div>
      <p className="mt-3 text-sm font-bold">{saving ? "Saving…" : on ? "On" : "Off"}</p>
      {problem && (
        <p className="mt-2 text-sm text-wicket-text" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}
