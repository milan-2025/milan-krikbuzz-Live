import { AppHeader } from "@/components/AppHeader";

export const metadata = { title: "Sign in · Krikbuzz Live" };

export default function LoginPage() {
  return (
    <>
      <AppHeader action={<span />} />
      <main className="mx-auto max-w-md px-4 py-8">
        <section className="card p-6">
          <h1 className="text-2xl font-extrabold tracking-tight">Sign in</h1>
          <p className="mt-2 text-ink-muted">
            Watching the score needs no account. Signing in to predict, chat and ask is coming very
            soon.
          </p>
        </section>
      </main>
    </>
  );
}
