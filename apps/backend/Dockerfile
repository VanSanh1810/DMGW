# syntax=docker/dockerfile:1.7

# -----------------------------------------------------------------------------
# Stage 1: Production-only dependencies (clean layer, zero devDependencies)
# -----------------------------------------------------------------------------
FROM node:22-bookworm-slim AS prod-deps

WORKDIR /app
RUN npm install -g pnpm@12.30.1

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/backend/package.json ./apps/backend/
COPY apps/web/package.json ./apps/web/
COPY e2e/package.json ./e2e/

RUN NODE_OPTIONS="--max-old-space-size=256" pnpm install \
    --frozen-lockfile --trust-lockfile --prod --ignore-scripts \
    --filter @dmgw/backend... \
    --network-concurrency=4 --child-concurrency=1

# -----------------------------------------------------------------------------
# Stage 2: Build @dmgw/shared and @dmgw/backend (builds sequentially atop prod-deps)
# -----------------------------------------------------------------------------
FROM prod-deps AS builder

COPY tsconfig.base.json ./
COPY packages/shared/tsconfig.json ./packages/shared/
COPY apps/backend/tsconfig.json apps/backend/tsconfig.build.json ./apps/backend/

RUN NODE_OPTIONS="--max-old-space-size=256" pnpm install \
    --frozen-lockfile --trust-lockfile --ignore-scripts \
    --filter @dmgw/backend... \
    --network-concurrency=4 --child-concurrency=1

COPY packages/shared/src ./packages/shared/src
COPY apps/backend/src ./apps/backend/src
COPY apps/backend/drizzle ./apps/backend/drizzle

RUN NODE_OPTIONS="--max-old-space-size=384" pnpm --filter @dmgw/shared build \
    && NODE_OPTIONS="--max-old-space-size=512" pnpm --filter @dmgw/backend build

# -----------------------------------------------------------------------------
# Stage 3: Minimal runtime image (1 image -> api, worker, migrate, seed)
# Runs as non-root UID/GID 10001:10001 matching dmgw-py-runtime:1.0.0 sandbox
# -----------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runner

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 10001 dmgw \
    && useradd -u 10001 -g 10001 -m -d /home/dmgw -s /usr/sbin/nologin dmgw

WORKDIR /app

COPY --from=prod-deps --chown=10001:10001 /app/package.json ./package.json
COPY --from=prod-deps --chown=10001:10001 /app/node_modules ./node_modules
COPY --from=prod-deps --chown=10001:10001 /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=prod-deps --chown=10001:10001 /app/apps/backend/package.json ./apps/backend/package.json
COPY --from=prod-deps --chown=10001:10001 /app/apps/backend/node_modules ./apps/backend/node_modules

COPY --from=builder --chown=10001:10001 /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=10001:10001 /app/apps/backend/dist ./apps/backend/dist
COPY --from=builder --chown=10001:10001 /app/apps/backend/drizzle ./apps/backend/drizzle

WORKDIR /app/apps/backend
ENV NODE_ENV=production \
    HOME=/home/dmgw

USER 10001:10001

# Pre-install DuckDB httpfs extension into /home/dmgw/.duckdb so internal:true prod networks work 100% offline
RUN node -e "const { DuckDBInstance } = require('@duckdb/node-api'); (async () => { const inst = await DuckDBInstance.create(':memory:'); const conn = await inst.connect(); try { await conn.run('INSTALL httpfs; LOAD httpfs;'); } finally { conn.closeSync(); inst.closeSync(); } })().catch((e) => { console.error(e); process.exit(1); });"

EXPOSE 3001

HEALTHCHECK --interval=15s --timeout=5s --start-period=25s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.API_PORT || '3001') + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "dist/main.api.js"]
