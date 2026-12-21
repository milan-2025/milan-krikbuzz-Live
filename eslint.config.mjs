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
    ignores: [".next/**", ".next-test/**", "dist/**", "node_modules/**", "next-env.d.ts"],
  },
];

export default config;
