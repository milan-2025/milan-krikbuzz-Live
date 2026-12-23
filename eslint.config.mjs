import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  ...nextVitals,
  ...nextTs,
  {
    // Shared cricket logic runs in the browser too: no server-only imports (architecture.md §4).
    files: ["src/shared/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/server/*", "**/server/**"],
              message: "src/shared must not import server code.",
            },
            {
              group: ["node:*", "mongodb", "ioredis", "pino", "bcrypt", "jsonwebtoken", "ws"],
              message: "src/shared must stay browser-safe.",
            },
          ],
        },
      ],
    },
  },
  {
    // Browser code: never pull server modules (secrets, DB drivers) into the client bundle.
    files: ["src/client/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/server/*", "**/server/**"],
              message: "Browser code must not import server code; use src/shared or the API.",
            },
          ],
          paths: ["mongodb", "ioredis", "pino", "bcrypt", "jsonwebtoken", "ws"].map((name) => ({
            name,
            message: "Server-only package in browser code.",
          })),
        },
      ],
    },
  },
  {
    ignores: [
      ".next/**",
      ".next-*/**",
      "dist/**",
      "test-results/**",
      "playwright-report/**",
      "node_modules/**",
      "next-env.d.ts",
    ],
  },
];

export default config;
