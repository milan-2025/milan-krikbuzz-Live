import type { FullConfig } from "@playwright/test";

/** Pages and routes compile on first use in development; do it here, not inside a test's timeout. */
export default async function warmUp(config: FullConfig): Promise<void> {
  if (process.env.E2E_BASE_URL) return;
  const base = config.projects[0]!.use.baseURL!;
  const post = (path: string) =>
    fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
  await Promise.all([
    fetch(`${base}/`),
    fetch(`${base}/match/demo`),
    fetch(`${base}/api/matches/demo`),
    fetch(`${base}/api/matches/demo/balls?since=0`),
    fetch(`${base}/api/matches/demo/leaderboard`),
    post("/api/auth/signup"),
    post("/api/auth/login"),
    post("/api/matches/demo/predictions"),
    post("/api/matches/demo/chat"),
    post("/api/matches/demo/ask"),
  ]);
}
