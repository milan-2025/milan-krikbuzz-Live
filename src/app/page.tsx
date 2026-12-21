import Link from "next/link";
import { AppHeader } from "@/components/AppHeader";

export default function HomePage() {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-6xl px-4 py-6">
        <section className="card p-5">
          <h1 className="text-2xl font-extrabold tracking-tight">Live cricket, ball by ball</h1>
          <p className="mt-2 text-ink-muted">
            The match list is coming next. Until then, the live demo match is one tap away.
          </p>
          <Link href="/dev" className="btn btn-primary mt-4">
            Open the live preview
          </Link>
        </section>
      </main>
    </>
  );
}
