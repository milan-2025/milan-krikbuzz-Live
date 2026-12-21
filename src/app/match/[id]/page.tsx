import Link from "next/link";
import { notFound } from "next/navigation";
import { AppHeader } from "@/components/AppHeader";
import { getMatch } from "@/server/services/matches";

export const dynamic = "force-dynamic";

/** The match centre arrives in phase 13; until then this keeps "Watch live" from a dead end. */
export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const match = await getMatch((await params).id);
  if (!match) notFound();
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-md px-4 py-8">
        <section className="card p-6">
          <h1 className="text-2xl font-extrabold tracking-tight">
            {match.teamA.shortName} v {match.teamB.shortName}
          </h1>
          <p className="mt-2 text-ink-muted">
            The full match centre is on its way. For now, the live score is on the home page.
          </p>
          <Link href="/" className="btn btn-primary mt-5">
            Back to the live score
          </Link>
        </section>
      </main>
    </>
  );
}
