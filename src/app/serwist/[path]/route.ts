import { randomUUID } from "node:crypto";
import { createSerwistRoute } from "@serwist/turbopack";

/**
 * Serves the service worker (/serwist/sw.js) and its source map. Built once by `next build`
 * (force-static); in dev it rebuilds when src/worker/sw.ts changes.
 */
export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } = createSerwistRoute(
  {
    swSrc: "src/worker/sw.ts",
    // Native esbuild everywhere (it is a dependency), not the slower wasm build.
    useNativeEsbuild: true,
    // The offline page changes with each build, so a new build replaces the cached copy.
    additionalPrecacheEntries: [{ url: "/~offline", revision: randomUUID() }],
  },
);
