# Baseline Conflicts & Human-in-the-Loop Escalation Log (Master Index)

## Mandatory Governance Protocol (Non-Negotiable)

1. **`docs/baseline/` is Read-Only (SSOT).** Never edit any file under `docs/baseline/`.
2. **No Business Logic Guessing.** If any agent discovers a contradiction between baseline documents (column names, enum values, HTTP methods/paths, RBAC permissions, state transitions) or missing business specification:
   - Create a **new versioned conflict file** under `docs/governance/conflicts/` named `CONFLICTS_v<major>.<minor>_<phase-or-topic>.md` (e.g., `CONFLICTS_v1.1_phase1.md`, `CONFLICTS_v1.2_phase2.md`). Never overwrite prior versioned conflict archives.
   - Register the new file in the **Versioned Conflict Archive Index** table below.
   - **STOP** implementing the affected scope immediately.
   - Escalate to the Human / Orchestrator and wait for explicit written approval before proceeding.
3. Once approved, update the entry's `Status` to `RESOLVED` and record `Approved Decision` + date in both the versioned file and the index below.

### Conflict Entry Template

```markdown
### CONFLICT-XX: <Short Title>
- **Status:** OPEN | RESOLVED
- **Affected Scope:** <Modules / Deliverables>
- **Baseline References:** <Exact file paths and sections>
- **Description:** <Exact mismatch or missing specification>
- **Proposed Options:**
  - **Option A (Recommended):** ...
  - **Option B:** ...
- **Approved Decision:** _Pending human approval_
```

---

## Versioned Conflict Archive Index

| Version | File | Scope | Status | Summary |
| --- | --- | --- | --- | --- |
| `v1.0` | [CONFLICTS_v1.0_phase0.md](conflicts/CONFLICTS_v1.0_phase0.md) | Phase 0 (`iam`, `workspace`, `config`, `audit`, `db:seed`) | **RESOLVED** (2026-12-20) | `CONFLICT-01`..`04` approved with **Option A**; `INFO-01`..`04` confirmed. |
| `v1.1` | [CONFLICTS_v1.1_phase1.md](conflicts/CONFLICTS_v1.1_phase1.md) | Phase 1 (`dataset`, `@dmgw/shared`, Foundation UI) | **APPROVED** (2026-12-20) | `CONFLICT-05`..`07` approved with **Option A** (+ fieldName immutability, no-JSON BK, required/nullable JSDoc, real `ChangeManagementFacade` UNAVAILABLE); `INFO-05`..`07` approved. |
| `v1.2` | [CONFLICTS_v1.2_phase2.md](conflicts/CONFLICTS_v1.2_phase2.md) | Phase 2 (`intake`, `data-heavy` Worker, Screens 8–9 UI) | **APPROVED** (2026-12-20) | `CONFLICT-08`..`11` approved with **Option A** (CSV BOM Error Report, `SourceScopeDto`, real `REFERENCE` Parquet lookup, offline `.xlsx` via `exceljs`); `INFO-08`..`11` approved. |
| `v1.3` | [CONFLICTS_v1.3_phase3.md](conflicts/CONFLICTS_v1.3_phase3.md) | Phase 3 (`reconciliation`, `data-heavy` Worker, `httpfs` Diff Query, Screens 9–11 UI) | **APPROVED** (2026-12-20) | `CONFLICT-12`..`15` approved with **Option A** (auto Import CR `DRAFT`, 3-way competing CR conflicts, 8-col Diff Parquet via `httpfs`, additive list endpoints & `@Idempotent`); `INFO-12`..`15` approved. |
| `v1.4` | [CONFLICTS_v1.4_phase4.md](conflicts/CONFLICTS_v1.4_phase4.md) | Phase 4 (`change-management`, Two-Phase Async Commit, CS Validation/Merge, Zombie Lock Rescue, Screens 12–13 UI) | **APPROVED** (2026-12-20) | `CONFLICT-16`..`19` approved with **Option A** (Manual CR payload & validation timing, CS cross-CR precedence w/ resolved conflicts, standalone Approve guard + `DELETE_CANDIDATE` & persisted Completeness Audit, unified `items/query` + native typed Parquet); `INFO-16`..`18` approved. |
| `v1.5` | [CONFLICTS_v1.5_phase5.md](conflicts/CONFLICTS_v1.5_phase5.md) | Phase 5 (`versioning`, `audit`, `idempotency`, `@dmgw/shared`, Screens 5 & 20 UI) | **APPROVED** (2026-12-20) | `CONFLICT-20`..`23` approved with **Option A** (Data Viewer filter/projection contract, `/versions/:id/changes` provenance vs Parquet diff, Audit query aliases/`:eventId`/UI routes, `AC-26` `IDEMPOTENCY_TTL_RESOLVER` DI fix & `IDEMPOTENCY_CLEANUP_JOB`); `INFO-19`..`21` approved. |
| `v1.6` | [CONFLICTS_v1.6_phase6.md](conflicts/CONFLICTS_v1.6_phase6.md) | Phase 6 (`docker-socket-proxy`, `python-sandbox`, `pipeline` Transformation/Runs/Logs/Cancel, `transform-exec` & Reaper, Screens 16–17 UI) | **APPROVED** (2026-12-20) | `CONFLICT-24`..`27` approved with **Option A** (4 Pipeline + 2 Transformer Node + `exec-test` `@Idempotent(required:true)` + `pipeline.max_nodes`, `SUCCESS` + isolated user-exec Import Guard + 2-layer isolation tests + default image seed, WSL2 `HostConfig.Mounts` + non-root `10001`, `docker-socket-proxy` 127.0.0.1 + `node:http` demux + `startedContainer`); `INFO-22`..`25` approved. |
| `v1.7` | [CONFLICTS_v1.7_phase7.md](conflicts/CONFLICTS_v1.7_phase7.md) | Phase 7 (`pipeline` DAG/Layout/Restore, `EXEC_TEST` Redis Preview, `EXECUTE` Draft/Publish/Reject, Execution History, `OUTDATED` 1-hop, Lazy Lineage, Screens 14–19 UI) | **APPROVED** (2026-12-21) | `CONFLICT-28`..`31` approved with **Option A** (+ deterministic `pipeline_nodes`->`datasets` lock order, `expectedDraftId`, no-cleanup reused S3 keys, archive-running-node block, `execute` DAG-edge match keeping `exec-test` P6-compat, `null`->published `SM-3B`, clean `CR_APPLY`/`CS_APPLY` upstream stop); `INFO-26`..`29` approved. |
| `v1.8` | [CONFLICTS_v1.8_phase8.md](conflicts/CONFLICTS_v1.8_phase8.md) | Phase 8 (Export XLSX/CSV & Delivery Metadata, 90-Day Retention Cron, Screen 21 UI, Final `AC-01`..`AC-26` Acceptance) | **APPROVED** (2026-12-21) | `CONFLICT-32`..`35` approved with **Option A** (+ 7-type JSON-safe & 0-row XLSX/CSV, FE filename from `DeliveryArtifactDto.fileName`, cross-dataset guard, final-attempt-only `FAILED` on retry, per-project isolated `try/catch` + retention idempotency, clean `datasetIds` DI signature on `IntakeFacade`); `INFO-30`..`33` approved. |

---

## Phase 8 Approved Summary (v1.8 — 2026-12-21)

All 4 Phase 8 conflicts & 4 Protected Core / Facade notes were approved by Human with **Option A** (full archive in [conflicts/CONFLICTS_v1.8_phase8.md](conflicts/CONFLICTS_v1.8_phase8.md)):

- **CONFLICT-32 — APPROVED (Option A):** 0 DDL changes (53-table baseline frozen); `XLSX` streaming (`ExcelJS.stream.xlsx.WorkbookWriter`, sheets `Data` + `_Delivery_Metadata`) and UTF-8 BOM RFC-4180 `CSV` + `X-DMGW-*` headers; clean serialization across all 7 `SchemaFieldDataType` values (no `[object Object]` for `JSON`) and valid header + `_Delivery_Metadata` on 0-row versions; Frontend takes download filename directly from `DeliveryArtifactDto.fileName`.
- **CONFLICT-33 — APPROVED (Option A):** `@Idempotent({ required: false })` on `POST /datasets/:datasetId/exports` (Screen 21 sends `Idempotency-Key`); verify `datasetVersion.datasetId === datasetId`; lifecycle `QUEUED -> RUNNING -> COMPLETED | FAILED`; RBAC `export:create` (`PROJECT_ADMIN`/`DATA_OPERATOR`), `export:read` (`PROJECT_ADMIN`/`DATA_OPERATOR`/`APPROVER`), `DATA_REQUESTER` `403`; BullMQ `attempts: 3` only marks `FAILED` + `EXPORT_FAILED` Audit on final attempt or `UnrecoverableError`; S3 commit-failure fallback uses `ArtifactCleanupReason.APPLY_FAILED`; 4 Audit actions (`EXPORT_REQUESTED`, `DATASET_EXPORTED`, `EXPORT_FAILED`, `EXPORT_DOWNLOADED`).
- **CONFLICT-34 — APPROVED (Option A):** Daily repeatable `RETENTION_CLEANUP_JOB` (`86_400_000` ms) on `maintenance` queue; per-project isolated `try/catch`; cleans terminal `transformation_run_logs` and terminal `validation_runs.error_report_s3_key` (both `DATA_BATCH` and `CHANGE_SET`) older than effective `retention.days` while preserving all immutable official data; clean `IntakeFacade.collectAndClearExpiredErrorReports(datasetIds, cutoffDate, tx)` DI boundary (0 new module edges); retention idempotency verified in integration tests.
- **CONFLICT-35 — APPROVED (Option A):** Keep Phase 0–7 production code untouched; add `apps/backend/test/integration/mvp-acceptance-gaps.int-spec.ts` explicitly verifying `AC-12` (re-import deleted BK -> `INSERT`) and `AC-22` (Lineage immutable after `PUT /graph`) for 26/26 automated coverage.
- **INFO-30..33 — APPROVED:** Additive `'delivery'` in `ResourceScopeType`; additive `@dmgw/shared` contracts; controller-free `WorkerAppModule` wiring (`EXPORT_DELIVERY_JOB`, `RETENTION_CLEANUP_JOB`); additive read/maintenance Facade methods (`WorkspaceFacade`, `DatasetFacade`, `PipelineFacade`, `IntakeFacade`, `VersioningFacade`).

---

## Phase 7 Approved Summary (v1.7 — 2026-12-21)

All 4 Phase 7 conflicts & 4 Protected Core / Facade notes were approved by Human with **Option A** (full archive in [conflicts/CONFLICTS_v1.7_phase7.md](conflicts/CONFLICTS_v1.7_phase7.md)):

- **CONFLICT-28 — APPROVED (Option A):** Canonical single-draft SSOT endpoints (`GET /transformers/:nodeId/draft`, `POST /transformers/:nodeId/draft/outputs/:outputName/rows/query`, `POST /transformers/:nodeId/draft/publish`, `POST /transformers/:nodeId/draft/reject`), 0 DDL edits; lock `pipeline_nodes` `FOR UPDATE` before `lockDatasetsForUpdate(sortedTargetDatasetIds, tx)`; support optional `expectedDraftId` (`409 INVALID_STATE_TRANSITION` on mismatch); reuse `artifact_s3_key` on publish without enqueuing S3 cleanup.
- **CONFLICT-29 — APPROVED (Option A):** Canonical `PUT /graph` (1 `DATA_NODE`/dataset, bipartite edges, Kahn cycle check `400 DAG_CYCLE_DETECTED`, `pipeline.max_dag_nodes`), `PATCH /layout` (no version bump), `Restore` (`version_number + 1`), block `409 CONCURRENT_EXECUTION_EXISTS` if archiving a `TRANSFORMER_NODE` with active run (`QUEUED|RUNNING|CANCELLING`); `POST .../execute` verifies `SM-3A` + `inputContract`/`outputContract` datasets match `INPUT`/`OUTPUT` edges on `activeVersionId` while keeping `exec-test` 100% Phase 6 backward-compatible.
- **CONFLICT-30 — APPROVED (Option A):** Zero edits to `runtime/python-sandbox/`; `EXEC_TEST` caches up to 100 sample rows/output (512 KB cap) in Redis `dmgw:exec-test:{runId}` TTL 1800s (`410 EXEC_TEST_RESULT_EXPIRED`); `EXECUTE` runs full Active Schema + Validation Rules via `IntakeFacade.validateDuckDbRawBatchTable` + canonical DuckDB Parquet (`CONFLICT-19`); `publish` enforces `DATASET_LOCKED`, `SCHEMA_MISMATCH`, and `SM-3B` `TARGET_VERSION_CHANGED` (including `expectedBaseVersionId === null` -> real version).
- **CONFLICT-31 — APPROVED (Option A):** Canonical Execution History (`GET /transformers/:nodeId/executions`, `GET /executions/:executionId`, additive `GET /executions?projectId=...`) and Lazy Lineage (`GET /data-nodes/:nodeId/versions/:versionId/lineage`, additive `GET /versions/:versionId/lineage`, `POST /lineage/expand` defaulting `direction = 'UPSTREAM'` with optional `'DOWNSTREAM' | 'BOTH'`, 50-node/50-depth caps, cursor pagination, `visitedVersionIds` dedup, clean `CR_APPLY`/`CS_APPLY` upstream stop).
- **INFO-26..29 — APPROVED:** Additive `'dataNode' | 'execution'` in `ResourceScopeType`; additive `@dmgw/shared` contracts (+ `errors-and-config.ts` if needed); additive `DatasetFacade`/`VersioningFacade`/`PipelineFacade` + `forwardRef` DI wiring; 0 sandbox image changes.

---

## Phase 6 Approved Summary (v1.6 — 2026-12-20)

All 4 Phase 6 conflicts & 4 Protected Core / DI notes were approved by Human with **Option A** (full archive in [conflicts/CONFLICTS_v1.6_phase6.md](conflicts/CONFLICTS_v1.6_phase6.md)):

- **CONFLICT-24 — APPROVED (Option A):** Implement 4 canonical Pipeline endpoints, 2 forward-compatible Transformer Node endpoints (`GET/POST /pipelines/:pipelineId/transformers`), and Transformation Version / `exec-test` (`@Idempotent({ required: true })`, documented intentional deviation from API Spec §3.5 to prevent duplicate container spawns) / `runs` / `logs` / `cancel`. Enforce `pipeline.max_nodes` via `ConfigFacade` and emit `AuditEvent` on create/update/run/cancel.
- **CONFLICT-25 — APPROVED (Option A):** Keep `TransformationRunStatus.SUCCESS = 'SUCCESS'`, standardize JSONB contracts (`dependencyManifest`, `inputContract`, `outputContract`), idempotently seed 1 default `runtime_images` (`dmgw-py-runtime:1.0.0`), and enforce 2-layer Hybrid Allowlist with two mandatory rules: (1) scope `runner.py` AST + custom `__import__` strictly to the user `exec()` namespace so internal lazy imports of `pandas`/`pyarrow`/`numpy` stay intact; (2) integration tests independently prove both Import Guard (exit `42`) and real Docker isolation (`:ro` `/inputs`, `--read-only` rootfs, and `--network=none` via `DockerSandboxRunner`).
- **CONFLICT-26 — APPROVED (Option A):** Use `HostConfig.Mounts` + `toDockerBindPath` (`/run/desktop/mnt/host/<drive_lower>/...` on `win32`) + non-root `USER 10001:10001` + `ReadonlyRootfs: true` + `Tmpfs` 64m for `/tmp`.
- **CONFLICT-27 — APPROVED (Option A):** Bind `docker-socket-proxy` strictly to `127.0.0.1:2375` with minimal permissions, keep API `/api/v1/health` isolated (`HLD-2C`), and implement `DockerSandboxRunner` via `node:http` (0 CLI shell-out) with 8-byte log stream demuxing and `startedContainer` flag per `HLD-5C`.
- **INFO-22..25 — APPROVED:** `docker-socket-proxy` + env vars + `pnpm sandbox:build` + `scripts/dev.mjs`; `DockerSandboxRunner` + default `runtime_images` seed; `'transformerNode' | 'transformationRun'` in `ResourceScopeType` (`'pipeline'` already present) + controller-free `WorkerAppModule` wiring; additive `@dmgw/shared` contracts + symmetric `forwardRef` in `WorkspaceModule`/`VersioningModule`.

---

## Phase 5 Approved Summary (v1.5 — 2026-12-20)

All 4 Phase 5 conflicts & 3 Protected Core / Facade notes were approved by Human with **Option A** (full archive in [conflicts/CONFLICTS_v1.5_phase5.md](conflicts/CONFLICTS_v1.5_phase5.md)):

- **CONFLICT-20 — APPROVED (Option A):** `POST /versions/:versionId/rows/query` supports `page`, `limit` (enforced from `ConfigFacade` `pagination.data_max_limit` = 200), `columns?` projection, `sort?` (default `businessKeyColumns ASC`, forbids `JSON`), `filters?` (`EQ|NEQ|IN|CONTAINS|GTE|LTE|IS_NULL|IS_NOT_NULL` strictly schema-allowlisted & SQLi-escaped), `search?` (escaped `ILIKE` on BK); returns `{ versionId, datasetId, schemaVersionId, businessKeyColumns, columns, rows }` + `meta`; handles 0-row Parquet cleanly.
- **CONFLICT-21 — APPROVED (Option A):** `GET /versions/:versionId/changes` returns fast deterministic metadata (`changeSummary`, `parentVersion`, `schemaChangedFromParent`, hydrated CR/CS/Execution provenance with `itemsQueryEndpoint` links) without synchronous full Parquet-to-Parquet join on API Server.
- **CONFLICT-22 — APPROVED (Option A):** `GET /audit-events` preserves Phase 0 compatibility, adds `actorType`/`systemActorName`, dynamic `ConfigFacade` pagination ceiling, additive param aliases (`entityType`, `entityId`, `fromDate`, `toDate`), `actorName`/`actorEmail` hydration via `IamFacade`; adds `GET /audit-events/:eventId` with scope RBAC + anti-IDOR; UI Screen 20 exposed at both `/admin/audit` and `/projects/[projectId]/audit`.
- **CONFLICT-23 — APPROVED (Option A):** Fix `IDEMPOTENCY_TTL_RESOLVER` via `IdempotencyService.registerTtlResolver()` called from `ConfigModule.onModuleInit`; add `cleanupExpiredKeys()` + `IDEMPOTENCY_CLEANUP_JOB` (3600s repeatable on `maintenance` queue, keeping `WorkerAppModule` 0-controller); 90-day Retention deferred to Phase 8.
- **INFO-19..21 — APPROVED:** 1-line `'datasetVersion'` in `ResourceScopeType`; additive `IdempotencyService`/Worker wiring; additive `@dmgw/shared` contracts & read-only provenance Facades + `forwardRef(() => VersioningModule)`.

---

## Phase 4 Approved Summary (v1.4 — 2026-12-20)

All 4 Phase 4 conflicts & 3 Protected Core / Facade notes were approved by Human with **Option A** (full archive in [conflicts/CONFLICTS_v1.4_phase4.md](conflicts/CONFLICTS_v1.4_phase4.md)):

- **CONFLICT-16 — APPROVED (Option A):** Canonical `UpsertManualCrItemDto` (auto `businessKeyHash`, no BK `UPDATE`, no mixing `UPDATE` with `INSERT`/`DELETE` on same BK, auto `oldValue` via `httpfs`); `submit` rejects `422 EMPTY_CHANGE_REQUEST` if 0 effective changes (including Import CR with 100% `KEEP`); full schema + 9 rules validation executes async in Worker for both CS Validation & Standalone CR/CS Apply Pha 2 (rollback `HLD-5C` on fail).
- **CONFLICT-17 — APPROVED (Option A):** Deterministic ACTIVE CR order (`created_at ASC, id ASC`); a later Import CR's manually `RESOLVED` `reconciliation_conflict` supersedes the earlier competing proposal matching `existingProposedValue`; remaining competing mutations fail CS Validation with `CROSS_CR_CONFLICT` (`PENDING` + CSV Error Report).
- **CONFLICT-18 — APPROVED (Option A):** Standalone CR Approve blocks `409 COMPLETENESS_CHECK_FAILED` if any other `SUBMITTED` or `IN_CHANGE_SET` CR exists on `(datasetId, baseDatasetVersionId)` (`DRAFT` never blocks); `DELETE_CANDIDATE` `BULK` preserves individual overrides unless `clearIndividualOverrides: true`, `INDIVIDUAL` validates BK against Diff Parquet; `CS_APPROVE_BLOCKED_INCOMPLETE` Audit commits before throwing `409`; `?datasetId` required on flat list endpoints (supports `?baseDatasetVersionId=null`).
- **CONFLICT-19 — APPROVED (Option A):** Unified `QueryChangeRequestItemsResponseDto` (max 200/page; Import excludes `UNCHANGED` by default & hydrates conflicts + `deleteDecision`; Manual includes `itemId`); `DatasetVersion` Parquet uses native DuckDB/Parquet types (`VARCHAR`, `BIGINT`, `DOUBLE`, `BOOLEAN`, `DATE`, `TIMESTAMPTZ`, `VARCHAR` for JSON).
- **INFO-16..18 — APPROVED:** Additive `ArtifactCleanupService` in `S3Module`; additive `@dmgw/shared` contracts & job constants; minimal real Facade methods on `DatasetFacade`, `VersioningFacade`, `IntakeFacade`, `PipelineFacade`, `ReconciliationFacade`, `ChangeManagementFacade` + controller-free `WorkerAppModule` & `worker.processors.ts`.

---

## Phase 3 Approved Summary (v1.3 — 2026-12-20)

All 4 Phase 3 conflicts & 4 Protected Core notes were approved by Human with **Option A** (full archive in [conflicts/CONFLICTS_v1.3_phase3.md](conflicts/CONFLICTS_v1.3_phase3.md)):

- **CONFLICT-12 — APPROVED (Option A):** Worker auto-creates 1 Import CR (`DRAFT`) via `ChangeManagementFacade` in the same atomic `COMPLETED` transaction when total changes > 0 (no CR when 100% `UNCHANGED`); `resolve-conflicts` requires linked CR in `DRAFT`; Screen 10 shows the auto-created Import CR card.
- **CONFLICT-13 — APPROVED (Option A):** 3-way competing open CRs (`DRAFT | SUBMITTED | IN_CHANGE_SET`) on same `(dataset_id, base_dataset_version_id)`; `__record__` for DELETE vs UPDATE collisions; `conflict_count` = distinct conflicting records + additive `openConflictCount`/`totalConflictFieldCount`; nullable `resolutionValue` + `SM-1C` re-edit.
- **CONFLICT-14 — APPROVED (Option A):** Flat 8-column Diff Parquet on MinIO queried statelessly via `DuckDbHttpfsService` (allowlisted filter/sort, max 200/page) and enriched per page from PostgreSQL `reconciliation_conflicts`.
- **CONFLICT-15 — APPROVED (Option A):** Additive `GET /imports/:batchId/reconciliations` & `GET /datasets/:datasetId/reconciliations`; `@Idempotent({ required: false })` on `POST /imports/:batchId/reconciliations`; trigger & worker `FOR UPDATE` drift guards.
- **INFO-12..15 — APPROVED:** Additive `@dmgw/shared` contracts; 1-line `'reconciliation'` in `ResourceScopeType`; `IntakeFacade.loadBatchFileIntoDuckDb`, `VersioningFacade.getVersionById`, `ChangeManagementFacade` real Import CR & competing proposal queries; typed comparison + `SRS §6.2` `sourceScope = null` => 0 `DELETE_CANDIDATE`.

---

## Phase 2 Approved Summary (v1.2 — 2026-12-20)

All 4 Phase 2 conflicts & 4 Protected Core notes were approved by Human with **Option A** (full archive in [conflicts/CONFLICTS_v1.2_phase2.md](conflicts/CONFLICTS_v1.2_phase2.md)):

- **CONFLICT-08 — APPROVED (Option A):** UTF-8 BOM CSV Batch Error Report (`rowNumber,businessKey,fieldName,ruleCode,ruleVersion,ruleType,severity,rawValue,errorMessage`), canonical `ValidationErrorSummaryDto` (top 5 sample messages/rule) & `ColumnProfileStatDto[]`, additive `batch` on `202 Accepted`, and `{ data: null }` on `/profiling` while in progress.
- **CONFLICT-09 — APPROVED (Option A):** Canonical `SourceScopeDto` (`null` | `{ mode: 'ENTIRE_DATASET' }` | `{ mode: 'FILTER', conditions }`) validated against Active Schema; reject non-null `sourceScope` on `DELTA_IMPORT` (`400 VALIDATION_ERROR`).
- **CONFLICT-10 — APPROVED (Option A):** Real DuckDB `LEFT ANTI JOIN` `REFERENCE` validation against target Dataset's `PUBLISHED` Parquet snapshot (same `projectId`); fail non-null incoming values when target has no `PUBLISHED` version yet.
- **CONFLICT-11 — APPROVED (Option A):** Add `exceljs` + `multer`/`@types/multer` in `@dmgw/backend`; stream `.xlsx` first worksheet to temp CSV in `os.tmpdir()/dmgw-jobs/{jobId}` then feed DuckDB Ephemeral `read_csv` 100% offline.
- **INFO-08..11 — APPROVED:** Additive `@dmgw/shared` contracts & `'dataBatch'` in `ResourceScopeType`; disk-streaming `S3Service.uploadFileFromPath`/`downloadToFile`; direct `IdempotencyService` usage for multipart SHA-256; controller-free `WorkerAppModule` Facade wiring; `e2e/fixtures/worker.fixture.ts` keeping `playwright.config.ts` untouched.

---

## Phase 1 Approved Summary (v1.1 — 2026-12-20)

All 3 Phase 1 conflicts & 3 traceability notes were approved by Human with **Option A** (full archive in [conflicts/CONFLICTS_v1.1_phase1.md](conflicts/CONFLICTS_v1.1_phase1.md)):

- **CONFLICT-05 — APPROVED (Option A):** Added `PATCH /datasets/:datasetId/schemas/:schemaVersionId` (DRAFT only, enforces BK lock) and `PATCH /datasets/:datasetId/validation-rules/:ruleId` (locks `fieldName` with `409 INVALID_STATE_TRANSITION` if any rule version is attached to an `ACTIVE`/`ARCHIVED` schema; only `name`/`status` editable).
- **CONFLICT-06 — APPROVED (Option A):** Canonical `SchemaFieldDataType` & `SchemaFieldDefinitionDto` in `@dmgw/shared` with explicit JSDoc distinguishing `required` (column presence) vs `nullable` (null cell value), forbidding `dataType === 'JSON'` in `businessKeyColumns`, and requiring BK columns to have `required: true, nullable: false`.
- **CONFLICT-07 — APPROVED (Option A):** `@Idempotent({ required: false })` on 6 `dataset` POST endpoints with atomic `markCompleted(..., tx)` in the same `TransactionContext`; Frontend proactively sends `Idempotency-Key` on create/activate actions.
- **INFO-05..07 — APPROVED:** Minimal additive Protected Core amendments (`@dmgw/shared`, 2-line `ResourceScopeType` union); full real implementation + integration test for `ChangeManagementFacade.markOpenItemsUnavailableBySchemaChange(..., tx)`; preserve Phase 0 `smoke-auth.spec.ts` `data-testid`s on `/`.

---

## Phase 0 Resolved Summary (v1.0 — 2026-12-20)

All 4 Phase 0 baseline conflicts were approved by Human with **Option A** (full details archived in [conflicts/CONFLICTS_v1.0_phase0.md](conflicts/CONFLICTS_v1.0_phase0.md)):

- **CONFLICT-01 — RESOLVED (Option A):** `org:manage (SYS)` also authorizes `/organizations/:orgId/members`; `project:manage (ORG)` also authorizes `GET/PATCH /projects/:projectId`, `GET/POST/PATCH /projects/:projectId/members`, and lists all org projects in `GET /projects`.
- **CONFLICT-02 — RESOLVED (Option A):** All 4 PROJECT roles get `project:read`; `APPROVER` gets `cr:read`, `cs:read`, `intake:read`, `reconciliation:read` (fulfilling SRS §8.3); `audit:read` defaults to `PROJECT_ADMIN` and `APPROVER` only; `DATA_REQUESTER` does not get `cs:read` by default.
- **CONFLICT-03 — RESOLVED (Option A):** Added 7th SYSTEM permission `audit:read_system` (52 total permissions) assigned to `SYSTEM_ADMIN` for system-scope `GET /api/v1/audit-events`.
- **CONFLICT-04 — RESOLVED (Option A):** 16 canonical dot-case `system_configs` keys (8 overridable with initial `max_ceiling_value = config_value`, 8 system-only with `max_ceiling_value = null`); `PATCH /system/config` and `PATCH /projects/:projectId/config` accept `{ configs: [{ configKey, configValue, ... }] }`.
- **INFO-01..04 — CONFIRMED:** `runtime_image:manage` is `SYSTEM`-only; `IDEMPOTENCY_PAYLOAD_MISMATCH` returns `409 Conflict`; cancel run URL is `POST /api/v1/runs/:runId/cancel`; default `roles.code` are `SYSTEM_ADMIN`, `ORG_ADMIN`, `PROJECT_ADMIN`, `DATA_OPERATOR`, `DATA_REQUESTER`, `APPROVER`; login returns `403 USER_SUSPENDED` for `SUSPENDED` and `403 FORBIDDEN` for `INACTIVE`.
