"use client";

import { useEffect, useState } from "react";
import { isNewer, snapshotStore, type MatchSnapshot } from "@/client/offline-store";
import { MatchCentre, type MatchCentreProps } from "./MatchCentre";

/**
 * §13.11 Extra 2: with no network the browser may serve this page from its cache, with the
 * score as it was then. If the snapshot saved on this device is newer, the match centre starts
 * from that instead, and its live feed catches up from the snapshot's seq once back online.
 */
export function OfflineAwareMatch(props: MatchCentreProps) {
  const [saved, setSaved] = useState<MatchSnapshot | null>(null);
  const { id } = props.match;
  const { lastSeq } = props;

  useEffect(() => {
    let current = true;
    void snapshotStore()
      .load(id)
      .then((snapshot) => {
        if (current && isNewer(snapshot, { lastSeq })) setSaved(snapshot);
      });
    return () => {
      current = false;
    };
  }, [id, lastSeq]);

  if (!saved) return <MatchCentre {...props} />;
  return (
    <MatchCentre
      key={`saved:${saved.match.cycle}:${saved.lastSeq}`}
      match={saved.match}
      deliveries={saved.deliveries}
      recent={saved.recent}
      commentary={saved.commentary}
      summaries={saved.summaries}
      lastSeq={saved.lastSeq}
      savedAt={saved.savedAt}
    />
  );
}
