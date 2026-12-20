# Phase 0 Handoff Report — System Backbone Ready for Swarm

- **Project:** Data Migration & Governance Workspace (DMGW)
- **Date:** 2026-12-20
- **Status:** **READY FOR SWARM (Phase 1+)**
- **Toolchain Verified:** Node.js `v22.14.0`, pnpm `v12.30.1`, Turborepo `v2.11.17`, Docker `29.10.2` / Compose `v5.8.1` (Windows Native PowerShell)

---

## 1. Repository Tree (Actual Structure)

```text
DMGW/
├── AGENTS.md                           # Multi-Agent Swarm operating guide
├── .gitattributes                      # LF line-ending lock (* text=auto eol=lf)
├── .editorconfig                       # UTF-8, LF, 2-space indent
├── .gitignore
├── .prettierrc / .prettierignore
├── .env.example                        # Docker infra defaults
├── docker-compose.dev.yml              # postgres (:5434), postgres-test tmpfs (:5435), redis (:6379), minio (:9000/:9001), minio-init
├── eslint.config.mjs                   # Shared ESLint 9 flat config
├── package.json                        # Root Turborepo scripts, engines, packageManager
├── pnpm-workspace.yaml                 # Workspaces + pnpm v12 allowBuilds policy
├── turbo.json                          # build, typecheck, lint, test, test:int, test:e2e pipelines
├── tsconfig.base.json                  # strict: true shared TypeScript config
├── docs/
│   ├── baseline/                       # READ-ONLY SSOT (untouched)
│   └── governance/
│       ├── ARCHITECTURE_RULES.md       # Strict Facade, Protected Core Files, Windows rules, DoD
│       ├── CONFLICTS.md                # Master index & versioned escalation protocol
│       ├── PHASE_0_HANDOFF.md          # This handoff report
│       └── conflicts/
│           └── CONFLICTS_v1.0_phase0.md# Resolved Phase 0 conflict archive (Option A)
├── packages/
│   └── shared/                         # @dmgw/shared
│       └── src/
│           ├── enums.ts                # All 48 CHECK-constraint status/type enums + QueueName
│           ├── permissions.ts          # 52 Permission constants + 6 Default Role definitions
│           ├── errors-and-config.ts    # 31 ErrorCodes + 16 Default SystemConfig definitions
│           ├── contracts.ts            # Envelopes, Pagination (Offset/Cursor/LogOffset), Phase 0 DTOs
│           ├── contracts.spec.ts       # Shared contract unit tests
│           └── index.ts
├── apps/
│   ├── backend/                        # @dmgw/backend (NestJS 12 Modular Monolith)
│   │   ├── .env.example
│   │   ├── drizzle.config.ts
│   │   ├── drizzle/
│   │   │   ├── 0000_dmgw_baseline_v1_0.sql  # 100% baseline 53-table DDL, CHECKs, partial indexes, trigger, deferred FKs
│   │   │   └── meta/_journal.json
│   │   ├── jest.config.js / jest.int.config.js / jest-esm-compat.cjs
│   │   ├── src/
│   │   │   ├── main.api.ts             # Entrypoint 1: HTTP API + Swagger + BullMQ Producers + DuckDB httpfs
│   │   │   ├── main.worker.ts          # Entrypoint 2: BullMQ Consumers (3 queues) + DuckDB Ephemeral (no HTTP port)
│   │   │   ├── app.module.ts           # ApiAppModule
│   │   │   ├── worker.module.ts        # WorkerAppModule
│   │   │   ├── worker/worker.processors.ts  # data-heavy, transform-exec, maintenance processors + Redis heartbeat
│   │   │   ├── core/
│   │   │   │   ├── config/env.ts (+ env.spec.ts)
│   │   │   │   ├── common/             # AppError, HttpExceptionFilter, TransformInterceptor, CorrelationIdMiddleware, JsonLoggerService, ZodValidationPipe
│   │   │   │   ├── health/health.controller.ts  # GET /api/v1/health (Postgres, Redis, MinIO, DuckDB)
│   │   │   │   ├── security/           # JwtAuthGuard, PermissionGuard (Layer 1), DomainPolicyGuard (Layer 2: AntiSelfApproval + DraftPublish), ResourceScopeRegistry
│   │   │   │   └── infrastructure/
│   │   │   │       ├── database/       # DatabaseService (TransactionContext + FOR UPDATE), migrate.ts, seed.ts, schema/* (53 tables)
│   │   │   │       ├── redis/redis.module.ts
│   │   │   │       ├── s3/s3.module.ts
│   │   │   │       ├── duckdb/duckdb.module.ts  # DuckDbHttpfsService + DuckDbEphemeralFactory (os.tmpdir())
│   │   │   │       ├── queue/queue.module.ts    # QueueProducerModule (3 queues)
│   │   │   │       ├── idempotency/idempotency.module.ts  # IdempotencyService + @Idempotent() interceptor
│   │   │   │       └── sandbox/sandbox-runner.port.ts     # Phase 6 boundary interface only
│   │   │   └── modules/
│   │   │       ├── iam/                # COMPLETE (9 endpoints + IamFacade)
│   │   │       ├── workspace/          # COMPLETE (14 endpoints + WorkspaceFacade)
│   │   │       ├── config/             # COMPLETE (7 endpoints + ConfigFacade)
│   │   │       ├── audit/              # COMPLETE (1 endpoint + AuditFacade)
│   │   │       ├── dataset/            # SCAFFOLDED (DatasetFacade + controllers/services/dto)
│   │   │       ├── intake/             # SCAFFOLDED (IntakeFacade + controllers/services/dto)
│   │   │       ├── reconciliation/     # SCAFFOLDED (ReconciliationFacade + controllers/services/dto)
│   │   │       ├── change-management/  # SCAFFOLDED (ChangeManagementFacade + controllers/services/dto)
│   │   │       ├── versioning/         # SCAFFOLDED (VersioningFacade + SM-3C guard + controllers/services/dto)
│   │   │       └── pipeline/           # SCAFFOLDED (PipelineFacade + controllers/services/dto)
│   │   └── test/integration/
│   │       ├── global-setup.ts         # Creates dmgw_test_template on postgres-test tmpfs once
│   │       ├── test-db.helper.ts       # createIsolatedTestDb() + createTestApiApp()
│   │       ├── audit-trigger.int-spec.ts
│   │       ├── iam-auth.int-spec.ts
│   │       ├── security-rbac.int-spec.ts
│   │       ├── config-ceiling.int-spec.ts
│   │       ├── transaction-rollback.int-spec.ts
│   │       └── idempotency.int-spec.ts
│   └── web/                            # @dmgw/web (Next.js 15 App Router + Tailwind v4 + TanStack Query)
│       ├── .env.example
│       └── src/
│           ├── lib/env.ts
│           ├── lib/api-client.ts       # Bearer memory token + HttpOnly cookie + single-flight silent refresh
│           ├── providers/app-providers.tsx
│           └── app/
│               ├── layout.tsx / globals.css
│               ├── login/page.tsx      # Real Login UI
│               └── page.tsx            # Protected Workspace Shell (/me + live /health + Logout)
└── e2e/                                # @dmgw/e2e (Playwright Chromium only)
    ├── playwright.config.ts
    ├── fixtures/auth.fixture.ts        # Reusable loginViaUi / loginAsBootstrapAdmin helpers
    └── tests/smoke-auth.spec.ts        # Full Auth + Health + Reload + Logout E2E smoke test
```

---

## 2. Local Infrastructure & Dev Commands

### Ports & Services (`docker-compose.dev.yml`)
- **PostgreSQL Dev (`dmgw-postgres`):** `localhost:5434` (mapped away from `5432` to avoid Windows local Postgres collision), user `dmgw`, db `dmgw`, persistent volume.
- **PostgreSQL Test (`dmgw-postgres-test`):** `localhost:5435`, RAM-only (`tmpfs`), user `dmgw_test`, optimized for parallel Template DB cloning.
- **Redis (`dmgw-redis`):** `localhost:6379`.
- **MinIO (`dmgw-minio` + `dmgw-minio-init`):** S3 API `localhost:9000`, Console `localhost:9001`, default bucket `dmgw-data`. *(Uses `pgsty/minio:latest` & `pgsty/mc:latest` because `minio/minio` was removed from Docker Hub.)*

### Seeded Credentials & Baseline Data (`pnpm db:seed`)
- **Bootstrap System Admin:** `admin@dmgw.local` / `ChangeMe123!` (configurable via `apps/backend/.env`).
- **Permissions:** 52 rows (7 `SYSTEM` including `audit:read_system`, 4 `ORGANIZATION`, 41 `PROJECT`).
- **Roles:** 6 system-defined roles (`SYSTEM_ADMIN`, `ORG_ADMIN`, `PROJECT_ADMIN`, `DATA_OPERATOR`, `DATA_REQUESTER`, `APPROVER`) mapped per approved `CONFLICT-02 Option A`.
- **System Configs:** 16 keys seeded per approved `CONFLICT-04 Option A` (`upload.*`, `dataset.*`, `sandbox.*`, `transform.*`, `pipeline.*`, `lineage.*`, `pagination.*`, `retention.days`, `idempotency.ttl_hours`).

### Standard Commands
```powershell
docker compose -f docker-compose.dev.yml up -d
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm typecheck
pnpm lint
pnpm build
pnpm test
pnpm test:int
pnpm test:e2e
pnpm dev:api      # http://localhost:3001/api/v1 (Swagger: http://localhost:3001/api/docs)
pnpm dev:worker   # BullMQ Worker (heartbeat key in Redis: dmgw:worker:health)
pnpm dev:web      # http://localhost:3000
```

---

## 3. Phase 0 Exit Criteria Verification

| Gate | Command / Check | Result |
| --- | --- | --- |
| Package Install | `pnpm install` | **PASS** (exit 0) |
| Local Infra | `docker compose -f docker-compose.dev.yml up -d` | **PASS** (`postgres`, `postgres-test`, `redis`, `minio` all `healthy`; `minio-init` exited `0`) |
| DB Migration | `pnpm db:migrate` | **PASS** (109 DDL statements: 53 tables, CHECKs, partial indexes, append-only trigger, deferred FKs) |
| Idempotent Seed | `pnpm db:seed` (2 consecutive runs) | **PASS** (identical counts: 52 permissions, 6 roles, 16 system configs, admin id `"1"`) |
| Typecheck | `pnpm typecheck` | **PASS** (5/5 workspace tasks, `strict: true`) |
| Lint | `pnpm lint` | **PASS** (5/5 workspace tasks, 0 errors) |
| Build | `pnpm build` | **PASS** (`@dmgw/shared`, `@dmgw/backend`, `@dmgw/web` Next.js production build) |
| Unit Tests | `pnpm test` | **PASS** (3/3 `@dmgw/shared` + 6/6 `@dmgw/backend`) |
| Integration Tests | `pnpm test:int` | **PASS** (6/6 suites on `postgres-test` tmpfs Template DB cloning) |
| Live API + Worker | `start:api` + `start:worker` + `GET /api/v1/health` | **PASS** (`status: ok` for `postgres`, `redis`, `minio`, `duckdb`; Worker heartbeat verified in Redis) |
| E2E Smoke Test | `pnpm test:e2e` | **PASS** (Playwright Chromium: unauth redirect, error envelope, login, health OK, reload silent refresh, logout) |

---

## 4. Technical Notes & Boundaries for Phase 1+ Swarm

1. **Ready for Parallel Phase 1–8 Development:** All 53 tables exist physically in PostgreSQL and Drizzle ORM (`apps/backend/src/core/infrastructure/database/schema/`). Coding Sub-agents can build `dataset`, `intake`, `reconciliation`, `change-management`, `versioning`, and `pipeline` in parallel without schema collisions.
2. **BIGINT String Serialization (`column-types.ts`):** Drizzle ORM's built-in `bigint()` only supports `'number' | 'bigint'`; Phase 0 provides `bigintId` and `bigintIdentityPk` custom types mapping PostgreSQL `BIGINT` directly to TypeScript `string` for lossless JSON API serialization.
3. **NestJS 12 ESM + Jest 29 (`jest-esm-compat.cjs`):** NestJS 12 ships ESM; `apps/backend/jest-esm-compat.cjs` transparently transforms ESM dependencies for Jest without requiring extra build tooling.
4. **Deferred to Phase 6:** `runtime/python-sandbox` and Docker Socket Proxy are intentionally excluded per Phase 0 scope; `SandboxRunnerPort` (`src/core/infrastructure/sandbox/sandbox-runner.port.ts`) defines the integration boundary.
