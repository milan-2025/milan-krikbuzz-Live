/// <reference lib="webworker" />
/**
 * The service worker (§13.11 Extra 2), bundled by Serwist and served at /serwist/sw.js.
 *
 * - The app shell and static assets are precached, so the app opens with no network.
 * - Pages are network-first, so a page seen before still opens offline (its own last copy).
 * - /api and /ws are never cached: they carry private or live data. The offline scorecard comes
 *   from IndexedDB (src/client/offline-store.ts), written by the page on every update.
 * - A page never seen before falls back to /~offline.
 */
import { defaultCache } from "@serwist/turbopack/worker";
import { NetworkOnly, Serwist, type PrecacheEntry, type SerwistGlobalConfig } from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const neverCached = ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
  sameOrigin &&
  (url.pathname.startsWith("/api/") ||
    url.pathname === "/ws" ||
    url.pathname.startsWith("/serwist/"));

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [{ matcher: neverCached, handler: new NetworkOnly() }, ...defaultCache],
  fallbacks: {
    entries: [
      {
        url: "/~offline",
        matcher: ({ request }) => request.destination === "document",
      },
    ],
  },
});

serwist.addEventListeners();

/** A wicket alert (§13.11 Extra 1), sent by src/server/services/push.ts. */
interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
}

function readPush(event: PushEvent): PushMessage | null {
  try {
    const data = event.data?.json() as Partial<PushMessage> | undefined;
    if (!data || typeof data.body !== "string") return null;
    // Only ever open a page of this site.
    const url = typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/";
    return {
      title: typeof data.title === "string" ? data.title : "Krikbuzz Live",
      body: data.body,
      url,
      tag: typeof data.tag === "string" ? data.tag : "krikbuzz",
    };
  } catch {
    return null;
  }
}

self.addEventListener("push", (event) => {
  const message = readPush(event);
  if (!message) return;
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: message.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = (event.notification.data as { url?: string } | null)?.url ?? "/";
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const same = open.find((client) => client.url === target);
      if (same) return same.focus();
      const any = open[0];
      if (any) {
        await any.navigate(target).catch(() => null);
        return any.focus();
      }
      return self.clients.openWindow(target);
    })(),
  );
});
