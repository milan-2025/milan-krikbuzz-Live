import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lets the contract-test server build into its own folder, so it can run next to `pnpm dev`.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  poweredByHeader: false,
  reactStrictMode: true,
};

export default nextConfig;
