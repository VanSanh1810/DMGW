# Baseline Conflicts Archive — v1.2 (Phase 2)

- **Version:** `v1.2`
- **Phase / Scope:** Phase 2 — Data Intake (`intake` module, `data-heavy` Worker Profiling/Validation, `@dmgw/shared` Intake DTOs, SRS Screens 8–9 UI)
- **Status:** APPROVED
- **Logged Date:** 2026-12-20
- **Approved Date:** 2026-12-20
- **Approved By:** Human (Product / Architecture Owner)

---

## Phase 2 Baseline & Technical Feasibility Audit Summary

Audited all relevant SSOT sections (`SRS §6`, `SRS §15 Screens 8–9`, `HLD §2.3/§3.2/§3.3/§5.3/§6`, `Database Design DB-2B/DB-2C`, `State Machines SM-1A/SM-1B`, `API Spec §1/§3.4/API-1D`) and verified the live Phase 0/1 Windows Native runtime:
- Physical schema for the 3 `intake` tables (`data_batches`, `data_batch_profiles`, `validation_runs`) matches `DMGW_PostgreSQL_Schema_v1.0_Final.sql` 100%.
- Live DuckDB offline check (`@duckdb/node-api@1.4.5-r.1` on Windows): `parquet` and `json` are built-in and loaded offline; `excel`, `spatial`, and `httpfs` are **not installed offline**.
- All 4 conflicts (`CONFLICT-08`..`11`) and 4 Protected Core / architecture amendments (`INFO-08`..`11`) were approved with **Option A**.

---

## Approved Conflicts

### CONFLICT-08: Batch Error Report Format/Columns, `errorSummary` / `columnStats` JSONB Shapes & Intake Polling Response
- **Status:** APPROVED
- **Affected Scope:** `packages/shared`, `apps/backend` (`intake` API + `data-heavy` Worker), `apps/web` (Screens 8–9)
- **Baseline References:**
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §6.3
  - `docs/baseline/DMGW High-Level Architecture Design (HLD) v1.0.md` §3.3
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §1 & §3.4
- **Description:**
  HLD §3.3 mentions "CSV/Parquet" without fixing one format for user download, and neither SRS nor API Spec fixes the exact Error Report columns, `validation_runs.error_summary` JSONB schema, `data_batch_profiles.column_stats` JSONB schema, or what `GET /imports/:batchId/profiling` returns before profiling finishes.
- **Approved Decision:** **Option A — APPROVED (2026-12-20):**
  - Batch Error Report: UTF-8 CSV with BOM (`text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="batch-{batchId}-errors.csv"`), columns `rowNumber,businessKey,fieldName,ruleCode,ruleVersion,ruleType,severity,rawValue,errorMessage`.
  - `validation_runs.error_summary` (`ValidationErrorSummaryDto`): `{ totalErrors, totalWarnings, byRule: [{ ruleCode, ruleVersion, ruleType, fieldName, severity, count, sampleMessages (max 5) }] }`.
  - `data_batch_profiles.column_stats` (`ColumnProfileStatDto[]`): `{ columnName, declaredDataType, inferredDataType, presentInFile, totalCount, nullCount, nonNullCount, distinctCount, minValue, maxValue, invalidFormatCount, sampleValues }`.
  - `POST /datasets/:datasetId/imports` (`202 Accepted`): `{ jobId, resourceId, status: 'QUEUED', batch }`.
  - `GET /imports/:batchId/profiling`: returns `{ data: DataBatchProfileDto | null }` (`null` while profiling has not completed yet).

---

### CONFLICT-09: Canonical `sourceScope` JSONB Schema (`DB-2C`) & `DELTA_IMPORT` Validation Rule
- **Status:** APPROVED
- **Affected Scope:** `packages/shared`, `apps/backend` (`intake` module), `apps/web` (Screen 8)
- **Baseline References:**
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §6.2
  - `docs/baseline/DMGW_Database_Design_v1.0_Final.md` §3.2 & `DB-2C`
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.4
- **Approved Decision:** **Option A — APPROVED (2026-12-20):**
  - Canonical `SourceScopeDto`: `null` | `{ mode: 'ENTIRE_DATASET' }` | `{ mode: 'FILTER', conditions: [{ field, op: 'EQ' | 'IN', value }] }` (`conditions.length >= 1`, every `field` validated against the dataset's Active Schema).
  - For `DELTA_IMPORT`: reject any non-null `sourceScope` with `400 VALIDATION_ERROR`.

---

### CONFLICT-10: `REFERENCE` Validation Rule Execution in Phase 2 (Published Parquet & Empty Target Dataset)
- **Status:** APPROVED
- **Affected Scope:** `apps/backend` (`intake` Worker, `dataset` & `versioning` Facades), Phase 2 integration tests
- **Baseline References:**
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §6.3
  - `docs/governance/conflicts/CONFLICTS_v1.1_phase1.md` (`CONFLICT-06`)
- **Approved Decision:** **Option A — APPROVED (2026-12-20):**
  - Real DuckDB `LEFT ANTI JOIN` validation against target Dataset's `PUBLISHED` Parquet snapshot (same `projectId`, via `DatasetFacade` + `VersioningFacade.getPublishedVersionForDataset` + `S3Service.downloadToFile`).
  - If target dataset has no `PUBLISHED` version yet (`currentVersionId === null`), every non-null incoming value fails the `REFERENCE` rule (respecting `severity`: `ERROR`/`WARNING`). Verified in `test:int` for both real MinIO Parquet and empty target cases.

---

### CONFLICT-11: Offline `.xlsx` Parsing Strategy on Windows Native & Dependency Approval (`exceljs`, `multer`)
- **Status:** APPROVED
- **Affected Scope:** `apps/backend/package.json`, `pnpm-lock.yaml`, `apps/backend/src/modules/intake/`
- **Baseline References:**
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §6.1
  - `docs/baseline/DMGW High-Level Architecture Design (HLD) v1.0.md` §3.2
- **Approved Decision:** **Option A — APPROVED (2026-12-20):**
  - Install `exceljs`, `multer`, and `@types/multer` in `apps/backend/package.json`.
  - Worker streams first worksheet of `.xlsx` via `exceljs` into a normalized local CSV inside `path.join(os.tmpdir(), 'dmgw-jobs', jobId)` (corrupt/invalid XLSX throws `UnrecoverableError` -> `FAILED`), then feeds that local CSV into DuckDB Ephemeral `read_csv` so `.csv` and `.xlsx` execute the same offline pipeline.

---

## Approved Traceability & Protected Core Amendments (INFO-08..11)

1. **INFO-08 — APPROVED (2026-12-20):** Additive Phase 2 DTOs in `packages/shared/src/contracts.ts` (+ `contracts.spec.ts`); 1-line `'dataBatch'` union member in `apps/backend/src/core/security/security.decorators.ts`.
2. **INFO-09 — APPROVED (2026-12-20):** Additive disk-streaming `uploadFileFromPath` & `downloadToFile` in `apps/backend/src/core/infrastructure/s3/s3.module.ts`; multipart upload calls `IdempotencyService` directly with streaming SHA-256 `fileChecksum` (zero edits to `IdempotencyInterceptor`, mandatory temp file cleanup in `finally`).
3. **INFO-10 — APPROVED (2026-12-20):** Wire `DataHeavyProcessor` (`attempts: 3`, backoff `5s -> 15s`) to `IntakeWorkerService` in `worker.processors.ts` & `worker.module.ts` using controller-free Facade providers (`HLD-2C`), plus additive `VersioningFacade.getPublishedVersionForDataset` and `DatasetFacade.getDatasetByCodeInProject`.
4. **INFO-11 — APPROVED (2026-12-20):** Keep `e2e/playwright.config.ts` untouched; add `e2e/fixtures/worker.fixture.ts` to spawn `start:worker`, wait for Redis heartbeat `dmgw:worker:health`, and stop cleanly in `afterAll`.
