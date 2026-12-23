"use client";

import { AppHeader } from "@/components/AppHeader";

/** Friendly error state with "Try again" (§10 States). Never shows stack traces or codes. */
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <AppHeader />
      <main id="main" tabIndex={-1} className="mx-auto max-w-md px-4 py-10">
        <section className="card p-6 text-center" role="alert">
          <h1 className="text-xl font-extrabold">We couldn&apos;t load this page</h1>
          <p className="mt-2 text-ink-muted">
            Something went wrong on our side. Please try again in a moment.
          </p>
          <button type="button" className="btn btn-primary mt-5" onClick={reset}>
            Try again
          </button>
        </section>
      </main>
    </>
  );
}
