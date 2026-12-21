# syntax=docker/dockerfile:1.7

# -----------------------------------------------------------------------------
# Stage 1: Build @dmgw/shared and Next.js standalone bundle
# -----------------------------------------------------------------------------
FROM node:22-bookworm-slim AS builder

WORKDIR /app
RUN npm install -g pnpm@12.30.1

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/web/package.json apps/web/tsconfig.json apps/web/next.config.ts apps/web/postcss.config.mjs ./apps/web/
COPY apps/backend/package.json ./apps/backend/
COPY e2e/package.json ./e2e/

RUN NODE_OPTIONS="--max-old-space-size=256" pnpm install --frozen-lockfile --trust-lockfile --filter @dmgw/web... --network-concurrency=4 --child-concurrency=1

COPY packages/shared/src ./packages/shared/src
COPY apps/web/src ./apps/web/src

ARG NEXT_PUBLIC_API_BASE_URL=/api/v1
ENV NEXT_PUBLIC_API_BASE_URL=${NEXT_PUBLIC_API_BASE_URL} \
    NEXT_TELEMETRY_DISABLED=1

RUN NODE_OPTIONS="--max-old-space-size=384" pnpm --filter @dmgw/shared build \
    && NODE_OPTIONS="--max-old-space-size=768" pnpm --filter @dmgw/web build \
    && rm -rf /root/.local/share/pnpm/store

# -----------------------------------------------------------------------------
# Stage 2: Minimal non-root Next.js standalone runtime
# -----------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runner

RUN groupadd -g 10001 dmgw \
    && useradd -u 10001 -g 10001 -m -d /home/dmgw -s /usr/sbin/nologin dmgw

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1 \
    HOME=/home/dmgw

COPY --from=builder --chown=10001:10001 /app/apps/web/.next/standalone ./
COPY --from=builder --chown=10001:10001 /app/apps/web/.next/static ./apps/web/.next/static

USER 10001:10001

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || '3000') + '/login').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "apps/web/server.js"]
