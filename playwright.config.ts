import { defineConfig, devices } from "@playwright/test";

/**
 * E2E tests on a phone-sized screen (architecture.md §12 point 6): `pnpm test:e2e`.
 * Starts its own server (test/e2e/support/server.ts) with an empty database of its own.
 * Set E2E_BASE_URL to run against a server that is already up, e.g. staging (its real AI and
 * real accounts are then used).
 */
const external = process.env.E2E_BASE_URL;
const PORT = 3997;
const baseURL = external ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "test/e2e",
  outputDir: "test-results",
  globalSetup: "./test/e2e/support/warm-up.ts",
  fullyParallel: true,
  workers: 3,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // Two phones on a development server: slow computers need the room.
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    ...devices["Pixel 7"],
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: external
    ? undefined
    : {
        command: "node node_modules/tsx/dist/cli.mjs test/e2e/support/server.ts",
        url: `${baseURL}/api/health`,
        env: { PORT: String(PORT), PUBLIC_BASE_URL: baseURL },
        timeout: 120_000,
        // Never test against some other server that happens to be on the port.
        reuseExistingServer: false,
      },
});
