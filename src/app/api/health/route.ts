import { NextResponse } from "next/server";
import { route } from "@/server/lib/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Cheap liveness check used by the load balancer. Never touches MongoDB or Redis (§11.1). */
export const GET = route(() =>
  NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } }),
);
