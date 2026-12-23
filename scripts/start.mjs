/**
 * `pnpm start`: runs the production build on this computer, with the settings from .env.
 * On the servers the container runs `node dist/server.js` and gets its settings from Docker.
 */
import { existsSync } from "node:fs";

if (!existsSync("dist/server.js")) {
  console.error("There is no build yet. Run `pnpm build` first.");
  process.exit(1);
}
// Before reading .env, which says "development" on a developer's computer.
process.env.NODE_ENV = "production";
if (existsSync(".env")) process.loadEnvFile(".env");
await import("../dist/server.js");
