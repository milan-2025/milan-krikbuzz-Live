import type { Metadata } from "next";
import { AppHeader } from "@/components/AppHeader";
import { SavedScores } from "./SavedScores";

export const metadata: Metadata = { title: "You're offline · Krikbuzz Live" };

/**
 * Shown by the service worker for a page this device has never opened, when there is no
 * network. Lists the scores saved on this device (§13.11 Extra 2).
 */
export default function OfflinePage() {
  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        <section className="card p-5">
          <h1 className="text-xl font-black text-ink">You&apos;re offline</h1>
          <p className="mt-1 text-sm text-ink-muted">
            This page needs the internet. The scores you opened before are saved on this device.
          </p>
        </section>
        <SavedScores />
      </main>
    </div>
  );
}
