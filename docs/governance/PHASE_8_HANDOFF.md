# DMGW Phase 8 & Final MVP Handoff (`Export & Delivery, 90-Day Retention Cron & Final Acceptance`)

- **Date:** `2026-12-21`
- **Status:** **COMPLETE — MVP 100% VERIFIED (`26 / 26` Acceptance Criteria PASS)**
- **Approved Governance Archive:** [`docs/governance/conflicts/CONFLICTS_v1.8_phase8.md`](conflicts/CONFLICTS_v1.8_phase8.md) (registered in [`docs/governance/CONFLICTS.md`](CONFLICTS.md))
- **Acceptance Matrix:** [`docs/governance/MVP_ACCEPTANCE_MATRIX.md`](MVP_ACCEPTANCE_MATRIX.md) (`AC-01` → `AC-26`, **26 / 26 PASS**)

---

## 1. Phase 8 Deliverables Summary

### A. Shared Contracts & Protected Core Amendments (`Wave 1`)
- **`packages/shared/src/contracts.ts` & `contracts.spec.ts`:** Added `EXPORT_DELIVERY_JOB`, `RETENTION_CLEANUP_JOB`, and Phase 8 DTOs (`ExportDeliveryJobPayload`, `CreateExportRequestDto`, `DeliveryArtifactDto` [no `s3Key` leak], `DeliveryDto`, `DeliveryDetailDto`, `ExportAcceptedResponseDto`, `RetentionProjectResultDto`, `RetentionCleanupSummaryDto`).
- **`apps/backend/src/core/security/security.decorators.ts` (`INFO-30`):** Added `'delivery'` to `ResourceScopeType`.
- **Additive Cross-Module Facades (`INFO-33`, 0 new DI cycles):**
  - `WorkspaceFacade.listAllProjects(tx?)`
  - `DatasetFacade.getDatasetIdsByProject(projectId, tx?)`
  - `PipelineFacade.deleteExpiredTransformationRunLogs(projectId, cutoffDate, tx?)`
  - `IntakeFacade.collectAndClearExpiredErrorReports(datasetIds, cutoffDate, tx)`
  - `VersioningFacade.resolveDatasetIdForDelivery(deliveryId, tx?)`

### B. Backend API — Export & Delivery in `versioning` Module (`Wave 2A`)
- **4 Canonical API Spec §3.5 Routes** (`apps/backend/src/modules/versioning/controllers/export.controller.ts` & `services/export.service.ts` & `dto/export.dto.ts`):
  - `POST /api/v1/datasets/:datasetId/exports` (`202 Accepted`, `export:create`, `@Idempotent({ required: false })` finalized inside `TransactionContext`, cross-dataset version ownership check `version.datasetId === datasetId`, `PUBLISHED | SUPERSEDED` status guard, `EXPORT_REQUESTED` Audit, enqueues `EXPORT_DELIVERY_JOB` onto `data-heavy` with `attempts: 3`).
  - `GET /api/v1/datasets/:datasetId/exports` (`200 OK`, `export:read`, ConfigFacade pagination ceiling, filters by `status` / `exportFormat` / `format` / `datasetVersionId`, batch-hydrated metadata & artifacts).
  - `GET /api/v1/exports/:deliveryId` (`200 OK`, `export:read`, DB-backed `'delivery'` anti-IDOR scope, returns all 9 canonical SRS §12.2 Delivery Metadata fields without `s3Key`).
  - `GET /api/v1/exports/:deliveryId/download` (`200 OK`, `export:read`, `'delivery'` anti-IDOR scope, `COMPLETED` guard `409`, `StreamableFile` directly from MinIO without leaking internal S3 URL, sanitized `Content-Disposition` + `X-DMGW-*` metadata headers, `EXPORT_DOWNLOADED` Audit).
- **`versioning.module.ts`:** Registered `ExportController`, `ExportService`, and `'delivery'` scope resolver in `ResourceScopeRegistry`.

### C. Background Worker — Export Streaming & 90-Day Retention Cron (`Wave 2B`)
- **Export Streaming Writer** (`apps/backend/src/modules/versioning/services/export-file-writer.helper.ts` + 5 unit tests):
  - **`CSV`:** UTF-8 BOM (`\uFEFF`) + RFC-4180 escaping, all 7 `SchemaFieldDataType` values serialized cleanly (JSON never emits `[object Object]`), writes full schema header row on 0-row versions.
  - **`XLSX`:** Low-RAM streaming via `ExcelJS.stream.xlsx.WorkbookWriter` with 2 worksheets (`Data` + `_Delivery_Metadata`), handles all 7 types and 0-row versions cleanly.
- **`ExportWorkerService`** (`apps/backend/src/modules/versioning/services/export-worker.service.ts`):
  - Streams Parquet in `5,000`-row batches via `DuckDbEphemeralFactory` (`os.tmpdir()/dmgw-jobs/{jobId}` with `finally` cleanup), computes SHA-256 on disk upload to MinIO, atomically inserts `delivery_artifacts` + marks `deliveries = COMPLETED` + records `DATASET_EXPORTED` `SYSTEM` Audit.
  - Cleans uploaded S3 artifact on DB commit failure (immediate delete with `ArtifactCleanupReason.APPLY_FAILED` fallback).
  - Only transitions `deliveries = FAILED` and emits `EXPORT_FAILED` Audit on the final BullMQ attempt or `UnrecoverableError` (`CONFLICT-33`).
- **`RetentionCleanupService`** (`apps/backend/src/worker/retention-cleanup.service.ts` + 3 unit tests):
  - **0 Drizzle schema imports** — pure Facade orchestration.
  - Daily repeatable job `RETENTION_CLEANUP_JOB` (`schedule:retention-cleanup`, `86_400_000` ms) on `maintenance` queue.
  - Per-project isolated `try/catch`; resolves `retention.days` (`ProjectConfig` override ≤ System 90d fallback).
  - Purges only expired terminal `transformation_run_logs` and clears/enqueues expired terminal `validation_runs.error_report_s3_key` (both `DATA_BATCH` & `CHANGE_SET`) to `pending_artifact_cleanups` (`RETENTION_EXPIRED`) while preserving 100% of immutable official data (`data_batches`, `raw_file_s3_key`, `dataset_versions`, `change_requests`, `change_sets`, `executions`, `audit_events`, `deliveries`, `delivery_artifacts`).
- **`WorkerAppModule` (`worker.module.ts` & `worker.processors.ts`):** Wired `EXPORT_DELIVERY_JOB` and `RETENTION_CLEANUP_JOB` while preserving **0 HTTP controllers (`HLD-2C`)**.

### D. Frontend — SRS Screen 21 Export & Delivery (`Wave 3A`)
- **`apps/web/src/lib/versioning-api.ts`:** Added `createExport` (always attaches `Idempotency-Key`), `listExports`, `getDelivery`, and authenticated `downloadDelivery` (derives download filename directly from `DeliveryArtifactDto.fileName` per `CONFLICT-32`).
- **`apps/web/src/app/projects/[projectId]/datasets/[datasetId]/exports/page.tsx`:** SRS Screen 21 (`<Suspense>`-wrapped `useSearchParams`), RBAC-gated Create Export form (`?versionId` preselection, `OUTDATED` warning banner, `XLSX`/`CSV` selector, optional reason), Smart Polling (`2500ms` while `QUEUED`/`RUNNING`) table, 9-field Delivery Metadata inspector panel, source Version link, and authenticated download.
- **Navigation Links:** Added `Export & Delivery` on Dataset Detail (`datasets/[datasetId]/page.tsx`) and `Export this Version` on Version Detail (`datasets/[datasetId]/versions/[versionId]/page.tsx`).

### E. Integration, E2E & Acceptance Tests (`Waves 3B & 4`)
- **`apps/backend/test/integration/export-delivery.int-spec.ts` (5 tests):** Full XLSX/CSV E2E across all 7 data types, 0-row versions, SHA-256 + `ExcelJS` sheet verification, cross-dataset guard, RBAC (`APPROVER`/`DATA_REQUESTER`), cross-project Anti-IDOR, and final-attempt retry semantics.
- **`apps/backend/test/integration/retention-cleanup.int-spec.ts` (1 comprehensive test):** Project 30d override vs System 90d, active vs terminal runs, `DATA_BATCH` & `CHANGE_SET` error report MinIO sweep, >120d immutable data preservation, `SYSTEM` Audit, and 2nd-run idempotency.
- **`apps/backend/test/integration/mvp-acceptance-gaps.int-spec.ts` (2 tests):** Closes `AC-12` clause 2 (re-import deleted BK -> `INSERT`) and `AC-22` immutability clause (Lineage invariant after `PUT /graph` DAG rewiring).
- **`apps/backend/test/integration/test-db.helper.ts`:** Added per-DB `transformation_runs_id_seq` offset (`setval`) so parallel Jest workers never collide on shared Redis `dmgw:exec-test:{runId}` keys.
- **`e2e/tests/phase8-export-acceptance.spec.ts` (1 full Chromium E2E spec):** Live API + Worker + Web verification of Screen 21 (`XLSX` & `CSV` creation, Smart Polling, Delivery Metadata panel, verified `.xlsx` ZIP & `.csv` UTF-8 BOM downloads, reload persistence, and `DATA_REQUESTER` `403`).

---

## 2. Final MVP Verification Gate Results (All Exit 0)

| Gate | Command / Check | Result |
| --- | --- | --- |
| Infrastructure | `docker compose -f docker-compose.dev.yml ps` | **5 / 5 healthy** (`postgres`, `postgres-test`, `redis`, `minio`, `docker-socket-proxy`) |
| Typecheck | `pnpm typecheck` | **5 / 5 packages PASS** |
| Lint | `pnpm lint` | **5 / 5 packages PASS** |
| Build | `pnpm build` | **3 / 3 builds PASS** (32 Next.js App Router routes + `dist/main.api.js` + `dist/main.worker.js`) |
| Unit Tests | `pnpm test` | **17 / 17 suites, 106 / 106 tests PASS** (11 shared + 95 backend) |
| Integration Tests | `pnpm test:int` | **24 / 24 suites, 65 / 65 tests PASS** (parallel tmpfs Postgres + real MinIO/DuckDB/Docker) |
| Playwright E2E | `pnpm test:e2e` | **9 / 9 Chromium specs PASS** (`smoke-auth` + `phase1`..`phase8`, 2.4m) |
| Baseline SSOT Immutability | `git diff --name-only docs/baseline/` | **0 edits** |
| Strict Service Facade | Cross-module Drizzle schema import scan across 10 modules | **0 violations** |
| Process Isolation (`HLD-2C`) | `WorkerAppModule` controllers + `RetentionCleanupService` schemas | **0 controllers, 0 schema imports** |
| Sandbox & Process Hygiene | `dmgw.managed=true` containers & ports `3000`/`3001` | **0 lingering containers, 0 lingering listeners** |
| Windows Hygiene | CRLF scan & non-sandbox `/tmp/` scan | **0 CRLF files, 0 hardcoded host `/tmp/` paths** |
| Acceptance Traceability | [`MVP_ACCEPTANCE_MATRIX.md`](MVP_ACCEPTANCE_MATRIX.md) | **26 / 26 (`AC-01`..`AC-26`) PASS** |

---

## 3. Knowledge Graph (`graphify`) Final Sync

- **Updated via:** `graphify update .` (incremental AST rebuild, backup folder removed, LF normalized)
- **Artifacts:** `graphify-out/graph.json`, `graphify-out/GRAPH_REPORT.md`, `graphify-out/manifest.json`
- **Final Graph Stats:** **`3,185` nodes**, **`11,110` edges**, **`131` communities**
- **Standard Queries for Post-MVP Maintenance:**
  - `graphify def <Symbol>` / `graphify callers <Symbol> --depth 2` / `graphify importers <file>`
  - `graphify cycles --max-length 5 --top 25` / `graphify query "<question>" --budget 2000 --depth 2`

---

## 4. MVP Completion & Local Operations Quickstart

All 9 implementation phases (**Phase 0 → Phase 8**) of the **DMGW MVP** are complete and verified:

```powershell
# 1. Start infrastructure (Postgres Dev :5434, Test tmpfs :5435, Redis :6379, MinIO :9000/:9001, Docker Socket Proxy 127.0.0.1:2375)
docker compose -f docker-compose.dev.yml up -d

# 2. Build sandbox image (once), migrate & seed idempotently
pnpm sandbox:build
pnpm db:migrate
pnpm db:seed

# 3. Start full local stack (API :3001 + Worker + Web :3000)
pnpm dev:all
# Or separately: pnpm dev:api | pnpm dev:worker | pnpm dev:web
```

- **Swagger / OpenAPI Docs:** `http://localhost:3001/api/docs`
- **Web App:** `http://localhost:3000` (Bootstrap System Admin credentials per [`PHASE_0_HANDOFF.md`](PHASE_0_HANDOFF.md))
- **Out-of-Scope Post-MVP Backlog (Explicitly Deferred per SRS §1.2):** 2-way EAM/ERP connectors, visual Workflow Designer, Polars/SQL/C# runtimes, auto-rerun on `OUTDATED`, and column-level lineage.
