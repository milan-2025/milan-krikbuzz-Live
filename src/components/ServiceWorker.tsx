"use client";

import { SerwistProvider } from "@serwist/turbopack/react";
import { useEffect, type ReactNode } from "react";

const ENABLED = process.env.NODE_ENV === "production";

/**
 * Registers the service worker (§13.11 Extra 2) in production builds only, so dev hot reload
 * is never served from a cache. Back online, the page is not reloaded: the live feed
 * reconnects with `since` and catches up by itself.
 */
export function ServiceWorker({ children }: { children: ReactNode }) {
  return (
    <SerwistProvider
      swUrl="/serwist/sw.js"
      disable={!ENABLED}
      reloadOnOnline={false}
      options={{ scope: "/", type: "classic" }}
    >
      <CacheFirstPage />
      {children}
    </SerwistProvider>
  );
}

/**
 * The first page a fan opens loads before the worker is running, so the worker never saw it.
 * Once it is ready, ask it to keep a copy, so that page opens offline too. (Later pages are
 * cached as they are visited.)
 */
function CacheFirstPage() {
  useEffect(() => {
    if (!ENABLED || !("serviceWorker" in navigator)) return;
    let current = true;
    void navigator.serviceWorker.ready.then((registration) => {
      if (!current || !navigator.onLine) return;
      registration.active?.postMessage({
        type: "CACHE_URLS",
        payload: { urlsToCache: [window.location.href] },
      });
    });
    return () => {
      current = false;
    };
  }, []);
  return null;
}
