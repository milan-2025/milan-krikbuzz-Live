"use client";

import { useEffect, useState } from "react";
import {
  alertState,
  currentDevice,
  PushProblem,
  pushSupport,
  turnOffAlerts,
  turnOnAlerts,
  type PushSupport,
} from "@/client/push";
import { useAuth } from "./auth/AuthProvider";

type View =
  | { kind: "checking" }
  | { kind: "unavailable"; support: Exclude<PushSupport, "ready"> }
  | { kind: "off" | "on" | "busy" | "denied" }
  | { kind: "error"; message: string };

const NOTES: Record<Exclude<PushSupport, "ready">, string> = {
  ios_install:
    "On iPhone, alerts work once Krikbuzz is on your home screen: tap Share, then Add to Home Screen, and open it from there (iOS 16.4 or later).",
  unsupported: "This browser can't show alerts. Try Chrome, Edge, Firefox or Safari.",
  dev: "Alerts work in the installed app build (pnpm preview), not in dev mode.",
  no_key: "Alerts aren't set up on this server yet.",
};

/**
 * "🔔 Tell me when a wicket falls" (§13.11 Extra 1). Permission is asked only after a tap.
 * Shown on the match page, and as "Notify me" on Home (decision 3).
 */
export function WicketAlertButton({
  matchId,
  matchName,
  label = "Tell me when a wicket falls",
  offline = false,
  className = "",
}: {
  matchId: string;
  /** e.g. "Monsoon Kings v Desert Hawks", for the "alerts on" line. */
  matchName: string;
  label?: string;
  offline?: boolean;
  className?: string;
}) {
  const { session } = useAuth();
  const [view, setView] = useState<View>({ kind: "checking" });

  useEffect(() => {
    let current = true;
    void Promise.resolve()
      .then(async (): Promise<View> => {
        const device = currentDevice();
        const support = pushSupport(device);
        if (support !== "ready") return { kind: "unavailable", support };
        const state = await alertState(matchId, device.publicKey);
        return { kind: state === "on" ? "on" : state === "denied" ? "denied" : "off" };
      })
      .catch((): View => ({ kind: "off" }))
      .then((next) => {
        if (current) setView(next);
      });
    return () => {
      current = false;
    };
  }, [matchId]);

  async function turnOn() {
    const key = currentDevice().publicKey;
    setView({ kind: "busy" });
    try {
      await turnOnAlerts(matchId, key, session?.token);
      setView({ kind: "on" });
    } catch (error) {
      if (error instanceof PushProblem && error.kind === "denied") setView({ kind: "denied" });
      else
        setView({
          kind: "error",
          message:
            error instanceof PushProblem
              ? error.message
              : "Couldn't turn on alerts. Please try again.",
        });
    }
  }

  async function turnOff() {
    setView({ kind: "busy" });
    try {
      await turnOffAlerts();
      setView({ kind: "off" });
    } catch {
      setView({ kind: "error", message: "Couldn't turn alerts off. Please try again." });
    }
  }

  const on = view.kind === "on";
  const unavailable = view.kind === "unavailable";
  const note =
    view.kind === "unavailable"
      ? NOTES[view.support]
      : view.kind === "on"
        ? `You'll get an alert when a wicket falls in ${matchName}.`
        : view.kind === "denied"
          ? "Notifications are blocked. Allow them for this site in your browser settings."
          : view.kind === "error"
            ? view.message
            : offline
              ? "You're offline. You can turn alerts on when you're back online."
              : "";

  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-2">
        {on ? (
          <>
            <span className="inline-flex min-h-12 items-center gap-2 rounded-full bg-surface-sunken px-4 text-sm font-bold">
              <span aria-hidden="true">🔔</span> Wicket alerts on ✅
            </span>
            <button
              type="button"
              onClick={() => void turnOff()}
              disabled={offline}
              className="btn btn-secondary min-h-12 text-sm disabled:opacity-50"
            >
              Turn off
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => void turnOn()}
            disabled={unavailable || offline || view.kind === "busy" || view.kind === "denied"}
            aria-busy={view.kind === "busy"}
            className="btn btn-secondary disabled:opacity-60"
          >
            <span aria-hidden="true">🔔</span>
            {view.kind === "busy" ? "One moment…" : label}
          </button>
        )}
      </div>
      <p role="status" className="mt-2 min-h-5 text-sm text-ink-muted">
        {note}
      </p>
    </div>
  );
}
