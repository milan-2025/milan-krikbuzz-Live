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
