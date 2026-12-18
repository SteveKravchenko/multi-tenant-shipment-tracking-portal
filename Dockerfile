# syntax=docker/dockerfile:1.7
#
# One image runs the API (which also serves the built customer and admin apps), the sync
# worker and database migrations; only the command differs.
#
#   docker build -t portal .                         # runtime image
#   docker build --target tms-sandbox -t sandbox .   # TMS stand-in for local and CI use

ARG NODE_IMAGE=node:24-bookworm-slim

FROM ${NODE_IMAGE} AS base
# Prisma's schema engine (used by `prisma migrate deploy`) links against OpenSSL, which the slim
# image does not ship.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# ---- dependencies (cached until a package.json or the lockfile changes) ----
FROM base AS deps
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY apps/tms-sandbox/package.json apps/tms-sandbox/
RUN npm ci --no-audit --no-fund

# ---- build ----
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build -w @portal/api \
  && npm run build -w @portal/web \
  && npm run build -w @portal/admin

# ---- TMS sandbox (local development and CI only; never deployed) ----
FROM build AS tms-sandbox
ENV PORT=4010
EXPOSE 4010
USER node
CMD ["node_modules/.bin/tsx", "apps/tms-sandbox/src/main.ts"]

# ---- production dependencies of the API only (no build tools, no React) ----
FROM base AS prod-deps
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY apps/tms-sandbox/package.json apps/tms-sandbox/
RUN npm ci --omit=dev --workspace @portal/api --no-audit --no-fund \
  && mkdir -p apps/api/node_modules

# ---- runtime ----
FROM base AS runtime
ENV NODE_ENV=production \
  PORT=8080 \
  CHECKPOINT_DISABLE=1 \
  PRISMA_HIDE_UPDATE_MESSAGE=1 \
  WEB_DIST_DIR=/app/apps/web/dist \
  ADMIN_DIST_DIR=/app/apps/admin/dist
COPY --from=prod-deps /app/package.json ./
COPY --from=prod-deps /app/node_modules node_modules
COPY --from=prod-deps /app/apps/api/package.json apps/api/
COPY --from=prod-deps /app/apps/api/node_modules apps/api/node_modules
# Schema, migrations and CLI settings for `prisma migrate deploy` (the Prisma client itself
# is generated into src during the build and bundled into dist).
COPY --from=build /app/apps/api/prisma apps/api/prisma
COPY --from=build /app/apps/api/prisma.config.ts apps/api/
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/apps/admin/dist apps/admin/dist
# Logo storage for STORAGE_DRIVER=local (development only; AWS environments use S3).
RUN mkdir -p /data/storage && chown node:node /data/storage
WORKDIR /app/apps/api
USER node
EXPOSE 8080
# Worker: node dist/worker.js   Migrations: /app/node_modules/.bin/prisma migrate deploy
# Demo data (never production): node dist/seed-dev.js
CMD ["node", "--enable-source-maps", "dist/server.js"]
