import { withSerwist } from "@serwist/turbopack";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lets the contract-test server build into its own folder, so it can run next to `pnpm dev`.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  poweredByHeader: false,
  // Native module: load it from node_modules at runtime instead of bundling it.
  serverExternalPackages: ["bcrypt"],
  reactStrictMode: true,
  // Dev only: Next blocks its dev scripts for hostnames other than localhost. Allow 127.0.0.1
  // and any LAN addresses in DEV_ALLOWED_ORIGINS (e.g. your PC's Wi-Fi IP, to test on a phone).
  allowedDevOrigins: [
    "127.0.0.1",
    ...(process.env.DEV_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  ],
};

// Keeps esbuild (which bundles the service worker) out of the server bundle.
export default withSerwist(nextConfig);
