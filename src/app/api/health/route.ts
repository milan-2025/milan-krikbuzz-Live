import { NextResponse } from "next/server";
import { isShuttingDown } from "@/server/lib/lifecycle";
import { route } from "@/server/lib/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/**
 * Cheap liveness check used by the load balancer. Never touches MongoDB or Redis (§11.1).
 * Returns 503 while the copy is shutting down so traffic drains to the other copies.
 */
export const GET = route(() =>
  isShuttingDown()
    ? NextResponse.json({ status: "shutting_down" }, { status: 503, headers: noStore })
    : NextResponse.json({ status: "ok" }, { headers: noStore }),
);
