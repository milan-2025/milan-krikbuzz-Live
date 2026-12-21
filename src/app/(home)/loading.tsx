import { AppHeader } from "@/components/AppHeader";

/** Skeleton while Home loads (§10 States: skeletons, not spinners only). */
export default function Loading() {
  return (
    <>
      <AppHeader />
      <main
        className="mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
        aria-busy="true"
        aria-label="Loading matches"
      >
        <div className="space-y-4">
          <div className="h-8 w-40 animate-pulse rounded-lg bg-surface-sunken" />
          <div className="card h-80 animate-pulse" />
        </div>
        <div className="space-y-6">
          <div className="card h-44 animate-pulse" />
          <div className="card h-56 animate-pulse" />
        </div>
      </main>
    </>
  );
}
