import { NextResponse } from "next/server";
import { predictionSchema } from "@/shared/schemas";
import { requireUser } from "@/server/lib/auth";
import { AppError } from "@/server/lib/errors";
import { readJson } from "@/server/lib/http";
import { route } from "@/server/lib/route";
import { requireRecentMatch } from "@/server/services/match-lookup";
import { placePrediction } from "@/server/services/predictions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * POST /api/matches/:id/predictions (fan/admin, §6 and §8 M4) → 201 { prediction }.
 * 409 already_predicted, 423 prediction_locked, 400 for a bad body. Redis only: MongoDB is
 * written by the flushers.
 */
export const POST = route<Context>(async (req, { params }) => {
  const user = requireUser(req);
  const match = await requireRecentMatch((await params).id);
  const body = await readJson(req, predictionSchema);
  if (body.over >= match.oversPerInnings) {
    throw new AppError(
      "validation_error",
      `over: This match has ${match.oversPerInnings} overs per innings.`,
    );
  }

  const result = await placePrediction({
    matchId: match._id,
    cycle: match.cycle,
    innings: body.innings,
    over: body.over,
    userId: user.id,
    bucket: body.bucket,
    name: user.name,
  });

  switch (result.outcome) {
    case "ok":
      return NextResponse.json({ prediction: result.prediction }, { status: 201 });
    case "duplicate":
      throw new AppError("already_predicted", "Your guess for this over is already saved.");
    case "locked":
      throw new AppError(
        "prediction_locked",
        "Too late — this over has started. Try the next one!",
      );
    case "not_open":
      throw new AppError("validation_error", "innings: That innings hasn't started yet.");
  }
});
