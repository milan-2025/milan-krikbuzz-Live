/**
 * Compiles server.ts into dist/server.js for production (architecture.md §4 "Custom server
 * rules"). Our own code is bundled into one file; packages stay in node_modules.
 */
import { build } from "esbuild";

await build({
  entryPoints: ["server.ts"],
  outfile: "dist/server.js",
  bundle: true,
  packages: "external",
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: true,
  logLevel: "info",
});
