"use client";

import Link from "next/link";
import { AppHeader } from "@/components/AppHeader";

/** The match page failed to load (§10 States): plain words, "Try again", a way home. */
export default function MatchError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <AppHeader />
      <main id="main" tabIndex={-1} className="mx-auto max-w-md px-4 py-10">
        <section className="card p-6 text-center" role="alert">
          <p className="text-3xl" aria-hidden="true">
            🏏
          </p>
          <h1 className="mt-2 text-xl font-extrabold">We couldn&apos;t load this match</h1>
          <p className="mt-2 text-ink-muted">
            Something went wrong on our side. Please try again in a moment.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button type="button" className="btn btn-primary" onClick={reset}>
              Try again
            </button>
            <Link href="/" className="btn btn-secondary">
              All matches
            </Link>
          </div>
        </section>
      </main>
    </>
  );
}
