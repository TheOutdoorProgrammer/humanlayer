FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS bun
FROM node:22-bookworm@sha256:9e8b1147e80ab337b0f2f41bfac690fea276ca07260da6131096cee403152d63 AS daemon
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY --exclude=apps/riptide-api/src --exclude=docker/single-user . .
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --ignore-scripts --frozen-lockfile --filter '@humanlayer/riptide-daemon'
USER 1000:1000
CMD ["bun", "--no-env-file", "/app/apps/riptide-daemon/src/daemon.ts"]

FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS base
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY --exclude=apps/riptide-api/src --exclude=docker/single-user . .
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --ignore-scripts --frozen-lockfile --filter '@humanlayer/riptide-api' \
    --filter '@humanlayer/riptide-electric-proxy' --filter '@humanlayer/riptide-ui'

FROM base AS ui
WORKDIR /app/apps/riptide-ui
RUN node --max-old-space-size=5120 single-user.mjs

FROM base AS server
COPY --from=ui /app/apps/riptide-ui/dist /app/ui
COPY apps/riptide-api/src /app/apps/riptide-api/src
ENV HUMANLAYER_SINGLE_USER=true
USER 1000:1000
EXPOSE 8080
CMD ["bun", "--no-env-file", "apps/riptide-api/src/single-user/server.ts"]
