# Phase 8 Baseline Conflicts & Protected Core Amendments (`v1.8`)

- **Phase:** Phase 8 — Export & Delivery, 90-Day Retention Cron & Final MVP Acceptance (`AC-01`..`AC-26`)
- **Date Logged:** 2026-12-21
- **Status:** **APPROVED** *(Approved by Human on 2026-12-21 — Option A for `CONFLICT-32`..`35` with refinements + `INFO-30`..`33`)*
- **Master Index:** Registered in [`docs/governance/CONFLICTS.md`](../CONFLICTS.md)

---

## Graphify & Baseline Audit Summary (Step 0)

- **Knowledge Graph:** `graphify-out/graph.json` (`3,003` nodes, `10,379` edges, `113` communities — refreshed after Phase 7).
- **DI Cycles Check (`graphify cycles --max-length 5 --top 25`):** 25 existing module/type edges (all resolved cleanly via NestJS `forwardRef(() => ...)` or type-only imports). Phase 8 adds **0 new module import cycles** (`ExportController`/`ExportService` live inside existing `VersioningModule`; `AuditModule` is `@Global()`; `ExportWorkerService` and `RetentionCleanupService` are registered directly on controller-free `WorkerAppModule`).
- **Strict Service Facade Verification:** `versioning` owns `dataset_versions`, `deliveries`, `delivery_artifacts`. `RetentionCleanupService` (`src/worker/`) imports **0 Drizzle schemas** and delegates strictly to `WorkspaceFacade`, `ConfigFacade`, `PipelineFacade`, `IntakeFacade` (which uses `DatasetFacade.getDatasetIdsByProject`), `ArtifactCleanupService`, and `AuditFacade`.
- **53-Table DDL Verification:** Zero DDL/migration changes required — `deliveries`, `delivery_artifacts`, `pending_artifact_cleanups` (already includes `'RETENTION_EXPIRED'` and `'APPLY_FAILED'`), `transformation_run_logs` (already has `idx_transformation_run_logs_created_at`), and `validation_runs` are physically complete from Phase 0.

---

## Baseline Conflicts & Contract Decisions Requiring Approval

### CONFLICT-32: Delivery Metadata Contract (`SRS §12.2` / `AC-25` vs `deliveries` DDL & API Spec §3.5) + XLSX/CSV Metadata Embedding
- **Status:** APPROVED (2026-12-21)
- **Affected Scope:** `packages/shared`, `apps/backend/src/modules/versioning` (Export API & Worker), `apps/web` (Screen 21)
- **Baseline References:**
  - `docs/baseline/DMGW_PostgreSQL_Schema_v1.0_Final.sql` lines 856–888 (`deliveries`, `delivery_artifacts`)
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §12.2 & §16 `AC-25`
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.5 (lines 185–188)
- **Description:**
  1. `DMGW_PostgreSQL_Schema_v1.0_Final.sql` defines `deliveries` with strictly 11 columns (`id`, `dataset_id`, `dataset_version_id`, `export_format`, `status`, `bullmq_job_id`, `error_summary`, `exported_by`, `exported_at`, `completed_at`, `updated_at`) and `delivery_artifacts` with 8 columns (`id`, `delivery_id`, `file_name`, `s3_key`, `file_size_bytes`, `file_checksum`, `record_count`, `created_at`). There are **no** `target_system`, `delivery_note`, or `package_name` columns in the 53-table baseline DDL.
  2. `SRS §12.2` defines Delivery Metadata as the 9 canonical structured fields: *Delivery ID, Dataset ID, Dataset Version ID, Export Format, Exported By, Exported At, File Name, File Checksum, Record Count*, and `API Spec §3.5` defines `POST /api/v1/datasets/:datasetId/exports` request body as `{ datasetVersionId, exportFormat: 'XLSX' | 'CSV' }`.
  3. Baseline docs do not prescribe the exact internal worksheet/header format for embedding Delivery Metadata into exported `.xlsx` vs `.csv` files (`AC-25`).
- **Proposed Options:**
  - **Option A (Recommended — Zero DDL Change, 100% SSOT-Faithful):**
    1. Keep the 53-table DDL **100% frozen** (0 schema migrations).
    2. `POST /api/v1/datasets/:datasetId/exports` accepts `{ datasetVersionId: BigIntId, exportFormat: 'XLSX' | 'CSV', reason?: string }` (where optional `reason` ≤ 500 chars is recorded in `AuditEvent.reason` / `afterValue` for operator context without altering `deliveries` DDL).
    3. `DeliveryDto` / `DeliveryDetailDto` return all 9 canonical SRS §12.2 Delivery Metadata fields plus hydrated Dataset/Version/Actor provenance (`datasetCode`, `datasetName`, `versionNumber`, `versionStatus`, `versionContentHash`, `isOutdated`, `schemaVersionId`, `schemaVersionNumber`, `exportedByName`, `exportedByEmail`, `artifacts[]`).
    4. **File Format & Metadata Embedding (`AC-25`):**
       - **`XLSX`** (`ExcelJS.stream.xlsx.WorkbookWriter` for low-RAM streaming on Windows 8 GB): Worksheet 1 `Data` writes schema-ordered header + rows across all 7 `SchemaFieldDataType`s (still writes header row on 0-row versions); Worksheet 2 `_Delivery_Metadata` writes canonical key-value pairs (`deliveryId`, `datasetId`, `datasetCode`, `datasetName`, `datasetVersionId`, `versionNumber`, `versionStatus`, `versionContentHash`, `schemaVersionId`, `exportFormat`, `recordCount`, `exportedBy`, `exportedAt`).
       - **`CSV`**: UTF-8 with BOM (`\uFEFF`, matching Phase 2 `CONFLICT-08`), pure RFC-4180 rectangular CSV (schema-ordered header + data rows, no leading comment lines that would break Excel/EAM/ERP parsers); full Delivery Metadata is stored in `deliveries` + `delivery_artifacts` and surfaced via HTTP download response headers (`X-DMGW-Delivery-Id`, `X-DMGW-Dataset-Version-Id`, `X-DMGW-File-Checksum`, `X-DMGW-Record-Count`).
- **Approved Decision:** **Option A — APPROVED (2026-12-21)** with mandatory refinements:
  1. Serialize all 7 `SchemaFieldDataType` values cleanly (never emit `[object Object]` for `JSON` cells) and still write full header row + `_Delivery_Metadata` sheet on **0-row** versions.
  2. Frontend (`apps/web`) derives the downloaded filename directly from `DeliveryArtifactDto.fileName` (avoiding CORS header exposure reliance or modifying `main.api.ts`).

---

### CONFLICT-33: Export Idempotency, Lifecycle/Failure S3 Cleanup Reason, `APPROVER` Download Permission & Audit Actions
- **Status:** APPROVED (2026-12-21)
- **Affected Scope:** `apps/backend/src/modules/versioning` (`ExportController`, `ExportService`, `ExportWorkerService`)
- **Baseline References:**
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.5 (lines 185–188), `API-1D`
  - `docs/baseline/DMGW_State_Machines_v1.0_Final.md` §4.4 (`deliveries`: `QUEUED -> RUNNING -> COMPLETED | FAILED`)
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §3.2 RBAC Matrix, §12.1, `AC-23`, `AC-24`, `AC-26`
  - `docs/baseline/DMGW_PostgreSQL_Schema_v1.0_Final.sql` line 218 (`chk_pending_cleanups_reason`)
  - `packages/shared/src/permissions.ts` (`export:create`, `export:read`)
- **Description:**
  1. **Idempotency:** `API Spec §3.5` lists `Idempotency-Key: —` for `POST /datasets/:datasetId/exports`, whereas `AC-26` requires Idempotency-Key protection on critical writes.
  2. **Status Enum:** Physical DDL uses `QUEUED | RUNNING | COMPLETED | FAILED` (not `PENDING`/`READY`).
  3. **Partial S3 Upload Failure Cleanup:** `pending_artifact_cleanups.reason_type` CHECK constraint allows only `('DRAFT_REPLACED', 'DRAFT_REJECTED', 'APPLY_FAILED', 'RETENTION_EXPIRED', 'EXEC_TEST_TEMP')` — there is no `'EXPORT_FAILED'` literal.
  4. **RBAC on Download (`APPROVER`):** `SRS §3.2` gives `APPROVER` "Chỉ xem" on Export & Delivery, and `API Spec §3.5` + seeded `packages/shared/src/permissions.ts` grant `APPROVER` `export:read` (used by `GET /datasets/:id/exports`, `GET /exports/:deliveryId`, and `GET /exports/:deliveryId/download`) while denying `export:create`; `DATA_REQUESTER` has neither permission (`403 FORBIDDEN`).
  5. **Audit Actions:** `State Machines §4.4` names completion audit `DATASET_EXPORTED`, while request/failure/download action names are not enumerated.
- **Proposed Options:**
  - **Option A (Recommended):**
    1. Apply `@Idempotent({ required: false })` on `POST /api/v1/datasets/:datasetId/exports` with atomic `IdempotencyService.markCompleted(..., tx)` inside the creation `TransactionContext` (preserves API Spec §3.5 optionality while fulfilling `AC-26`; Screen 21 always sends `Idempotency-Key`).
    2. Use canonical 4 API Spec routes and exact DDL status lifecycle (`QUEUED -> RUNNING -> COMPLETED | FAILED`; only `PUBLISHED | SUPERSEDED` versions allowed; `GET /exports/:deliveryId/download` requires `status === 'COMPLETED'` else `409 INVALID_STATE_TRANSITION`, streams via `StreamableFile` with sanitized `Content-Disposition`, `Content-Type`, `Content-Length`, and `X-DMGW-*` metadata headers without exposing internal MinIO URLs).
    3. Keep exact seeded RBAC: `export:create` (`PROJECT_ADMIN`, `DATA_OPERATOR`) on `POST`; `export:read` (`PROJECT_ADMIN`, `DATA_OPERATOR`, `APPROVER`) on `GET` list/detail/download; `DATA_REQUESTER` receives `403`.
    4. Worker retry policy per `HLD §6.2` & `State Machines §4.4`: `attempts: 3` (2 auto-retries `5s -> 15s`) for transient errors; `UnrecoverableError` for missing version/schema. If DB commit fails after S3 upload, attempt immediate `s3Service.deleteObject(s3Key)` and on delete error enqueue `ArtifactCleanupService.recordPendingCleanup({ s3Key, reasonType: ArtifactCleanupReason.APPLY_FAILED, lastError: 'EXPORT_COMMIT_FAILED: ...' })` (zero DDL edit).
    5. Standardized Audit actions: `EXPORT_REQUESTED` (`USER`), `DATASET_EXPORTED` (`SYSTEM` `'export-worker'`, matching State Machines §4.4), `EXPORT_FAILED` (`SYSTEM` `'export-worker'`), and `EXPORT_DOWNLOADED` (`USER`).
  - **Option B:** Require `@Idempotent({ required: true })` (breaks callers omitting the header per API Spec §3.5) and alter `pending_artifact_cleanups` CHECK constraint to add `'EXPORT_FAILED'`.
- **Approved Decision:** **Option A — APPROVED (2026-12-21)** with mandatory refinements:
  1. Explicitly verify `datasetVersion.datasetId === datasetId` on `POST /datasets/:datasetId/exports` to prevent cross-dataset export.
  2. With BullMQ retry policy `attempts: 3`, `ExportWorkerService` only transitions `deliveries.status = 'FAILED'` and emits `EXPORT_FAILED` Audit on the **final attempt** or on `UnrecoverableError` (never marking `FAILED` prematurely while BullMQ retries remain).

---

### CONFLICT-34: 90-Day Retention Cron Scope (`DATA_BATCH` vs `CHANGE_SET` Error Reports, Terminal Runs Guard & Audit Granularity)
- **Status:** APPROVED (2026-12-21)
- **Affected Scope:** `apps/backend/src/worker/retention-cleanup.service.ts`, `IntakeFacade`, `PipelineFacade`, `MaintenanceProcessor`
- **Baseline References:**
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §14.2 (Retention Policy)
  - `docs/baseline/DMGW_Database_Design_v1.0_Final.md` `DB-4D`, `pending_artifact_cleanups`
  - `docs/baseline/DMGW High-Level Architecture Design (HLD) v1.0.md` §3.3 & §6.3
  - `packages/shared/src/errors-and-config.ts` (`retention.days`: default `90`, `maxCeilingValue: 90`, `isOverridableByProject: true`)
- **Description:**
  1. `SRS §14.2` specifies `retention.days` (System default 90, overridable per Project ≤ 90) cleans technical logs (`transformation_run_logs`) and validation error reports while preserving immutable official data (`data_batches.raw_file_s3_key`, `dataset_versions`, `change_requests`, `change_sets`, `executions`, `audit_events`, `delivery_artifacts`).
  2. Both `DATA_BATCH` and `CHANGE_SET` validation runs store ephemeral CSV error reports in `validation_runs.error_report_s3_key`. Baseline docs mention *"báo cáo lỗi Batch"* in §14.2 without explicitly stating whether expired `CHANGE_SET` `validation_runs.error_report_s3_key` files are also cleaned.
  3. Cutoff timestamp and active-run guard need explicit specification so active runs (`QUEUED | RUNNING | CANCELLING`) never lose live logs.
- **Proposed Options:**
  - **Option A (Recommended):**
    1. Daily repeatable job `RETENTION_CLEANUP_JOB` (`schedule:retention-cleanup`, every `86_400_000` ms) on `maintenance` queue iterates all projects (`WorkspaceFacade.listAllProjects()`), resolves effective `retention.days` per project via `ConfigFacade.getEffectiveProjectConfigValue(projectId, SystemConfigKey.RETENTION_DAYS)` (fallback 90), and computes `cutoffDate = new Date(now - retentionDays * 86_400_000)`.
    2. **Logs (`PipelineFacade.deleteExpiredTransformationRunLogs`):** Delete `transformation_run_logs` where `created_at < cutoffDate` AND parent `transformation_runs` belongs to the project AND `transformation_runs.status IN ('SUCCESS', 'FAILED', 'TIMEOUT', 'CANCELLED', 'SYSTEM_ERROR')` (never touching active runs).
    3. **Error Reports (`IntakeFacade.collectAndClearExpiredErrorReports`):** Inside `DatabaseService.withTransaction`, find terminal `validation_runs` (`status IN ('PASSED', 'FAILED', 'SYSTEM_ERROR')`, covering **both** `DATA_BATCH` and `CHANGE_SET` error CSV artifacts) in that project's datasets (`DatasetFacade.getDatasetIdsByProject`) where `error_report_s3_key IS NOT NULL` AND `COALESCE(completed_at, executed_at) < cutoffDate`; enqueue each S3 key to `ArtifactCleanupService.recordPendingCleanup({ s3Key, reasonType: ArtifactCleanupReason.RETENTION_EXPIRED }, tx)` and clear `error_report_s3_key = NULL` (keeping `validation_runs` rows, `error_summary` JSONB, `data_batches`, `raw_file_s3_key`, and all official data 100% intact).
    4. Emit 1 `SYSTEM` Audit event (`RETENTION_CLEANUP_COMPLETED`, `systemActorName: 'retention-worker'`, `resourceType: 'PROJECT'`, `resourceId: projectId`) per project whenever `deletedLogsCount > 0 || queuedErrorReportsCount > 0` (avoiding noisy empty daily audit spam).
  - **Option B:** Restrict `error_report_s3_key` cleanup strictly to `target_type = 'DATA_BATCH'`, leaving `CHANGE_SET` error CSVs permanently on MinIO.
- **Approved Decision:** **Option A — APPROVED (2026-12-21)** with mandatory refinements:
  1. Wrap per-project execution in `RetentionCleanupService` with isolated `try/catch` so a failure on one Project never aborts cleanup for remaining Projects.
  2. Assert **idempotency** in `retention-cleanup.int-spec.ts` by running `RetentionCleanupService` twice consecutively (second run returns 0 deletions/enqueues and creates no duplicate rows in `pending_artifact_cleanups`).
  3. Clean DI boundary: `IntakeFacade.collectAndClearExpiredErrorReports(datasetIds: string[], cutoffDate: Date, tx: TransactionContext): Promise<string[]>` receives `datasetIds` from `RetentionCleanupService` (via `DatasetFacade.getDatasetIdsByProject`) so `IntakeModule` requires 0 module import changes; `RetentionCleanupService` enqueues returned `s3Keys` to `ArtifactCleanupService.recordPendingCleanup(..., tx)` inside the same transaction.

---

### CONFLICT-35: Preliminary `AC-01` → `AC-26` Audit & 2 Minor Acceptance Test Coverage Gaps (`AC-12` & `AC-22`)
- **Status:** APPROVED (2026-12-21)
- **Affected Scope:** `apps/backend/test/integration/mvp-acceptance-gaps.int-spec.ts`, `docs/governance/MVP_ACCEPTANCE_MATRIX.md`
- **Baseline References:** `docs/baseline/DMGW_SRS_v1.0_Final.md` §16 (`AC-01`..`AC-26`)
- **Description:**
  A full audit of all 21 existing integration suites (`57` tests), 15 unit suites (`97` tests), and 8 Playwright E2E specs confirmed **0 functional bugs** in Phases 0–7, with **23/26 ACs already 100% covered**, **1 AC (`AC-25`)** scoped to Phase 8 Export, and **2 subtle sub-assertions** not yet explicitly asserted in automated tests:
  1. **`AC-12` (second clause):** Deleting a record in v2 is verified (`change-requests-apply.int-spec.ts:714`), but **re-importing the previously deleted Business Key in a later batch and verifying Reconciliation classifies it as `INSERT`** is not yet explicitly asserted.
  2. **`AC-22` (immutability clause):** Lazy Lineage from `Execution History` is verified (`pipeline-dag-lineage.int-spec.ts` Scenario 5), but **verifying Lineage remains identical after modifying/rewiring the Pipeline DAG (`PUT /graph`)** is not yet explicitly asserted.
- **Proposed Options:**
  - **Option A (Recommended):** Keep all Phase 0–7 production code untouched and add a compact, isolated integration test file `apps/backend/test/integration/mvp-acceptance-gaps.int-spec.ts` explicitly asserting both `AC-12` (re-appearing deleted BK -> `INSERT`) and `AC-22` (Lineage unaffected after `PUT /graph` DAG mutation), bringing `MVP_ACCEPTANCE_MATRIX.md` to verified **26/26 (100%)**.
  - **Option B:** Document those two clauses via code inspection only without adding explicit automated integration assertions.
- **Approved Decision:** **Option A — APPROVED (2026-12-21)** — keep all Phase 0–7 production code untouched; add `apps/backend/test/integration/mvp-acceptance-gaps.int-spec.ts` covering both `AC-12` (re-import deleted BK -> `INSERT`) and `AC-22` (Lineage invariant after `PUT /graph`).

---

## Additive Protected Core & Facade Amendments Requiring Approval (`INFO-30` .. `INFO-33`)

### INFO-30: `ResourceScopeType` Union Amendment (`apps/backend/src/core/security/security.decorators.ts`)
- **Status:** APPROVED (2026-12-21)
- **Change:** Add 1 union literal `| 'delivery'` to `ResourceScopeType` so `VersioningModule.onModuleInit()` registers the DB-backed `'delivery'` scope resolver in `ResourceScopeRegistry` (anti-IDOR on `GET /exports/:deliveryId` and `GET /exports/:deliveryId/download`).

### INFO-31: Additive Shared Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)
- **Status:** APPROVED (2026-12-21)
- **Change:** Export additive Phase 8 constants (`EXPORT_DELIVERY_JOB`, `RETENTION_CLEANUP_JOB`) and DTOs (`ExportDeliveryJobPayload`, `CreateExportRequestDto`, `ExportAcceptedResponseDto`, `DeliveryArtifactDto`, `DeliveryDto`, `DeliveryDetailDto`, `RetentionCleanupSummaryDto`) with zero breaking changes to Phase 0–7 contracts.

### INFO-32: Additive Worker Processor & Controller-Free Module Wiring (`worker.processors.ts`, `worker.module.ts`)
- **Status:** APPROVED (2026-12-21)
- **Change:** Wire `EXPORT_DELIVERY_JOB` on `DataHeavyProcessor` (`ExportWorkerService`), `RETENTION_CLEANUP_JOB` on `MaintenanceProcessor` (`RetentionCleanupService`), and daily repeatable scheduler `schedule:retention-cleanup` (`86_400_000` ms) on `WorkerHeartbeatService`. `WorkerAppModule` continues to mount **0 HTTP controllers** (`HLD-2C`).

### INFO-33: Additive Cross-Module Facade Methods (Strict Service Facade Compliance)
- **Status:** APPROVED (2026-12-21)
- **Change:** Add read/maintenance Facade methods with zero cross-module Drizzle schema imports and 0 new module DI edges:
  - `WorkspaceFacade.listAllProjects(tx?)`
  - `DatasetFacade.getDatasetIdsByProject(projectId, tx?)`
  - `PipelineFacade.deleteExpiredTransformationRunLogs(projectId, cutoffDate, tx?)`
  - `IntakeFacade.collectAndClearExpiredErrorReports(datasetIds, cutoffDate, tx)`
  - `VersioningFacade.resolveDatasetIdForDelivery(deliveryId, tx?)`
