import type { FeedState } from "@/client/ws";

const PILL: Record<FeedState, { label: string; className: string; dot: string }> = {
  connecting: { label: "Connecting…", className: "bg-warn-soft text-warn", dot: "bg-warn" },
  live: { label: "Live", className: "bg-surface-sunken text-ink", dot: "bg-ok animate-live-pulse" },
  reconnecting: { label: "Reconnecting…", className: "bg-warn-soft text-warn", dot: "bg-warn" },
  offline: { label: "Offline", className: "bg-surface-sunken text-offline", dot: "bg-offline" },
};

/** §10 States: "Live" (green) / "Reconnecting…" (amber) / "Offline" (grey); text, not colour alone. */
export function ConnectionPill({ state }: { state: FeedState }) {
  const pill = PILL[state];
  return (
    <span
      role="status"
      className={`inline-flex min-h-8 items-center gap-2 rounded-full px-3 text-sm font-semibold ${pill.className}`}
    >
      <span aria-hidden="true" className={`size-2 rounded-full ${pill.dot}`} />
      {pill.label}
    </span>
  );
}
