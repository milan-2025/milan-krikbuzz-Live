# syntax=docker/dockerfile:1
# Production image (architecture.md §11.5): the built app with production dependencies only, run
# by a non-root user. It holds no secrets: every setting comes from the environment at start.
#   docker build -t krikbuzz:local .

FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS pnpm
# The exact pnpm version comes from "packageManager" in package.json.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 PNPM_HOME=/pnpm
RUN corepack enable
COPY package.json pnpm-lock.yaml ./

FROM pnpm AS prod-deps
# pnpm also fetches the Alpine (musl) builds of native packages; this image is Debian (-150 MB).
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --prod --frozen-lockfile && rm -rf node_modules/.pnpm/*musl*

FROM pnpm AS build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY . .
# Built into the page, so it is needed here. It is public: the browser gets it anyway.
ARG NEXT_PUBLIC_VAPID_PUBLIC_KEY=""
RUN --mount=type=cache,id=next,target=/app/.next/cache pnpm build

FROM base AS app
ENV NODE_ENV=production PORT=3000
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY --from=build /app/package.json /app/next.config.ts ./
# Next writes its cache at runtime; everything else stays read-only to the app.
COPY --from=build --chown=node:node /app/.next ./.next
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=60s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Node itself is the main process, so `docker stop` reaches the graceful shutdown (§11.1 point 7),
# which can take up to 30 s: give it `stop_grace_period: 35s`.
CMD ["node", "dist/server.js"]
