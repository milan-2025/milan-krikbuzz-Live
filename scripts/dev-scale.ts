/**
 * Dev tool: run two copies of the app, like production (§7 "Scaling the hub").
 *   pnpm dev:scale      → copy A on http://localhost:4001, copy B on http://localhost:4002
 * Both use the dev MongoDB and Redis from .env. Only one runs the simulator (leader election);
 * every ball reaches fans on both copies through Redis. Ctrl+C stops both.
 * No file watching: restart it after changing server code.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TSX = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));

const COPIES = [
  { name: "a", port: 4001 },
  { name: "b", port: 4002 },
];

const children: ChildProcess[] = [];

function start({ name, port }: (typeof COPIES)[number]): void {
  const child = spawn(process.execPath, [TSX, "server.ts"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      INSTANCE_ID: `scale-${name}`,
      NEXT_DIST_DIR: `.next-scale-${name}`,
      PUBLIC_BASE_URL: `http://localhost:${port}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on("line", (line) => console.log(`[${name}] ${line}`));
  }
  child.on("exit", (code) => {
    console.log(`[${name}] exited with code ${code}`);
    stopAll();
  });
}

let stopping = false;
function stopAll(): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (!child.pid || child.exitCode !== null) continue;
    // On Windows a signal does not reach the tsx child process, so stop the whole tree.
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      child.kill("SIGTERM");
    }
  }
  setTimeout(() => process.exit(0), 500).unref();
}

process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);

console.log("Starting copy A on http://localhost:4001 and copy B on http://localhost:4002 …");
for (const copy of COPIES) start(copy);
