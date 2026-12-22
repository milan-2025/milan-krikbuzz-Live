/**
 * Dev tool: try the production build on this computer (needed for the PWA: the service worker
 * is only registered in production builds).
 *   pnpm preview   → builds into .next-preview, then serves it on http://localhost:3100
 * Uses the same .env as `pnpm dev` (MongoDB, Redis, AI settings), so it can run next to it.
 * Set PREVIEW_PORT to use another port. Ctrl+C stops it. Rerun after changing code.
 *
 * Service workers need a secure page: http://localhost works, a LAN address (http://192.168…)
 * does not, so test installing and offline mode on this computer.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TSX = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
const NEXT = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));

// Production never reads .env by itself (src/server/lib/load-env.ts), so read it here.
// Variables already set in the shell win.
if (existsSync(`${ROOT}.env`)) process.loadEnvFile(`${ROOT}.env`);

const port = process.env.PREVIEW_PORT ?? "3100";
const env: NodeJS.ProcessEnv = {
  ...process.env,
  NODE_ENV: "production",
  NEXT_DIST_DIR: ".next-preview",
  PORT: port,
  PUBLIC_BASE_URL: `http://localhost:${port}`,
  INSTANCE_ID: process.env.INSTANCE_ID ? `${process.env.INSTANCE_ID}-preview` : "preview",
};

console.log("Building the production app into .next-preview …");
const build = spawnSync(process.execPath, [NEXT, "build"], { cwd: ROOT, env, stdio: "inherit" });
if (build.status !== 0) {
  console.error("The build failed.");
  process.exit(build.status ?? 1);
}

console.log(`Starting on http://localhost:${port} …`);
const server = spawn(process.execPath, [TSX, "server.ts"], { cwd: ROOT, env, stdio: "inherit" });
server.on("exit", (code) => process.exit(code ?? 0));

function stop(): void {
  if (!server.pid || server.exitCode !== null) return;
  // On Windows a signal does not reach the tsx child process, so stop the whole tree.
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    server.kill("SIGTERM");
  }
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
