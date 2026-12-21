"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthForm } from "@/components/auth/AuthForm";
import { useAuth } from "@/components/auth/AuthProvider";

export function LoginScreen({ next, join }: { next: string; join: boolean }) {
  const router = useRouter();
  const { session, signOut } = useAuth();

  if (session) {
    return (
      <section className="card space-y-4 p-6">
        <h1 className="text-2xl font-extrabold tracking-tight">You&apos;re signed in</h1>
        <p className="text-ink-muted">
          Signed in as <strong className="text-ink">{session.user.name}</strong> (
          {session.user.email}).
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href={next} className="btn btn-primary">
            {next === "/" ? "Go to matches" : "Carry on"}
          </Link>
          <button type="button" onClick={signOut} className="btn btn-secondary">
            Sign out
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="card p-6">
      <h1 className="sr-only">Sign in or join free</h1>
      <AuthForm initialMode={join ? "join" : "signin"} onSignedIn={() => router.replace(next)} />
    </section>
  );
}
