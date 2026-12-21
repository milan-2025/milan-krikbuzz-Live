import { getConfig } from "@/server/lib/config";
import { enforceRateLimit } from "@/server/lib/rate-limit";

/** 10 sign-up / login attempts per minute per IP by default, to stop brute force (§8 M1). */
export function limitAuthAttempts(action: "signup" | "login", ip: string): Promise<void> {
  return enforceRateLimit({
    key: `rl:${action}:${ip}`,
    limit: getConfig().AUTH_RATE_LIMIT_PER_MIN,
    windowMs: 60_000,
    message: "Too many attempts. Please wait a minute and try again.",
    failOpen: true,
  });
}
