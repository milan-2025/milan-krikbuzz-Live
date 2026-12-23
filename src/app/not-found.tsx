import Link from "next/link";
import { AppHeader } from "@/components/AppHeader";

export const metadata = { title: "Not found · Krikbuzz Live" };

/** An unknown match or page (§10 States): plain words and a way back. */
export default function NotFound() {
  return (
    <>
      <AppHeader />
      <main id="main" tabIndex={-1} className="mx-auto max-w-md px-4 py-10">
        <section className="card p-6 text-center">
          <p className="text-3xl" aria-hidden="true">
            🔎
          </p>
          <h1 className="mt-2 text-xl font-extrabold">We can&apos;t find that page</h1>
          <p className="mt-2 text-ink-muted">
            The match may have ended or the link may be wrong. The live match is on the home page.
          </p>
          <Link href="/" className="btn btn-primary mt-5">
            See live matches
          </Link>
        </section>
      </main>
    </>
  );
}
