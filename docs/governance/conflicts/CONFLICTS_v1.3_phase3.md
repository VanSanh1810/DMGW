# Baseline Conflicts & Design Clarifications — Version 1.3 (Phase 3: Reconciliation)

- **Version:** `v1.3`
- **Phase / Scope:** Phase 3 — Reconciliation (`reconciliation`, `change-management` Import CR boundary, `data-heavy` Worker, DuckDB `httpfs` Diff Query, SRS Screens 9–11 UI)
- **Date Logged:** 2026-12-20
- **Overall Status:** **APPROVED (Option A — 2026-12-20)**

> **Governance Reminder:** `docs/baseline/` is strictly Read-Only (SSOT). No Phase 3 Swarm workers are spawned and no application code is modified until the Human explicitly approves the resolutions below.

---

## Conflicts & Unspecified Rules Requiring Approval

### CONFLICT-12: Import-to-CR (`DRAFT`) Creation Trigger — Worker Auto-Creation (SSOT) vs Manual API/Button
- **Status:** APPROVED
- **Affected Scope:** `modules/reconciliation`, `modules/change-management` (`ChangeManagementFacade`), `worker` (`ReconciliationWorkerService`), SRS Screen 10 UI
- **Baseline References:**
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §7.3 (`AC-05`): When a `VALID` batch finishes Reconciliation with changes, the system **automatically creates** 1 `ChangeRequest` (`DRAFT`, `source_type = IMPORT`, linked to `source_batch_id`, `reconciliation_id`, `base_dataset_version_id`, `schema_version_id`). If 100% `UNCHANGED`, report no-change and do **not** create an empty CR.
  - `docs/baseline/DMGW_State_Machines_v1.0_Final.md` §2.3 (`reconciliations.status`: `RUNNING -> COMPLETED`) & §3.1 (`change_requests.status`: `(Init) -> DRAFT`): Worker automatically creates the Import CR (`DRAFT`) in the exact same DB transaction as `COMPLETED` when `insert + update + delete_candidate + conflict > 0`.
  - `docs/baseline/DMGW_State_Machines_v1.0_Final.md` §2.4 (`reconciliation_conflicts.status`): Guard for `POST /reconciliations/:id/resolve-conflicts` requires the linked Import CR to already exist and be in `DRAFT` status (`SM-1C`). Open conflicts block **Submitting** the CR (`DRAFT -> SUBMITTED`, Phase 4, `AC-06`), **not** creating the `DRAFT` CR.
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.4: `GET /api/v1/reconciliations/:reconciliationId` returns `changeRequestId` (`null` if 100% `UNCHANGED`). No manual `POST /reconciliations/:id/change-request` endpoint exists in API Spec v1.0 (`POST /change-requests` is exclusively for `MANUAL` CRs).
- **Description:** The Phase 3 prompt mentions a manual "Create Import Change Request (DRAFT)" button/endpoint on Screen 10, whereas all 4 SSOT baseline documents specify automatic creation of the `DRAFT` Import CR by the Reconciliation Worker inside the atomic `COMPLETED` transaction.
- **Proposed Options:**
  - **Option A (Recommended — 100% SSOT Baseline Compliant):**
    1. Inside the Worker's atomic `RUNNING -> COMPLETED` transaction (under `SELECT ... FOR UPDATE` on `datasets`), when `insertCount + updateCount + deleteCandidateCount + conflictCount > 0`, Worker calls `ChangeManagementFacade.createImportChangeRequest(..., tx)` to create the single `DRAFT` Import CR (`requesterId = reconciliation.createdBy`, `requestReason = "Import from batch #<batchId> (<fileName>)"`, enforcing `uq_change_requests_reconciliation`) and records `AuditEvent` `CR_CREATED`. When 100% `UNCHANGED`, `changeRequestId` stays `null` (no CR created).
    2. `POST /api/v1/reconciliations/:reconciliationId/resolve-conflicts` enforces `SM §2.4`: linked Import CR must exist and be `DRAFT` (allows `OPEN -> RESOLVED` and `RESOLVED -> RESOLVED` per `SM-1C`; blocks once CR leaves `DRAFT`).
    3. Screen 10 displays the auto-created **Import Change Request (`DRAFT`)** summary card (CR ID, status, open conflict count, delete candidate count, requester, Phase 4 link/readiness badge) — or a `"No changes detected — no Change Request created"` notice when 100% `UNCHANGED`. Zero deviation from the 113-endpoint API Spec.
  - **Option B (Manual Create Endpoint & Button — deviates from SRS §7.3 & SM §2.3):**
    1. Worker completes Reconciliation without creating a CR.
    2. Add a new endpoint `POST /api/v1/reconciliations/:reconciliationId/change-request` (`cr:create`, `@Idempotent({ required: false })`, enforcing `uq_change_requests_reconciliation`, `status === 'COMPLETED'`, and total changes > 0) + manual button on Screen 10.
    3. Relax `SM §2.4` guard so conflicts can be resolved when CR is `null` or `DRAFT`.
- **Approved Decision:** **Option A** approved by Human on 2026-12-20 (Worker auto-creates `DRAFT` Import CR via `ChangeManagementFacade` in same atomic `COMPLETED` transaction when total changes > 0; no CR when 100% `UNCHANGED`; `resolve-conflicts` requires CR in `DRAFT`; Screen 10 displays auto-created Import CR card).

---

### CONFLICT-13: Deterministic `CONFLICT` Detection Rules & `conflict_count` Semantics at MVP
- **Status:** APPROVED
- **Affected Scope:** `modules/reconciliation` (Reconciliation Engine, Worker, Conflict Resolution), `modules/change-management` (`ChangeManagementFacade`)
- **Baseline References:**
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §7.1–7.2 (`AC-04`): `CONFLICT` = competing change or unsafe overwrite requiring manual resolution; displays `Field`, `Current Value`, `Incoming Value`, `Existing Proposed Value (if any)`, `Change Source`, `Classification`.
  - `docs/baseline/DMGW_PostgreSQL_Schema_v1.0_Final.sql` (`reconciliation_conflicts`): `UNIQUE (reconciliation_id, business_key_hash, field_name)`, columns `current_value`, `incoming_value`, `existing_proposed_value`, `status IN ('OPEN', 'RESOLVED')`, `resolution_value`, `resolution_reason`, `previous_state`, `resolved_by`, `resolved_at`.
  - `docs/baseline/DMGW_State_Machines_v1.0_Final.md` §2.4 (`SM-1C`).
- **Description:** Baseline documents require storing `current_value`, `incoming_value`, and `existing_proposed_value` on `(business_key_hash, field_name)`, but do not specify (1) which open CR statuses count as competing proposals, (2) how record-level `DELETE` vs `UPDATE` collisions are represented, and (3) whether `reconciliations.conflict_count` counts distinct conflicting records or individual conflicting fields.
- **Proposed Options:**
  - **Option A (Recommended — 3-Way Competing Open CR Field Conflict):**
    1. **Competing Scope:** Query all other open CRs (`status IN ('DRAFT', 'SUBMITTED', 'IN_CHANGE_SET')`, `reconciliation_id IS DISTINCT FROM currentReconciliationId`) on the same `(dataset_id, base_dataset_version_id)` via `ChangeManagementFacade.getOpenCompetingProposalsForDatasetBase(...)` — covering both Manual CR `change_request_items` and earlier Import CRs' Diff Parquet + resolved `reconciliation_conflicts` overrides / `cr_delete_decisions`.
    2. **Field-Level Conflict:** For each incoming record (`INSERT` or `UPDATE`) and each non-BK field whose typed `incoming_value` differs from `current_value` (or any proposed field on competing `INSERT`), if an open CR already proposes a different `existing_proposed_value` for the same `(business_key_hash, field_name)`, insert 1 `OPEN` row into `reconciliation_conflicts` with `(current_value, incoming_value, existing_proposed_value)`.
    3. **Record-Level Delete Collision:** If an open CR proposes `DELETE` / `CONFIRM_DELETE` on a `business_key_hash` while incoming proposes `UPDATE` (or incoming flags `DELETE_CANDIDATE` while an open CR proposes `UPDATE`/`INSERT` on that `business_key_hash`), insert 1 `OPEN` row on `field_name = '__record__'`.
    4. **Counts & Classification Invariant:** Any record with `>= 1` conflict gets record-level classification `CONFLICT` in Diff Parquet (mutually exclusive with `INSERT`, `UPDATE`, `UNCHANGED`, `DELETE_CANDIDATE`); `reconciliations.conflict_count` counts **distinct conflicting records**, while `ReconciliationDto` also exposes additive `openConflictCount` & `totalConflictFieldCount` from `reconciliation_conflicts`.
    5. **Resolution Payload (`SM-1C`):** `resolutionValue` accepts any explicit JSON value including `null` (must not be `undefined`); `resolutionReason` must be a non-empty trimmed string. `OPEN -> RESOLVED` writes `{ status: 'OPEN', resolutionValue: null, resolutionReason: null, resolvedBy: null, resolvedAt: null }` to `previousState` + Audit `CONFLICT_RESOLVED`; `RESOLVED -> RESOLVED` writes prior resolved snapshot to `previousState` + Audit `CONFLICT_RESOLUTION_UPDATED` with `beforeValue`/`afterValue`.
  - **Option B (Submitted-Only Competing CRs):** Only check competing CRs in `SUBMITTED` or `IN_CHANGE_SET` (ignoring `DRAFT`). *(Drawback: In Phase 3, `POST /change-requests/:id/submit` is Phase 4, so two consecutive Phase 3 imports on the same dataset cannot naturally trigger a conflict through the API/UI without manual DB seeding.)*
- **Approved Decision:** **Option A** approved by Human on 2026-12-20 (3-way competing open CRs `DRAFT|SUBMITTED|IN_CHANGE_SET` on same `(dataset_id, base_dataset_version_id)`, `__record__` for DELETE vs UPDATE collision, `conflict_count` = distinct conflicting records + additive `openConflictCount`/`totalConflictFieldCount`, nullable `resolutionValue` + `SM-1C` re-edit).

---

### CONFLICT-14: Canonical Diff Parquet Schema & `POST /api/v1/reconciliations/:reconciliationId/items/query` Contract (`HLD-1C` + `API-3B`)
- **Status:** APPROVED
- **Affected Scope:** `packages/shared`, `modules/reconciliation` (Engine, Worker, `DuckDbHttpfsService` query service), SRS Screen 10 UI
- **Baseline References:**
  - `docs/baseline/DMGW High-Level Architecture Design (HLD) v1.0.md` §3.3 (`HLD-1C`): Diff Parquet on S3/MinIO (`business_key`, `classification`, `old_values`, `new_values`).
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §7.2: Field-level Diff shows `Field`, `Current Value`, `Incoming Value`, `Existing Proposed Value`, `Change Source`, `Classification`.
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.4 & §4.2 (`API-3B`): JSON body query, max 200 rows/page (`pagination.data_max_limit`), stateless DuckDB `httpfs` + live conflict enrichment.
- **Description:** API Spec §4.2 illustrates a generic flat row query response (`{ columns, rows }`) rather than the exact Diff Parquet physical columns, Business Key hashing algorithm, or Field-level Diff item response DTO.
- **Proposed Options:**
  - **Option A (Recommended — Flat 8-Column Diff Parquet + Structured `ReconciliationDiffItemDto`):**
    1. **Deterministic Business Key Hash:** Canonicalize `{ [col]: normalizedTypedValue }` (keys sorted via `canonicalizeJson`) -> lowercase 64-char SHA-256 hex (`business_key_hash`); human-readable `business_key_display` joins values in `schema.businessKeyColumns` order with `' | '`.
    2. **Diff Parquet Physical Columns** (`reconciliation/{projectId}/{datasetId}/rec-{reconciliationId}-{uuid}.parquet`):
       - `business_key_hash` (`VARCHAR`), `business_key_display` (`VARCHAR`), `business_key_values` (`VARCHAR` JSON), `classification` (`VARCHAR`), `changed_fields` (`VARCHAR` JSON `string[]`), `old_values` (`VARCHAR` JSON or `NULL`), `new_values` (`VARCHAR` JSON or `NULL`), `change_source` (`VARCHAR`).
    3. **Request Body (`POST /api/v1/reconciliations/:reconciliationId/items/query`):**
       - `{ page?: number, limit?: number (default pagination.data_default_limit=50, capped at pagination.data_max_limit=200), classifications?: ReconciliationClassification[], searchBusinessKey?: string, sort?: [{ field: 'businessKey' | 'classification', direction: 'ASC' | 'DESC' }], filters?: [{ field: 'classification' | 'businessKey' | 'businessKeyHash', op: 'EQ' | 'IN' | 'CONTAINS', value: string | string[] }] }`. All fields strictly allowlisted and SQL-escaped.
    4. **Response Body (`200 OK`):**
       - `{ data: { reconciliationId, schemaVersionId, businessKeyColumns, columns, items: ReconciliationDiffItemDto[] }, meta: { page, limit, total, totalPages } }` — read directly via stateless `DuckDbHttpfsService` (`read_parquet('s3://<bucket>/<key>')`, already verified ~255ms against local MinIO with zero edits to `duckdb.module.ts`) and enriched per page from PostgreSQL `reconciliation_conflicts` to populate `fieldDiffs` (`fieldName`, `currentValue`, `incomingValue`, `existingProposedValue`, `classification`, `conflictId`, `conflictStatus`, `resolutionValue`, `resolutionReason`).
  - **Option B:** Dynamic per-schema wide columns in Diff Parquet (causes schema-dependent query SQL and old/new column naming bloat).
- **Approved Decision:** **Option A** approved by Human on 2026-12-20 (Flat 8-column Diff Parquet on MinIO queried via stateless `DuckDbHttpfsService` with allowlisted filter/sort + max 200 rows/page, hydrated per page from PostgreSQL `reconciliation_conflicts`).

---

### CONFLICT-15: Additive Reconciliation List Endpoints, Optional `Idempotency-Key`, & Trigger/Re-run Guards
- **Status:** APPROVED
- **Affected Scope:** `modules/reconciliation`, SRS Screen 9 UI
- **Baseline References:**
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.4: Lists 5 Reconciliation endpoints only (no list endpoint; marks `Idempotency-Key` as `—` on `POST /imports/:batchId/reconciliations`).
  - `docs/baseline/DMGW_State_Machines_v1.0_Final.md` §2.3 (`SM-1A`, `HLD-4A`, `HLD-5C`).
- **Description:** Screen 9 requires displaying existing Reconciliation runs for a Batch (persisting across page reloads), and the Phase 3 requirements ask for `Idempotency-Key` support and duplicate/stale guards on `POST /imports/:batchId/reconciliations`.
- **Proposed Options:**
  - **Option A (Recommended — Mirrors Phase 1 `CONFLICT-05` & `CONFLICT-07`):**
    1. Add 2 additive read endpoints (zero conflict with the 113 baseline endpoints):
       - `GET /api/v1/imports/:batchId/reconciliations` (`reconciliation:read`, scope `dataBatch`, paginated `?page&limit`, newest first).
       - `GET /api/v1/datasets/:datasetId/reconciliations` (`reconciliation:read`, scope `dataset`, paginated `?page&limit&status`, newest first).
    2. Apply `@Idempotent({ required: false })` on `POST /api/v1/imports/:batchId/reconciliations` with atomic `idempotencyService.markCompleted(..., tx)` inside the DB transaction. Frontend always sends `Idempotency-Key`; API replays or returns `409 IDEMPOTENCY_PAYLOAD_MISMATCH` / `409 IDEMPOTENCY_IN_PROGRESS` whenever supplied, while remaining compatible with API Spec clients that omit it.
    3. **Trigger & Finalize Guards:**
       - Trigger checks: `batch.status === 'VALID'` (`409 INVALID_STATE_TRANSITION`), `dataset.status === 'ACTIVE'` (`409 INVALID_STATE_TRANSITION`), `batch.schemaVersionId === dataset.activeSchemaVersionId` (`409 SCHEMA_MISMATCH`), no in-flight `QUEUED`/`RUNNING` reconciliation on `batchId` (`409 INVALID_STATE_TRANSITION`), and no `COMPLETED` reconciliation on the same `(batchId, currentBaseVersionId)` with an open Import CR (`DRAFT | SUBMITTED | IN_CHANGE_SET`) (`409 INVALID_STATE_TRANSITION`). Records Audit `RECONCILIATION_TRIGGERED`.
       - Worker Finalize (`RUNNING -> COMPLETED`): Acquires `DatabaseService.lockDatasetsForUpdate([datasetId], tx)` (`HLD-4A`), verifies `dataset.currentVersionId === reconciliation.baseDatasetVersionId` and `dataset.activeSchemaVersionId === reconciliation.schemaVersionId`. If drifted -> marks `reconciliations = FAILED`, throws `UnrecoverableError`, creates no CR, records Audit `RECONCILIATION_FAILED`. Transient infra errors auto-retry up to 2 times (`5s -> 15s`, `attempts: 3`) before terminal `SYSTEM_ERROR`.
  - **Option B:** Strictly expose only the 5 endpoints in API Spec §3.4 (Screen 9 cannot reload batch reconciliation history) and require `Idempotency-Key` (`required: true`).
- **Approved Decision:** **Option A** approved by Human on 2026-12-20 (Additive `GET /imports/:batchId/reconciliations` & `GET /datasets/:datasetId/reconciliations`; `@Idempotent({ required: false })` on `POST /imports/:batchId/reconciliations`; trigger & worker `FOR UPDATE` drift guards; `INFO-12..15` approved).

---

## Traceability & Additive Protected Core Notes (For Explicit Approval)

### INFO-12: Additive `@dmgw/shared` Phase 3 Contracts
- **Protected Core File:** `packages/shared/src/contracts.ts` (+ `packages/shared/src/contracts.spec.ts`)
- **Change:** Strictly additive export of `RECONCILIATION_RUN_JOB = 'reconciliation-run'` and Phase 3 Reconciliation DTO interfaces (`ReconciliationDto`, `ReconciliationAcceptedResponseDto`, `ReconciliationJobPayload`, `ReconciliationDiffFieldDto`, `ReconciliationDiffItemDto`, `QueryReconciliationItemsRequestDto`, `QueryReconciliationItemsResponseDto`, `ReconciliationConflictDto`, `ResolveConflictItemDto`, `ResolveConflictsRequestDto`, `ResolveConflictsResponseDto`, `ImportChangeRequestSummaryDto`). Zero breaking edits to Phase 0–2 contracts.

### INFO-13: 1-Line Additive `ResourceScopeType` Entry
- **Protected Core File:** `apps/backend/src/core/security/security.decorators.ts`
- **Change:** Add `'reconciliation'` to `ResourceScopeType` union (1 line, identical to `'dataBatch'` in `INFO-08`).
- **Zero edits** to `PermissionGuard`, `DatabaseService`, `DuckDbHttpfsService` (already verified reading live MinIO Parquet in ~255ms!), `S3Service`, `IdempotencyService`, 53-table Drizzle schema, `docker-compose.dev.yml`, or `e2e/playwright.config.ts`.

### INFO-14: Cross-Module Facade Extensions & `WorkerAppModule` Wiring (`HLD-2B` & `HLD-2C`)
- **`IntakeFacade`:** Add `loadBatchFileIntoDuckDb(...)` wrapping `intake-file-parser.ts` so `reconciliation` reuses Phase 2's offline `.csv`/`.xlsx` loader strictly via `IntakeFacade` (zero internal cross-module file imports).
- **`VersioningFacade`:** Add `getVersionById(versionId, tx)` returning `{ id, datasetId, versionNumber, s3Key, schemaVersionId, status }` for Worker Base Parquet download.
- **`ChangeManagementFacade`:** Add real PostgreSQL implementations for `createImportChangeRequest(..., tx)`, `getChangeRequestByReconciliationId(reconciliationId, tx)`, `getChangeRequestsByReconciliationIds(reconciliationIds, tx)`, and `getOpenCompetingProposalsForDatasetBase(..., tx)`.
- **`WorkerAppModule` & `DataHeavyProcessor`:** Register controller-free `ChangeManagementFacade`, `ReconciliationFacade`, `ReconciliationWorkerService` in `WorkerAppModule` (0 HTTP controllers) and dispatch `RECONCILIATION_RUN_JOB` in `DataHeavyProcessor` alongside `INTAKE_PROCESS_BATCH_JOB`.

### INFO-15: Typed Field Comparison & `sourceScope` Rules (`SRS §6.2` + `DB-2C`)
- Compare incoming raw string values against Base Parquet typed values using schema `SchemaFieldDataType` normalization (`STRING`, `INTEGER`, `DECIMAL`, `BOOLEAN`, `DATE`, `TIMESTAMP`, `JSON`) to avoid false-positive `UPDATE` diffs.
- `DELETE_CANDIDATE` generation strictly obeys `SRS §6.2`:
  - `DELTA_IMPORT`: **0 `DELETE_CANDIDATE`**.
  - `FULL_IMPORT` + `sourceScope = null`: **0 `DELETE_CANDIDATE`** (*"Nếu không khai báo Source Scope, hệ thống tuyệt đối không tạo DELETE_CANDIDATE"*).
  - `FULL_IMPORT` + `sourceScope = { mode: 'ENTIRE_DATASET' }`: all base records absent from incoming batch.
  - `FULL_IMPORT` + `sourceScope = { mode: 'FILTER', conditions }`: only base records matching ALL filter conditions (`EQ` / `IN`, schema-field allowlisted + safely SQL-escaped, zero injection risk) that are absent from incoming batch.
