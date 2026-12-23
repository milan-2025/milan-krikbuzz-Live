import { api } from "@/client/api";

/**
 * Wicket alerts in the browser (§13.11 Extra 1): ask for permission only after a tap, subscribe
 * through the service worker, and save the subscription with `POST /api/push/subscribe`.
 * One browser follows one match at a time (`pushSubscriptions` has one row per endpoint).
 */

/** What the alert button can offer on this device. */
export type PushSupport =
  /** Ready to turn on. */
  | "ready"
  /** iPhone/iPad in Safari: push works only after "Add to Home Screen" (iOS 16.4+). */
  | "ios_install"
  /** The browser has no web push (or no notifications). */
  | "unsupported"
  /** The service worker only runs in production builds (`pnpm preview`). */
  | "dev"
  /** No VAPID public key in this build. */
  | "no_key";

export interface DeviceInfo {
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  userAgent: string;
  /** navigator.platform / maxTouchPoints, to spot iPads that say "Macintosh". */
  platform: string;
  maxTouchPoints: number;
  /** Opened from the home screen (display-mode: standalone). */
  standalone: boolean;
  production: boolean;
  publicKey: string;
}

export function isIos({ userAgent, platform, maxTouchPoints }: DeviceInfo): boolean {
  return /iPad|iPhone|iPod/.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1);
}

export function pushSupport(device: DeviceInfo): PushSupport {
  if (!device.publicKey) return "no_key";
  if (!device.production) return "dev";
  // On iPhone, Safari hides PushManager until the app is added to the home screen.
  if (isIos(device) && !device.standalone) return "ios_install";
  if (!device.hasServiceWorker || !device.hasPushManager || !device.hasNotification) {
    return "unsupported";
  }
  return "ready";
}

/** The browser's view of this device. */
export function currentDevice(): DeviceInfo {
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  const win = typeof window === "undefined" ? undefined : window;
  return {
    hasServiceWorker: Boolean(nav && "serviceWorker" in nav),
    hasPushManager: Boolean(win && "PushManager" in win),
    hasNotification: Boolean(win && "Notification" in win),
    userAgent: nav?.userAgent ?? "",
    platform: nav?.platform ?? "",
    maxTouchPoints: nav?.maxTouchPoints ?? 0,
    standalone: Boolean(
      win?.matchMedia?.("(display-mode: standalone)").matches ||
      (nav as (Navigator & { standalone?: boolean }) | undefined)?.standalone,
    ),
    production: process.env.NODE_ENV === "production",
    publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "",
  };
}

/** A VAPID key (base64url) as the bytes `pushManager.subscribe` wants. */
export function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/**
 * Was this subscription made with the server's current key? With an earlier one, the push service
 * refuses every alert and the fan never hears why. A browser that doesn't tell counts as yes.
 */
export function madeWithKey(
  subscription: { options?: { applicationServerKey?: ArrayBuffer | null } },
  publicKey: string,
): boolean {
  const used = subscription.options?.applicationServerKey;
  if (!used) return true;
  const usedBytes = new Uint8Array(used);
  const current = keyBytes(publicKey);
  return usedBytes.length === current.length && usedBytes.every((b, i) => b === current[i]);
}

/** Which match this browser's alerts are for (the server keeps the same, by endpoint). */
export const PUSH_MATCH_KEY = "krikbuzz:push:match";

function storedMatch(): string | null {
  try {
    return localStorage.getItem(PUSH_MATCH_KEY);
  } catch {
    return null;
  }
}

function storeMatch(matchId: string | null): void {
  try {
    if (matchId === null) localStorage.removeItem(PUSH_MATCH_KEY);
    else localStorage.setItem(PUSH_MATCH_KEY, matchId);
  } catch {
    // Private mode: the browser subscription still works; only the label may be off.
  }
}

/** The service worker can take a moment on the very first visit. */
const WORKER_WAIT_MS = 10_000;

async function registration(): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("service worker not ready")), WORKER_WAIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** "on" when this browser already gets alerts for this match. */
export type AlertState = "on" | "off" | "denied" | "other_match";

export async function alertState(matchId: string, publicKey: string): Promise<AlertState> {
  if (Notification.permission === "denied") return "denied";
  const existing = await (await registration()).pushManager.getSubscription();
  if (!existing || !madeWithKey(existing, publicKey)) return "off";
  const followed = storedMatch();
  return followed === matchId ? "on" : followed ? "other_match" : "off";
}

export class PushProblem extends Error {
  constructor(
    readonly kind: "denied" | "failed",
    message: string,
  ) {
    super(message);
    this.name = "PushProblem";
  }
}

/**
 * Asks for permission (only now, after the tap), subscribes and saves it for this match.
 * Throws a PushProblem with a message for the fan.
 */
export async function turnOnAlerts(
  matchId: string,
  publicKey: string,
  token?: string | null,
): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new PushProblem(
      "denied",
      "Notifications are blocked. Allow them for this site in your browser settings.",
    );
  }
  try {
    const reg = await registration();
    let subscription = await reg.pushManager.getSubscription();
    if (subscription && !madeWithKey(subscription, publicKey)) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    });
    const json = subscription.toJSON();
    await api.pushSubscribe(
      {
        matchId,
        subscription: {
          endpoint: subscription.endpoint,
          expirationTime: subscription.expirationTime,
          keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
        },
      },
      { token },
    );
    storeMatch(matchId);
  } catch {
    throw new PushProblem("failed", "Couldn't turn on alerts. Please try again.");
  }
}

/** Stops alerts on this browser. The server drops the row the next time a send gets 410. */
export async function turnOffAlerts(): Promise<void> {
  const existing = await (await registration()).pushManager.getSubscription();
  await existing?.unsubscribe();
  storeMatch(null);
}
