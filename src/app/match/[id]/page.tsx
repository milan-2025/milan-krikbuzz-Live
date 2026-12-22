import { notFound } from "next/navigation";
import { OfflineAwareMatch } from "@/components/match/OfflineAwareMatch";
import { aiCommentaryFor } from "@/server/ai/commentary";
import { summariesFor } from "@/server/ai/summary";
import { breakUntil } from "@/server/sim/controls";
import { logger } from "@/server/lib/logger";
import { ballsCollection, getBallJsonsSince, toDelivery } from "@/server/services/balls";
import { getMatch, toPublicMatch } from "@/server/services/matches";
import { matchIdSchema } from "@/shared/schemas";
import type { BallMessage } from "@/shared/types";

export const dynamic = "force-dynamic";

/** This page is rendered once per request, so its data is the live score as of now. */
function renderTime(): number {
  return Date.now();
}

/** How many recent balls the feed starts with. */
const FEED_START = 30;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const parsed = matchIdSchema.safeParse((await params).id);
  const match = parsed.success ? await getMatch(parsed.data) : null;
  return {
    title: match
      ? `${match.teamA.shortName} v ${match.teamB.shortName} · Krikbuzz Live`
      : "Match not found · Krikbuzz Live",
  };
}

/**
 * The match centre (§10 Screens 2). Rendered with this cycle's deliveries, so the browser can
 * keep the full scoreboard live from the WebSocket without asking the server again.
 */
export default async function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = matchIdSchema.safeParse((await params).id);
  const match = parsed.success ? await getMatch(parsed.data) : null;
  if (!match) notFound();

  const docs = await ballsCollection()
    .find({ matchId: match._id, cycle: match.cycle })
    .sort({ seq: 1 })
    .toArray();
  const deliveries = docs.map(toDelivery);
  const firstSeq = deliveries[0]?.seq ?? match.lastSeq + 1;
  const recentJsons = await getBallJsonsSince(
    match,
    Math.max(firstSeq - 1, match.lastSeq - FEED_START),
  );
  const recent = recentJsons.map((json) => JSON.parse(json) as BallMessage);
  // The AI lines already written for these balls; without them the template lines show.
  const commentary = await aiCommentaryFor(
    match._id,
    recent.map((ball) => ball.seq),
  ).catch((error: unknown) => {
    logger.warn({ err: error, matchId: match._id }, "could not read commentary for the page");
    return {};
  });

  const summaries = await summariesFor(match._id, match.cycle).catch((error: unknown) => {
    logger.warn(
      { err: error, matchId: match._id },
      "could not read innings summaries for the page",
    );
    return [];
  });

  // During a break (decision 10): when play resumes, for the countdown.
  const resumesAt =
    match.status === "live"
      ? null
      : await breakUntil(match._id).catch((error: unknown) => {
          logger.warn({ err: error, matchId: match._id }, "could not read the break for the page");
          return null;
        });

  return (
    <OfflineAwareMatch
      // A fresh render (e.g. after a resync) starts the live view again from the new data.
      key={`${match.cycle}:${match.lastSeq}`}
      match={toPublicMatch(match)}
      deliveries={deliveries}
      recent={recent}
      commentary={commentary}
      summaries={summaries}
      resumesAt={resumesAt}
      lastSeq={match.lastSeq}
      savedAt={renderTime()}
    />
  );
}
