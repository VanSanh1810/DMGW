# Baseline Conflicts & Protected Core Amendments — v1.5 (Phase 5)

- **Version:** `v1.5`
- **Phase / Scope:** Phase 5 — Versioning & Audit (`versioning`, `audit`, `idempotency`, `@dmgw/shared`, Screens 5 & 20 UI)
- **Status:** APPROVED (2026-12-20)
- **Created Date:** 2026-12-20
- **Approved By:** Human (Product / Architecture Owner — Option A approved for all items)

---

## Phase 5 Graphify & Baseline Audit Summary

Audited Phase 5 SSOT sections (`SRS §11.1–11.2, §12.1, §14.2, §15 Screens 5 & 20, AC-14/24/26, §17.1`; `HLD §2.3, §3.1–3.2, §5.3, §6.3`; `Database Design` `dataset_versions`, `audit_events`, `idempotency_keys`, `DB-2D/5A/5B`; `State Machines §4.3 SM-3C`; `API Spec §3.3, §3.5, §4.2, API-1A/1B/2B`) and cross-checked Phases 0–4 via `graphify-out/graph.json`:

- **Strict Facade Check (`graph.json`):** `0` cross-module Drizzle schema import violations across all 10 domain modules.
- **AC-24 Coverage Audit (`graph.json` + service scan):** All 13 existing controllers and 18 services from Phases 0–4 emit append-only `AuditFacade.recordEvent()` calls on every critical mutation (`iam`, `workspace`, `config`, `dataset`, `intake`, `reconciliation` incl. `CONFLICT_RESOLVED`/`CONFLICT_RESOLUTION_UPDATED`, `change-management` incl. `CR_APPROVED_APPLIED`, `CS_APPROVED_APPLIED`, `CS_APPROVE_BLOCKED_INCOMPLETE`, `CR_MARKED_UNAVAILABLE`, `CS_MARKED_UNAVAILABLE`, `APPLY_ROLLBACK`, `DATASET_LOCK_RESCUED`). **0 missing AC-24 audit gaps found.**
- **AC-26 Audit Findings:**
  1. All 3 Phase 1–4 mandatory `Idempotency-Key` endpoints (`POST /datasets/:id/imports`, `POST /change-requests/:id/approve`, `POST /change-sets/:id/approve`) enforce required `Idempotency-Key` and atomic persistence in `TransactionContext`.
  2. **Real DI Bug Discovered:** `IdempotencyService` (in `@Global() IdempotencyModule`) injects `@Optional() @Inject(IDEMPOTENCY_TTL_RESOLVER)`, while `ConfigModule` is non-global and not imported by `IdempotencyModule`. Consequently, `ttlResolver` resolves to `undefined` at runtime and silently falls back to hardcoded `24h` instead of reading `idempotency.ttl_hours` from `SystemConfig` (`HLD-4C` / `AC-26`).
  3. **Missing Cleanup Job:** `MaintenanceProcessor` has no scheduled `IDEMPOTENCY_CLEANUP_JOB` to purge expired `idempotency_keys` (`expires_at < NOW()`).

---

## Conflicts & Decisions Requiring Human Approval

### CONFLICT-20: Exact Filter / Projection / Sort Contract for `POST /api/v1/versions/:versionId/rows/query` (`API-2B`)
- **Status:** APPROVED
- **Affected Scope:** `packages/shared`, `apps/backend/src/modules/versioning`, `apps/web` (Screen 5 Data Viewer)
- **Baseline References:**
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.3 (line 112), §4.2 (line 195), `API-2B`
  - `docs/baseline/DMGW High-Level Architecture Design (HLD) v1.0.md` §3.2
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §14.2 (`pagination.data_default_limit = 50`, `pagination.data_max_limit = 200`)
- **Description:**
  API Spec §4.2 illustrates `{ page, limit, sort: [{ field, direction }], filters: [{ field, op: "EQ" | "IN", value }] }` and response `{ data: { columns, rows }, meta: { page, limit, total, totalPages } }`, but does not specify:
  1. Optional `columns?: string[]` projection for DuckDB Parquet column pruning,
  2. Full operator allowlist (`EQ`, `NEQ`, `IN`, `CONTAINS`, `GTE`, `LTE`, `IS_NULL`, `IS_NOT_NULL`) and optional `search?: string`,
  3. Default deterministic ordering when `sort` is omitted, `JSON` column sort behavior, and 0-row Parquet handling.
- **Proposed Options:**
  - **Option A (Recommended):**
    - `QueryVersionRowsRequestDto`:
      - `page?: number` (default `1`, min `1`); `limit?: number` (default from `ConfigFacade` `pagination.data_default_limit` = 50, max enforced dynamically from `pagination.data_max_limit` = 200; exceeding returns `400 VALIDATION_ERROR`).
      - `columns?: string[]` (optional non-empty array; every name MUST match `schema.fieldsDefinition` allowlist else `400 VALIDATION_ERROR`; omitted = all schema columns in schema order).
      - `sort?: Array<{ field: string; direction: 'ASC' | 'DESC' }>` (every `field` validated against schema allowlist; forbids sorting on `JSON` columns -> `400 VALIDATION_ERROR`; omitted defaults to `businessKeyColumns ASC`).
      - `filters?: Array<{ field: string; op: 'EQ' | 'NEQ' | 'IN' | 'CONTAINS' | 'GTE' | 'LTE' | 'IS_NULL' | 'IS_NOT_NULL'; value?: string | number | boolean | Array<string | number | boolean> | null }>` (strictly schema-allowlisted `field`, operator/value validated against `SchemaFieldDataType`, identifiers double-quoted only after allowlist match, all values escaped/cast safely against SQL injection).
      - `search?: string` (optional escaped `ILIKE` across `businessKeyColumns` cast to `VARCHAR`).
    - Response `QueryVersionRowsResponseDto`: `{ versionId, datasetId, schemaVersionId, businessKeyColumns, columns, rows }` with `{ page, limit, total, totalPages }` in `meta` (strict superset of API Spec §4.2).
    - Empty/0-row Parquet snapshots validate allowlists and return `{ ..., columns, rows: [] }` with `total: 0, totalPages: 0` cleanly.
  - **Option B:** Restrict filters strictly to `EQ` and `IN` with no `columns` projection, range operators, `CONTAINS`, or `search`.
- **Approved Decision:** **Option A** (Approved 2026-12-20).

---

### CONFLICT-21: `GET /api/v1/versions/:versionId/changes` — Metadata & Provenance Summary vs Synchronous Parquet-to-Parquet Diff
- **Status:** APPROVED
- **Affected Scope:** `packages/shared`, `apps/backend/src/modules/versioning`, `apps/backend/src/modules/change-management` (`ChangeManagementFacade`), `apps/backend/src/modules/pipeline` (`PipelineFacade`), `apps/web` (Screen 5 Changes tab)
- **Baseline References:**
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.3 (line 113)
  - `docs/baseline/DMGW_Database_Design_v1.0_Final.md` `dataset_versions` (`DB-2D`)
  - `docs/baseline/DMGW High-Level Architecture Design (HLD) v1.0.md` §3.2
- **Description:**
  API Spec §3.3 states `GET /api/v1/versions/:versionId/changes` returns `changeSummary` and diff access details against `parentVersionId`, without specifying whether the API should run a synchronous full-table Parquet join between `versionId` and `parentVersionId` (risky for 500k-row datasets on stateless API Server) or return `changeSummary`, `parentVersion` comparison metadata, and hydrated provenance pointing to the source CR/CS diff query endpoints.
- **Proposed Options:**
  - **Option A (Recommended):** Fast deterministic metadata & provenance response (no synchronous full Parquet-to-Parquet diff join on API Server): returns `versionId`, `datasetId`, `versionNumber`, `parentVersionId`, `parentVersion` summary (`null` for v1), `schemaVersionId`, `schemaVersionNumber`, `schemaChangedFromParent`, `operationType`, `changeSummary` (`DatasetVersionChangeSummaryDto | null`), and hydrated `provenance`:
    - `CR_APPLY`: source Change Request summary (`id`, `sourceType`, `status`, `requesterId`, `requesterName`, `requestReason`, `sourceBatchId`, `reconciliationId`, `submittedAt`, `itemsQueryEndpoint`).
    - `CS_APPLY`: source Change Set summary (`id`, `status`, `createdBy`, `createdByName`, `submittedAt`) + list of `appliedChangeRequests` with each CR's summary and `itemsQueryEndpoint`.
    - `TRANSFORMATION_PUBLISH`: execution provenance stub (`sourceExecutionId`, `transformationVersionId`, hydrated via `PipelineFacade` when execution exists in Phase 6–7).
  - **Option B:** Compute synchronous DuckDB `httpfs` full outer join between `versionId` and `parentVersionId` Parquets inside `GET /versions/:versionId/changes`.
- **Approved Decision:** **Option A** (Approved 2026-12-20).

---

### CONFLICT-22: Audit Query Parameters, Single-Event Detail Endpoint & Scope-Aware UI Routes
- **Status:** APPROVED
- **Affected Scope:** `packages/shared`, `apps/backend/src/modules/audit`, `apps/web` (Screen 20)
- **Baseline References:**
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.5 (line 184)
  - `docs/baseline/DMGW_Database_Design_v1.0_Final.md` `audit_events` (`DB-5A`, `DB-5B`)
  - `docs/governance/conflicts/CONFLICTS_v1.0_phase0.md` (`CONFLICT-03`: `audit:read_system`)
- **Description:**
  1. API Spec §3.5 lists `GET /api/v1/audit-events` with `?projectId, ?organizationId, ?resourceType, ?resourceId, ?actorId, ?action, ?correlationId, ?from, ?to` and does not list `actorType`, `systemActorName`, or `GET /api/v1/audit-events/:eventId`.
  2. `audit_events` schema uses `resource_type`, `resource_id`, `before_value`, `after_value`, `reason`, `correlation_id`, `actor_type`, `actor_id`, `system_actor_name` (there is no `metadata` column in the baseline SQL DDL).
  3. Phase 5 requirements include filtering by `actorType` (`USER` | `SYSTEM`), date range, and viewing detailed event payloads on Screen 20 at both Admin and Project levels.
- **Proposed Options:**
  - **Option A (Recommended):**
    - Keep `GET /api/v1/audit-events` 100% backward-compatible with Phase 0 & API Spec §3.5 while adding `actorType` (`USER` | `SYSTEM`) and `systemActorName` filters, dynamically enforcing `pagination.default_limit`/`pagination.max_limit` from `ConfigFacade`, accepting additive aliases (`entityType` -> `resourceType`, `entityId` -> `resourceId`, `fromDate` -> `from`, `toDate` -> `to` when canonical param is omitted), and enriching returned items with optional `actorName`/`actorEmail` via `IamFacade.getUsersByIds`.
    - Add additive `GET /api/v1/audit-events/:eventId` enforcing the exact same RBAC & anti-IDOR scope resolution against the target event's `projectId`/`organizationId` (`audit:read_system` for system events; `audit:read_org`/`audit:read` for org/project events).
    - Expose Screen 20 at both `/admin/audit` (requires `audit:read_system`) and `/projects/[projectId]/audit` (requires `audit:read`, org `audit:read_org`, or `audit:read_system`), sharing one reusable `AuditHistoryView` component.
  - **Option B:** Keep only `GET /api/v1/audit-events` with no `:eventId` detail endpoint and only `/admin/audit`.
- **Approved Decision:** **Option A** (Approved 2026-12-20).

---

### CONFLICT-23: `AC-26` Dynamic `idempotency.ttl_hours` DI Fix & `IDEMPOTENCY_CLEANUP_JOB` Placement (Phase 5 vs Phase 8)
- **Status:** APPROVED
- **Affected Scope:** `apps/backend/src/core/infrastructure/idempotency/idempotency.module.ts`, `apps/backend/src/modules/config/config.module.ts`, `apps/backend/src/worker.module.ts`, `apps/backend/src/worker/worker.processors.ts`, `packages/shared/src/contracts.ts`
- **Baseline References:**
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §17.1 (Phase 5 explicitly includes `Concurrency Control & Idempotency`), `AC-26`
  - `docs/baseline/DMGW High-Level Architecture Design (HLD) v1.0.md` §2.3 (`maintenance` queue), §5.3 (`HLD-4C`: TTL from `SystemConfig`, periodic cleanup on `maintenance`)
- **Description:**
  1. In Phase 0, `IdempotencyService` in `@Global() IdempotencyModule` cannot resolve `IDEMPOTENCY_TTL_RESOLVER` exported from non-global `ConfigModule`, causing runtime fallback to hardcoded 24h (`AC-26` gap).
  2. HLD §2.3 & §5.3 require periodic cleanup of expired `idempotency_keys` on queue `maintenance`, whereas 90-day Retention for logs and batch error reports belongs to Phase 8.
- **Proposed Options:**
  - **Option A (Recommended):**
    - Add `registerTtlResolver(resolver: IdempotencyTtlResolver)` on `IdempotencyService` and wire it in `ConfigModule.onModuleInit` (zero circular module dependency; keeps `core/infrastructure` decoupled from `modules/config` and `WorkerAppModule` 0-controller).
    - Add `IdempotencyService.cleanupExpiredKeys(now?: Date): Promise<number>` (`DELETE FROM idempotency_keys WHERE expires_at <= now`) and register `IDEMPOTENCY_CLEANUP_JOB` in `MaintenanceProcessor` + `WorkerHeartbeatService` (every 3600s) with `IdempotencyService` added directly to `WorkerAppModule` providers (preserving `HLD-2C` 0 HTTP controllers).
    - Keep 90-day Retention cleanup strictly deferred to Phase 8.
    - Dynamically read `pagination.default_limit`/`pagination.max_limit` in `AuditController` & `VersioningController` (and `pagination.data_default_limit`/`pagination.data_max_limit` in `POST /versions/:versionId/rows/query`).
  - **Option B:** Fix only the `IDEMPOTENCY_TTL_RESOLVER` wiring in Phase 5 and defer `IDEMPOTENCY_CLEANUP_JOB` to Phase 8.
- **Approved Decision:** **Option A** (Approved 2026-12-20).

---

## Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)

1. **`INFO-19` (`apps/backend/src/core/security/security.decorators.ts`):** Add `| 'datasetVersion'` to `ResourceScopeType` union (1-line additive change, same pattern as `INFO-05`, `INFO-08`, `INFO-13`) so `VersioningModule` registers its anti-IDOR scope resolver in `ResourceScopeRegistry`.
2. **`INFO-20` (Core Idempotency & Worker Registration):** Additive `registerTtlResolver` + `cleanupExpiredKeys` on `IdempotencyService`, `ConfigModule.onModuleInit` wiring, `IdempotencyService` provider in controller-free `WorkerAppModule`, and `IDEMPOTENCY_CLEANUP_JOB` handler/scheduler in `worker.processors.ts`. Zero schema/DDL changes.
3. **`INFO-21` (`packages/shared/src/contracts.ts` & Read-Only Cross-Module Facades):**
   - Additive Phase 5 DTOs (`DatasetVersionDetailDto`, `DatasetVersionChangesDto`, `QueryVersionRowsRequestDto`, `QueryVersionRowsResponseDto`, `VersionRowFilterDto`, `AuditEventListQueryDto`, `IDEMPOTENCY_CLEANUP_JOB`) without breaking Phase 0–4 contracts.
   - Minimal read-only Facade methods for Strict Facade provenance hydration:
     - `ChangeManagementFacade.getChangeRequestProvenanceByIds` & `getChangeSetProvenanceById`
     - `PipelineFacade.getExecutionProvenanceById`
     - `VersioningFacade.resolveDatasetIdForVersion`
   - Wrap `VersioningModule` imports in `forwardRef(...)` where circular DI paths exist (confirmed by `graphify cycles` & `graphify importers`: `dataset.module.ts`, `reconciliation.module.ts`, `change-management.module.ts` import `VersioningModule`).
