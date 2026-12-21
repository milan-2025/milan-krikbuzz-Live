import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lets the contract-test server build into its own folder, so it can run next to `pnpm dev`.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  poweredByHeader: false,
  // Native module: load it from node_modules at runtime instead of bundling it.
  serverExternalPackages: ["bcrypt"],
  reactStrictMode: true,
};

export default nextConfig;
