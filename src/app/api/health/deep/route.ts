import { NextResponse } from "next/server";
import { getDb } from "@/server/lib/mongo";
import { getRedis } from "@/server/lib/redis";
import { route } from "@/server/lib/route";
import { withTimeout } from "@/server/lib/timeout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHECK_TIMEOUT_MS = 2_000;

async function check(run: () => Promise<unknown>, label: string): Promise<"ok" | "down"> {
  try {
    await withTimeout(run(), CHECK_TIMEOUT_MS, label);
    return "ok";
  } catch {
    return "down";
  }
}

/** Checks MongoDB and Redis. For monitoring only, never for load balancing (§11.1). */
export const GET = route(async () => {
  const [mongo, redis] = await Promise.all([
    check(() => getDb().command({ ping: 1 }), "mongo ping"),
    check(() => getRedis().ping(), "redis ping"),
  ]);
  const healthy = mongo === "ok" && redis === "ok";
  return NextResponse.json(
    { status: healthy ? "ok" : "degraded", mongo, redis },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
});
