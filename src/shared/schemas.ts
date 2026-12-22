import { z } from "zod";
import { OVERS_PER_INNINGS } from "./overs";
import { BUCKETS } from "./scoring";
import type { Bucket } from "./types";

/**
 * Input validation for every request (architecture.md §6–§9). Messages are written for people,
 * because the UI can show them as they are.
 */

const email = z.string().trim().toLowerCase().pipe(z.email("Please enter a valid email address."));

/** bcrypt only reads the first 72 bytes, so longer passwords are refused rather than cut. */
const password = z
  .string()
  .min(8, "Password must be at least 8 characters.")
  .max(72, "Password must be 72 characters or fewer.");

export const signupSchema = z.object({
  email,
  password,
  name: z
    .string()
    .trim()
    .min(1, "Please enter your name.")
    .max(40, "Name must be 40 characters or fewer."),
});
export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Please enter your password."),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const inningsSchema = z.union([z.literal(1), z.literal(2)]);

export const bucketSchema = z.enum(BUCKETS as [Bucket, ...Bucket[]], {
  error: "Pick one of 0-5, 6-10 or 11+.",
});

export const predictionSchema = z.object({
  innings: inningsSchema,
  over: z
    .number()
    .int()
    .min(0)
    .max(OVERS_PER_INNINGS - 1),
  bucket: bucketSchema,
});
export type PredictionInput = z.infer<typeof predictionSchema>;

export const chatSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Please type a message.")
    .max(280, "Messages can be up to 280 characters."),
});
export type ChatInput = z.infer<typeof chatSchema>;

export const askSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Please type a question.")
    .max(300, "Questions can be up to 300 characters."),
});
export type AskInput = z.infer<typeof askSchema>;

/** `GET /api/matches/:id/balls?since=<seq>` and the `/ws` query. `since` defaults to 0. */
export const sinceSchema = z.coerce.number().int().min(0).default(0);

export const matchIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "Invalid match id.");

export const wsQuerySchema = z.object({
  matchId: matchIdSchema,
  since: sinceSchema,
  token: z.string().min(1).optional(),
});

const wicketKindSchema = z.enum(["bowled", "caught", "lbw", "runout", "stumped"]);

/**
 * A forced outcome for `/simulate` `next` (§9.3). The cricket rules for what can happen on a
 * wide or no-ball are checked here so an impossible ball can never be stored.
 */
export const outcomeSchema = z
  .object({
    runsBat: z.number().int().min(0).max(6),
    extras: z.object({
      type: z.enum(["wide", "noball", "bye", "legbye"]).nullable(),
      runs: z.number().int().min(0).max(7),
    }),
    wicket: z
      .object({
        kind: wicketKindSchema,
        playerOutId: z.string().min(1).optional(),
        fielderId: z.string().min(1).optional(),
      })
      .nullable(),
  })
  .superRefine((outcome, ctx) => {
    const problem = outcomeProblem(outcome);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });
export type OutcomeInput = z.infer<typeof outcomeSchema>;

function outcomeProblem({ runsBat, extras, wicket }: OutcomeInput): string | null {
  switch (extras.type) {
    case null:
      if (extras.runs !== 0) return "extras.runs must be 0 when there are no extras.";
      if (wicket && wicket.kind !== "runout" && runsBat > 0) {
        return "Runs off the bat only count with a run out.";
      }
      break;
    case "wide":
      if (runsBat !== 0) return "No runs can be scored off the bat on a wide.";
      if (extras.runs < 1) return "A wide is worth at least 1 run.";
      if (wicket && wicket.kind !== "stumped" && wicket.kind !== "runout") {
        return "On a wide a batter can only be out stumped or run out.";
      }
      break;
    case "noball":
      if (extras.runs < 1) return "A no-ball is worth at least 1 run.";
      if (wicket && wicket.kind !== "runout") return "On a no-ball a batter can only be run out.";
      break;
    case "bye":
    case "legbye":
      if (runsBat !== 0) return "Byes and leg-byes are not runs off the bat.";
      if (extras.runs < 1) return "Byes and leg-byes are worth at least 1 run.";
      if (wicket && wicket.kind !== "runout") {
        return "On a bye or leg-bye a batter can only be run out.";
      }
      break;
  }
  return null;
}

const intervalMsSchema = z.number().int().min(250).max(3000, "intervalMs must be 3000 or less.");

/** `POST /api/matches/:id/simulate` body (§9.3). */
export const simulateSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("next"), outcome: outcomeSchema.optional() }),
  z.object({ action: z.literal("pause") }),
  z.object({ action: z.literal("resume") }),
  z.object({ action: z.literal("reset") }),
  z.object({ action: z.literal("speed"), intervalMs: intervalMsSchema }),
]);
export type SimulateInput = z.infer<typeof simulateSchema>;

/**
 * The browsers' push services. The server sends to whatever endpoint a browser gives it, so only
 * these hosts are accepted: an endpoint can never point the server at another site (SSRF).
 */
const PUSH_SERVICE_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge on Android, most Chromium browsers
  /^updates\.push\.services\.mozilla\.com$/, // Firefox
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/, // Edge on Windows
  /^web\.push\.apple\.com$/, // Safari, iPhone home-screen apps
];

export function isPushServiceUrl(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return (
      url.protocol === "https:" &&
      url.port === "" &&
      url.username === "" &&
      PUSH_SERVICE_HOSTS.some((host) => host.test(url.hostname))
    );
  } catch {
    return false;
  }
}

/** `POST /api/push/subscribe` body: a browser PushSubscription as JSON. */
export const pushSubscribeSchema = z.object({
  matchId: matchIdSchema,
  subscription: z.object({
    endpoint: z.string().max(1_000).refine(isPushServiceUrl, "Unsupported push service."),
    expirationTime: z.number().nullable().optional(),
    keys: z.object({
      p256dh: z.string().min(1).max(200),
      auth: z.string().min(1).max(100),
    }),
  }),
});
export type PushSubscribeInput = z.infer<typeof pushSubscribeSchema>;

/** `POST /api/admin/settings` body (decision 8). Only the settings sent are changed. */
export const adminSettingsSchema = z.object({ aiCommentary: z.boolean() }).strict();
export type AdminSettingsInput = z.infer<typeof adminSettingsSchema>;
