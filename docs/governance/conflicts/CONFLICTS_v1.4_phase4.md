# Baseline Conflicts & Design Specifications — v1.4 (Phase 4: Change Management)

- **Version:** `v1.4`
- **Scope:** Phase 4 (`change-management`, minimal real Facade hooks on `dataset`/`versioning`/`intake`/`pipeline`/`reconciliation`, `data-heavy` & `maintenance` Worker jobs, `@dmgw/shared`, Change Request / Change Set / Approval UI — SRS Screens 12–13)
- **Date:** 2026-12-20
- **Overall Status:** **APPROVED (2026-12-20 — Option A for CONFLICT-16..19 + INFO-16..18)**
- **SSOT Reviewed:** `docs/baseline/DMGW_SRS_v1.0_Final.md` (§3.2–3.3, §8–9, §11.2, §12.1, §15 Screens 12–13, §16 AC-06..14), `DMGW High-Level Architecture Design (HLD) v1.0.md` (§2.3, §3.1–3.3, §5.1–5.3, §6.1–6.3, §7.2, `HLD-1C/4A/4B/4C/5C/6B`), `DMGW_Database_Design_v1.0_Final.md` & `DMGW_PostgreSQL_Schema_v1.0_Final.sql` (Cluster 3 + `dataset_versions` + `validation_runs` + `pending_artifact_cleanups` + `DB-2D/3A/3B/3C/3D`), `DMGW_State_Machines_v1.0_Final.md` (§3.1–3.3, §4.3, `SM-2A/2B/2C/3C`), `DMGW_API_Specification_v1.0_Final.md` (§1.1, §3.4 23 CR/CS endpoints, §4.1–4.3, `API-3A/3B`).

---

## Conflicts & Underspecified Contracts Requiring Approval

### CONFLICT-16: Manual CR Item Payload Contract, Validation Timing & Effectively-Empty Import CR Guard
- **Status:** APPROVED (2026-12-20)
- **Affected Scope:** `packages/shared`, `apps/backend/src/modules/change-management` (API + Worker)
- **Baseline References:**
  - `DMGW_API_Specification_v1.0_Final.md` §3.4 (`POST /change-requests`, `POST /change-requests/:crId/items`, `DELETE /change-requests/:crId/items/:itemId`, `POST /change-requests/:crId/submit`, `POST /change-requests/:crId/approve`, `API-3A`)
  - `DMGW_Database_Design_v1.0_Final.md` `DB-3B` (`change_request_items` CHECK granularity & `uq_cr_items_bk_field`)
  - `DMGW_SRS_v1.0_Final.md` §8.1, §8.3 ("đạt toàn bộ validation")
  - `DMGW High-Level Architecture Design (HLD) v1.0.md` §5.1 (`HLD-4A`: never run DuckDB inside `FOR UPDATE` HTTP transactions)
- **Description:**
  1. API Spec §3.4 defines `API-3A` sub-resources (`POST /change-requests/:crId/items`, `DELETE .../items/:itemId`) but does not specify the exact JSON item contract, whether `UPDATE` is forbidden on Business Key columns, whether a single Manual CR can mix `UPDATE` with `INSERT`/`DELETE` on the same BK, or whether `oldValue` is supplied by the client vs populated from the Base Parquet.
  2. Unlike Import CRs (which come from a `VALID` DataBatch), Manual CRs and manually resolved Import conflicts have never been validated against all 9 dataset validation rules (`UNIQUE`, `REFERENCE`, `NUMERIC_RANGE`, etc.) or Base Version record existence (`INSERT` duplicate BK / `UPDATE` or `DELETE` missing BK).
  3. An Import CR that only contains `DELETE_CANDIDATE` rows where the operator chooses `KEEP` for 100% of candidates has 0 effective data changes left upon `Submit`.
- **Proposed Options:**
  - **Option A (Recommended):**
    1. Canonical Manual CR item payload (`UpsertManualCrItemDto`): `{ businessKeyValues, changeType, fieldName?, proposedValue?, oldValue?, source?, reason? }` (`source` defaults to `'MANUAL_CORRECTION'`, max 50 chars). Backend normalizes `businessKeyValues` against the CR's schema version, computes canonical `businessKeyHash`, rejects `UPDATE` targeting any Business Key column (`400 VALIDATION_ERROR`), rejects mixing `UPDATE` (`fieldName != null`) with `INSERT`/`DELETE` (`fieldName == null`) on the same `businessKeyHash` within one CR (`400 VALIDATION_ERROR`), requires `proposedValue` to be a record object for `INSERT` (fields validated against schema) and `null`/omitted for `DELETE`, and automatically hydrates `oldValue` from Base Parquet via stateless `DuckDbHttpfsService` when `oldValue` is omitted and `baseDatasetVersionId !== null`.
    2. `POST /change-requests/:crId/submit` runs fast transactional DB guards (`FOR UPDATE`, `pending_commit_id IS NULL`, fresh Base Version & Active Schema, 0 `OPEN` conflicts, 100% `DELETE_CANDIDATE` decided, and `>= 1` effective change — returning `422 EMPTY_CHANGE_REQUEST` if Manual CR has 0 items OR Import CR has 0 inserts/updates/conflicts and 0 `CONFIRM_DELETE`).
    3. Full dataset-wide validation (record existence vs Base Version + all 5 schema structural checks + all 9 `ValidationRuleType`s via `IntakeFacade`) executes asynchronously in Worker during both **CS Validation (`CS_VALIDATE_JOB`)** and **Standalone CR / CS Apply Pha 2 (`CR_APPLY_JOB` / `CS_APPLY_JOB`)**. If Standalone CR Apply Pha 2 fails validation, it rolls back cleanly per `HLD-5C` (`APPLYING -> SUBMITTED`, releases `pending_commit_id`, zero auto-retry, records Audit `CR_APPLY_ROLLBACK` with summary).
  - **Option B:** Run DuckDB dataset-wide validation synchronously inside `POST /change-requests/:crId/submit` HTTP request (violates `HLD-4A` and risks HTTP timeout on 500k-row datasets).
- **Approved Decision:** **Option A** — Approved by Human on 2026-12-20.

---

### CONFLICT-17: Change Set Cross-CR Merge Precedence with Resolved Reconciliation Conflicts
- **Status:** APPROVED (2026-12-20)
- **Affected Scope:** `apps/backend/src/modules/change-management` (CS Validation & Apply Merge Engine)
- **Baseline References:**
  - `DMGW_State_Machines_v1.0_Final.md` §2.4 (`reconciliation_conflicts`), §3.2 (`VALIDATING -> READY_FOR_APPROVAL`: "không còn xung đột chéo giữa các CR thành viên")
  - `DMGW_SRS_v1.0_Final.md` §7.2, §8.2, §8.3, `AC-07`, `AC-09`
  - `docs/governance/conflicts/CONFLICTS_v1.3_phase3.md` (`CONFLICT-13`)
- **Description:**
  When Batch 1 creates open CR-1 proposing `EQ-001.asset_name = 'Pump V1'` and Batch 2 reconciles against the same Base Version, Phase 3 detects a 3-way conflict on CR-2 (`existingProposedValue = 'Pump V1'`, `incomingValue = 'Pump V2'`). The operator manually resolves that conflict on Screen 11 to `resolutionValue = 'Pump Final'` and submits both CR-1 and CR-2. Because `AC-07`/`AC-09` mandate bundling ALL `SUBMITTED` CRs on the same `(dataset, baseVersion)` into one Change Set, a naive cross-CR equality check in CS Validation would treat `CR-1 ('Pump V1') != CR-2 ('Pump Final')` as an unresolvable `CROSS_CR_CONFLICT` and permanently deadlock the Change Set unless CR-1 is rejected.
- **Proposed Options:**
  - **Option A (Recommended):**
    1. Order ACTIVE member CRs deterministically by `created_at ASC, id ASC`.
    2. When a later member Import CR (`CR-B`) carries a manually `RESOLVED` `reconciliation_conflict` on `(businessKeyHash, fieldName)` (or `__record__`) whose recorded `existingProposedValue` matches the earlier member CR's proposal on that field/record, `CR-B`'s explicit operator `resolutionValue` **supersedes** the earlier proposal during CS merge (honoring the Phase 3 manual conflict resolution).
    3. Any remaining competing mutations between two member CRs without a matching `RESOLVED` reconciliation conflict — `INSERT` vs `INSERT` with different field values, `DELETE` vs `UPDATE`/`INSERT`, or `UPDATE` vs `UPDATE` on the same field with different typed values — fail CS Validation with `CROSS_CR_CONFLICT` (`severity = ERROR`, recorded in `validation_runs.error_summary` and UTF-8 BOM CSV Error Report, moving CS to `PENDING`). Disjoint-field `UPDATE`s and identical typed mutations merge cleanly.
  - **Option B:** Flag every differing `(bkHash, fieldName)` across CRs in a CS as `CROSS_CR_CONFLICT` regardless of Phase 3 `reconciliation_conflicts` resolutions (forces Approver to manually reject CR-1 even after the operator already resolved the conflict on Screen 11).
- **Approved Decision:** **Option A** — Approved by Human on 2026-12-20.

---

### CONFLICT-18: Standalone CR Approve Guard with Active Change Set, `DELETE_CANDIDATE` Rules & Flat List Scope
- **Status:** APPROVED (2026-12-20)
- **Affected Scope:** `apps/backend/src/modules/change-management` (API Services & Controllers)
- **Baseline References:**
  - `DMGW_State_Machines_v1.0_Final.md` §3.1 (`SUBMITTED -> APPLYING`: "duy nhất 1 CR SUBMITTED trên (dataset_id, base_dataset_version_id)")
  - `DMGW_SRS_v1.0_Final.md` §8.2–8.3, `AC-07`, `AC-09`
  - `DMGW_API_Specification_v1.0_Final.md` §3.4 (`GET /change-requests`, `GET /change-sets`, `POST /change-requests/:crId/delete-candidates/decide`), §4.3
- **Description:**
  1. If an open Change Set (`DRAFT | PENDING | VALIDATING | READY_FOR_APPROVAL`) already holds CR-1 and CR-2 (`IN_CHANGE_SET`) on `(dataset_id, base_dataset_version_id)`, and CR-3 is newly `SUBMITTED`, CR-3 is technically the only `SUBMITTED` CR outside the CS — approving CR-3 standalone would bypass the CS and turn the open CS `UNAVAILABLE`.
  2. API Spec §4.3 defines `BULK` and `INDIVIDUAL` modes for `POST /change-requests/:crId/delete-candidates/decide`, but does not specify whether `BULK` preserves existing `INDIVIDUAL` overrides or whether `INDIVIDUAL` validates BK membership against the Reconciliation Diff Parquet.
  3. Flat list endpoints `GET /api/v1/change-requests` and `GET /api/v1/change-sets` must resolve Project scope for `PermissionGuard` (`cr:read` / `cs:read`) and filter `baseDatasetVersionId IS NULL` for initial-import datasets.
- **Proposed Options:**
  - **Option A (Recommended):**
    1. Standalone `POST /change-requests/:crId/approve` checks inside `FOR UPDATE` that there are **0 other CRs** with `status IN ('SUBMITTED', 'IN_CHANGE_SET')` on the same `(dataset_id, base_dataset_version_id)`. If any exist, return `409 COMPLETENESS_CHECK_FAILED` listing those CR IDs so the user manages them via Change Set. `DRAFT` CRs never block standalone Approve or CS Approve (`AC-07`).
    2. On `POST /change-requests/:crId/delete-candidates/decide`: `mode: 'BULK'` updates `bulk_delete_candidate_action` and preserves existing `cr_delete_decisions` individual overrides (unless optional `clearIndividualOverrides: true` is passed); `mode: 'INDIVIDUAL'` verifies every submitted `businessKeyValues` exists with `classification = 'DELETE_CANDIDATE'` in the Reconciliation Diff Parquet (rejecting unknown BKs with `400 VALIDATION_ERROR`) before upserting `cr_delete_decisions`.
    3. `GET /api/v1/change-requests` and `GET /api/v1/change-sets` require `?datasetId=<id>` (consistent with Phase 1 `GET /datasets?projectId=` and `PermissionGuard` anti-IDOR scope resolution) and support `?baseDatasetVersionId=null` to filter `base_dataset_version_id IS NULL`.
    4. In `POST /change-sets/:csId/approve`, when Completeness Check fails, the `CS_APPROVE_BLOCKED_INCOMPLETE` Audit Event is committed in PostgreSQL **before** throwing `409 COMPLETENESS_CHECK_FAILED` (preventing transaction rollback from erasing the required `AC-24` audit record).
  - **Option B:** Only check `status = 'SUBMITTED'` on standalone CR Approve (allows a lone `SUBMITTED` CR to bypass an existing open Change Set) and skip Diff Parquet BK verification on `INDIVIDUAL` delete decisions.
- **Approved Decision:** **Option A** — Approved by Human on 2026-12-20.

---

### CONFLICT-19: Unified `POST /change-requests/:crId/items/query` Contract & Native Typed `DatasetVersion` Parquet Format
- **Status:** APPROVED (2026-12-20)
- **Affected Scope:** `packages/shared`, `apps/backend/src/modules/change-management`, `apps/backend/src/modules/versioning`, `apps/web`
- **Baseline References:**
  - `DMGW_API_Specification_v1.0_Final.md` §3.4 (`POST /change-requests/:crId/items/query`, `API-3B`), §4.2
  - `DMGW_SRS_v1.0_Final.md` §7.1 ("UNCHANGED ... không tạo Change Item")
  - `DMGW High-Level Architecture Design (HLD) v1.0.md` §3.1, §3.3 (`HLD-1A`, `HLD-1C`)
- **Description:**
  1. `POST /api/v1/change-requests/:crId/items/query` serves both `MANUAL` CRs (PostgreSQL `change_request_items`) and `IMPORT` CRs (MinIO 8-column Diff Parquet via `DuckDbHttpfsService`), but the unified JSON DTO and default handling of `UNCHANGED` rows for Import CRs are not detailed in API Spec §4.2.
  2. The physical Apache Parquet column typing for published `DatasetVersion` files (`dataset_versions.s3_key`) is not explicitly locked in baseline docs, yet must interoperate cleanly with Phase 2 `REFERENCE` `ANTI JOIN`, Phase 3 `ReconciliationWorkerService`, Phase 5 `httpfs` Data Viewer sorting/filtering, and Phase 6 Pandas `pd.read_parquet`.
- **Proposed Options:**
  - **Option A (Recommended):**
    1. Unified `QueryChangeRequestItemsResponseDto` (`{ changeRequestId, sourceType, schemaVersionId, businessKeyColumns, columns, bulkDeleteCandidateAction, items: ChangeRequestItemViewDto[] }` + `meta: OffsetPaginationMeta`, capped at `pagination.data_max_limit = 200`). For `IMPORT` CRs, excludes `UNCHANGED` by default (optional `includeUnchanged?: boolean`) and hydrates live `fieldDiffs`/conflict resolutions + effective `deleteDecision` (`INDIVIDUAL` > `BULK` > `null`). For `MANUAL` CRs, includes `itemId`, `changeType`, `fieldName`, `oldValue`, `proposedValue`, `source`, `reason` so Screen 12 can manage items directly.
    2. Published `DatasetVersion` Parquet files (`versions/{projectId}/{datasetId}/v{versionNumber}-{uuid}.parquet`) write exact Active Schema column names using native DuckDB/Parquet types: `STRING -> VARCHAR`, `INTEGER -> BIGINT`, `DECIMAL -> DOUBLE`, `BOOLEAN -> BOOLEAN`, `DATE -> DATE`, `TIMESTAMP -> TIMESTAMPTZ`, `JSON -> VARCHAR` (handles 0-row snapshots cleanly via empty typed DuckDB table).
  - **Option B:** Write all `DatasetVersion` Parquet columns as untyped `VARCHAR` strings (breaks numeric sorting/comparison in Phase 5 Data Viewer and loses native Pandas dtypes in Phase 6).
- **Approved Decision:** **Option A** — Approved by Human on 2026-12-20.

---

## Informational Notes & Minimal Additive Protected Core Amendments

### INFO-16: Minimal Protected Core Additive Amendment — `ArtifactCleanupService` in `S3Module`
- **Status:** APPROVED (2026-12-20)
- **File:** `apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts` (new) & `apps/backend/src/core/infrastructure/s3/s3.module.ts` (additive provider/export)
- **Rationale:** `pending_artifact_cleanups` is owned by `core/infrastructure` (`infra.schema.ts`). Exporting `ArtifactCleanupService` (`recordPendingCleanup(..., tx?)` and `sweepPendingCleanups()`) from global `S3Module` allows `change-management` Worker to enqueue `APPLY_FAILED` S3 artifacts inside transactions while preserving 100% Strict Facade hygiene (zero `infra.schema.ts` imports in domain modules).
- **Protected Core Files Untouched:** `docs/baseline/**`, Drizzle 53-table schema & baseline SQL migration, `database.service.ts`, `duckdb.module.ts`, `redis.module.ts`, `idempotency.module.ts`, `queue.module.ts`, `security.decorators.ts` (`'changeRequest'` & `'changeSet'` already present!), `permission.guard.ts`, `domain-policy.guard.ts`, `docker-compose.dev.yml`, `playwright.config.ts`.

### INFO-17: Additive `@dmgw/shared` Contracts (`packages/shared/src/contracts.ts`)
- **Status:** APPROVED (2026-12-20)
- **Rationale:** Append Phase 4 BullMQ job name constants (`CS_VALIDATE_JOB`, `CR_APPLY_JOB`, `CS_APPLY_JOB`, `ZOMBIE_LOCK_RESCUE_JOB`, `ARTIFACT_CLEANUP_SWEEP_JOB`), job payload interfaces, and Change Request / Change Set / Approval DTOs. Zero breaking changes to Phase 0–3 contracts.

### INFO-18: Minimal Real Cross-Module Facade Hooks & `WorkerAppModule` Wiring (Phase 4 Boundary)
- **Status:** APPROVED (2026-12-20)
- **Rationale:** Per Phase 4 scope boundary (without implementing Phase 5–8 UI/controllers), add minimal real Facade methods strictly within each module's owned tables:
  - `DatasetFacade`: `acquireCommitLock`, `extendCommitLockLease`, `releaseCommitLock`, `finalizePublishedVersionOnDataset`, `findExpiredLockedDatasetIds`.
  - `VersioningFacade`: `publishVersion` (enforces `SM-3C` guard, supersedes prior `PUBLISHED` version, inserts new `PUBLISHED` version), `markVersionsOutdated`.
  - `IntakeFacade`: `createChangeSetValidationRun`, `updateValidationRun`, `getValidationRunById`, and facade wrappers over Phase 2 `validateBatchInDuckDb` / `writeErrorReportCsv`.
  - `PipelineFacade`: `findDirectDownstreamOutputVersionIds` (real 1-hop `execution_inputs -> execution_outputs` query for `is_outdated = TRUE`).
  - `ReconciliationFacade`: `getConflictsByReconciliationAndBkHashes`, `getReconciliationsRawByIds`.
  - `ChangeManagementFacade`: `getDatasetIdForChangeRequest`, `getDatasetIdForChangeSet`, `markOpenItemsUnavailableByVersionChange` (recording all 4 `unavailable_*` columns + Audit events).
  - `WorkerAppModule` & `worker.processors.ts`: register controller-free `PipelineFacade`, `ChangeManagementWorkerService`, `ZombieLockRescueService`; dispatch `CS_VALIDATE_JOB`, `CR_APPLY_JOB`, `CS_APPLY_JOB` in `DataHeavyProcessor` and `ZOMBIE_LOCK_RESCUE_JOB` (scheduled every 60s on startup) + `ARTIFACT_CLEANUP_SWEEP_JOB` in `MaintenanceProcessor`.
