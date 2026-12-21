# Baseline Conflicts & Technical Amendments — v1.7 (Phase 7: Pipeline DAG, `EXEC_TEST` Preview, Draft/Publish & Lazy Lineage)

- **Version:** `v1.7`
- **Phase / Scope:** Phase 7 — `pipeline` (DAG Save-to-Version, Layout, Restore, `EXEC_TEST` Redis Preview, `EXECUTE`, Multi-Output Draft Review/Reject/Atomic Publish, Execution History, Freshness `OUTDATED` 1-hop, Lazy Lineage Viewer), `PipelineWorkerService` (`EXEC_TEST` + `EXECUTE`), `@dmgw/shared`, Protected Core additive amendments, Frontend Screens 14–19, Integration & E2E tests.
- **Status:** **APPROVED** (2026-12-21) — All `CONFLICT-28`..`31` approved with **Option A** (+ mandatory technical constraints); `INFO-26`..`29` approved.
- **SSOT Reviewed:** `docs/baseline/DMGW_SRS_v1.0_Final.md` (§3.2, §4.2, §9, §10.3–10.4, §11.1–11.3, §14.2, §15 Screens 14–19, §16 `AC-15`..`AC-26`), `docs/baseline/DMGW High-Level Architecture Design (HLD) v1.0.md` (§4–§7, `HLD-4A/4C/5A/5C/6B`), `docs/baseline/DMGW_Database_Design_v1.0_Final.md` (§3.4 Cluster 4, `DB-2D`, `DB-4A/4B/4C`), `docs/baseline/DMGW_PostgreSQL_Schema_v1.0_Final.sql` (L599–820), `docs/baseline/DMGW_State_Machines_v1.0_Final.md` (§4.1–4.4, `SM-3A/3B/3C`), `docs/baseline/DMGW_API_Specification_v1.0_Final.md` (§3.5, §4.4–4.5, `API-1B`, `API-4A/4B/4C`).

---

## 1. Baseline Conflicts & Contract Decisions Requiring Approval

### CONFLICT-28: Canonical Transformation Draft Lifecycle, Physical Schema & Endpoint Paths (Single Current Draft vs Status-Based Drafts)
- **Status:** RESOLVED (2026-12-21)
- **Affected Scope:** `apps/backend/src/modules/pipeline`, `packages/shared`, `apps/web` (Screen 18)
- **Baseline References:**
  - `DMGW_PostgreSQL_Schema_v1.0_Final.sql` L742–778 (`transformation_drafts`, `transformation_draft_inputs`, `transformation_draft_outputs`)
  - `DMGW_Database_Design_v1.0_Final.md` §3.4 & `DB-4B`
  - `DMGW_State_Machines_v1.0_Final.md` §4.2 & `SM-3B`
  - `DMGW_API_Specification_v1.0_Final.md` §3.5 & §4.4
  - `DMGW_SRS_v1.0_Final.md` §3.2 & §10.4
- **Description:**
  The Phase 7 task brief informally mentions plural/status-based Draft URLs (`GET /transformers/:nodeId/drafts`, `GET /drafts/:draftId`, `POST /drafts/:draftId/publish`, `POST /drafts/:draftId/reject`) and Draft status transitions (`PENDING_REVIEW` / `PUBLISHED` / `REJECTED` / `SUPERSEDED`). However, all SSOT baseline documents unanimously specify a **single-active-draft-per-node** model with **no `status` column**:
  1. `transformation_drafts` has `UNIQUE (transformer_node_id)` and no `status`/`execution_id`/`published_by` columns.
  2. When a new `EXECUTE` succeeds, the old Draft's `artifact_s3_key`s are enqueued into `pending_artifact_cleanups` (`DRAFT_REPLACED`), the old `transformation_drafts` row is **deleted** (`ON DELETE CASCADE`), and the new Draft row + inputs/outputs are **inserted** atomically in 1 transaction.
  3. On Reject, `artifact_s3_key`s are enqueued into `pending_artifact_cleanups` (`DRAFT_REJECTED`), the `transformation_drafts` row is **deleted** (`ON DELETE CASCADE`), and Audit `TRANSFORM_DRAFT_REJECTED` is recorded.
  4. On Publish, after atomically creating `executions` + `execution_inputs` + `execution_outputs` + `dataset_versions` (reusing `artifact_s3_key` as the immutable `dataset_versions.s3_key`), the `transformation_drafts` row is **deleted** (without S3 cleanup) and Audit `TRANSFORM_DRAFT_PUBLISHED` is recorded.
  5. Canonical API Spec §3.5 endpoints & permissions are node-scoped:
     - `GET /api/v1/transformers/:nodeId/draft` (`transform:read`)
     - `POST /api/v1/transformers/:nodeId/draft/outputs/:outputName/rows/query` (`transform:read`, DuckDB `httpfs`, max 200 rows/page)
     - `POST /api/v1/transformers/:nodeId/draft/publish` (`transform:publish` + `@RequireDomainPolicy('DRAFT_PUBLISH')`, `@Idempotent({ required: true })`, 2-step `SM-3B` `409 TARGET_VERSION_CHANGED` with `acknowledgedTargetVersions`)
     - `POST /api/v1/transformers/:nodeId/draft/reject` (`transform:reject_draft` — already seeded for `PROJECT_ADMIN`, `DATA_OPERATOR`, `APPROVER` per SRS §3.2)
- **Proposed Options:**
  - **Option A (Recommended — Strict SSOT 100%, Zero DDL Changes):**
    1. Implement the exact 4 canonical node-scoped endpoints from API Spec §3.5 and State Machines §4.2 (`GET /transformers/:nodeId/draft`, `POST /transformers/:nodeId/draft/outputs/:outputName/rows/query`, `POST /transformers/:nodeId/draft/publish`, `POST /transformers/:nodeId/draft/reject`).
    2. `GET /transformers/:nodeId/draft` returns `{ data: TransformationDraftDto | null }` (`null` when no Draft currently exists, matching Phase 2 `CONFLICT-08` `/profiling` pattern for clean UI polling) and includes computed `staleTargetDatasets` (`expectedBaseVersionId !== currentVersionId`) and `schemaMismatchTargets` (`validatedSchemaVersionId !== activeSchemaVersionId`).
    3. `POST /transformers/:nodeId/draft/reject` enforces `Permission.TRANSFORM_REJECT_DRAFT`, accepts `{ reason?: string }` (optional reason trimmed & stored on Audit `TRANSFORM_DRAFT_REJECTED`), records all `artifact_s3_key`s into `pending_artifact_cleanups` (`DRAFT_REJECTED`), and deletes the Draft atomically.
    4. Follow exact physical `DELETE`-on-replace/reject/publish semantics on `transformation_drafts` with zero changes to the Protected Core 53-table schema.
  - **Option B:** Alter `transformation_drafts` DDL to add `status`, drop `UNIQUE (transformer_node_id)`, and expose `/drafts/:draftId/*` routes (breaks SSOT DDL, State Machines §4.2, and API Spec §3.5).
- **Approved Decision:** **Option A — APPROVED (2026-12-21)** with mandatory constraints:
  1. Deterministic lock order to prevent deadlocks: lock `pipeline_nodes` (or `transformation_drafts`) `FOR UPDATE` **before** calling `lockDatasetsForUpdate(sortedTargetDatasetIds, tx)` in `publish`, and before deleting in `reject`.
  2. Support optional `expectedDraftId?: string` on `publish` and `reject` (if provided and current Draft has a different `id`, reject with `409 INVALID_STATE_TRANSITION`).
  3. On successful `publish`, reuse `artifact_s3_key` directly as `dataset_versions.s3_key` and NEVER enqueue those keys into `pending_artifact_cleanups`.

---

### CONFLICT-29: Pipeline DAG `PUT /graph` & `PATCH /layout` Payload Contract, Edge Rules & `EXECUTE` Preconditions
- **Status:** RESOLVED (2026-12-21)
- **Affected Scope:** `apps/backend/src/modules/pipeline`, `packages/shared`, `apps/web` (Screens 14–15)
- **Baseline References:**
  - `DMGW_API_Specification_v1.0_Final.md` §3.5 & `API-4A`
  - `DMGW_PostgreSQL_Schema_v1.0_Final.sql` L599–706
  - `DMGW_SRS_v1.0_Final.md` §10.3 & `AC-15`
  - `DMGW_State_Machines_v1.0_Final.md` §4.1 (`SM-3A`) & §4.4
- **Description:**
  API Spec §3.5 defines `GET /pipelines/:pipelineId/graph?versionId=`, `PUT /pipelines/:pipelineId/graph`, `PATCH /pipelines/:pipelineId/layout`, `GET /pipelines/:pipelineId/versions`, and `POST /pipelines/:pipelineId/versions/:versionId/restore`, but §4 omits sample request/response schemas and leaves 4 behavioral details open:
  1. **Node identity across saves & Phase 6 compatibility:** New DAG nodes have no DB `id` yet, while existing `TRANSFORMER_NODE`s (created via Phase 6 `POST /pipelines/:id/transformers` or prior `PUT /graph`) must retain their `pipeline_nodes.id` so `transformations`, `transformation_versions`, `transformation_runs`, and `transformation_drafts` stay intact.
  2. **Edge bipartite & dataset-uniqueness guard:** `pipeline_version_edges` has `CHECK (edge_role IN ('INPUT', 'OUTPUT'))` and `source_node_id != target_node_id`. If two separate `DATA_NODE`s in the same version pointed to the same `datasetId`, a logical data cycle (`D1(ds=10) -> T1 -> D2(ds=10)`) could bypass node-only cycle detection.
  3. **`PUT /graph` vs `PATCH /layout`:** Layout saves coordinates (`posX`, `posY`) on `pipeline_nodes` without creating a `pipeline_versions` row (`API-4A`). Graph save creates a new `ACTIVE` `pipeline_versions` (`version_number + 1`), archives the prior `ACTIVE` version, snapshots `pipeline_version_nodes` & `pipeline_version_edges`, marks omitted nodes `ARCHIVED` (never `DELETE`), and reactivates previously archived `nodeKey`s if re-added/restored with matching `(nodeType, datasetId)`.
  4. **`POST /pipelines/:pipelineId/transformers/:nodeId/execute` DAG validation:** Must verify `SM-3A` (reject `409 CONCURRENT_EXECUTION_EXISTS` if any `EXECUTE` run on `nodeId` is `QUEUED | RUNNING | CANCELLING`, serialized via `FOR UPDATE` on the `pipeline_nodes` row), `nodeId` belongs to `pipeline.activeVersionId`, the active version graph is acyclic, `inputVersions` satisfy `AC-17`, and every `outputContract` target dataset belongs to `projectId` and has an `ACTIVE` schema version.
- **Proposed Options:**
  - **Option A (Recommended):**
    1. Canonical `SavePipelineGraphRequestDto`: `{ nodes: Array<{ nodeKey, nodeType: 'DATA_NODE' | 'TRANSFORMER_NODE', name, datasetId?: string | null, transformationVersionId?: string | null, posX?: number, posY?: number, configSnapshot?: Record<string, unknown> | null }>, edges: Array<{ sourceNodeKey, targetNodeKey, edgeRole?: 'INPUT' | 'OUTPUT', contractKey?: string | null }>, changeNote?: string | null }`.
    2. Enforce:
       - Unique `nodeKey` per request; `nodes.length <= effectiveConfig(pipeline.max_dag_nodes)` (`400 DAG_NODE_LIMIT_EXCEEDED`).
       - Every `DATA_NODE` references an existing `ACTIVE` dataset in `pipeline.projectId`; **at most 1 `DATA_NODE` per `datasetId` in a single `PipelineVersion`** (`400 VALIDATION_ERROR`, guaranteeing node acyclicity === dataset acyclicity while supporting unlimited fan-out via multiple edges).
       - Strict bipartite edges: `DATA_NODE -> TRANSFORMER_NODE` (`edgeRole = 'INPUT'`), `TRANSFORMER_NODE -> DATA_NODE` (`edgeRole = 'OUTPUT'`); reject `DATA_NODE -> DATA_NODE` or `TRANSFORMER_NODE -> TRANSFORMER_NODE` (`400 VALIDATION_ERROR`).
       - Directed acyclicity verified via Kahn's topological sort (`400 DAG_CYCLE_DETECTED` with `details: { cycleNodeKeys }`).
       - Match existing `pipeline_nodes` by `(pipeline_id, node_key)` (forbid mutating `nodeType` or `datasetId` of an existing `nodeKey` to preserve historical FK integrity); auto-create `transformations` row for any new `TRANSFORMER_NODE`.
    3. Canonical `UpdatePipelineLayoutRequestDto`: `{ positions: Array<{ nodeId?: string, nodeKey?: string, posX: number, posY: number }> }` — updates `pipeline_nodes.pos_x`/`pos_y` only, never creates a `pipeline_versions` row.
    4. `POST /pipelines/:pipelineId/versions/:versionId/restore`: clones `pipeline_version_nodes` + `pipeline_version_edges` into a new `ACTIVE` `pipeline_versions` (`version_number + 1`, `restored_from_version_id = versionId`), re-checks `pipeline.max_dag_nodes` and acyclicity, reactivates referenced `pipeline_nodes` and archives non-referenced nodes, and emits Audit `PIPELINE_VERSION_RESTORED`.
    5. `POST /pipelines/:pipelineId/transformers/:nodeId/execute`: `@Idempotent({ required: true })`, enforces `SM-3A` (`FOR UPDATE` on `pipeline_nodes` -> `409 CONCURRENT_EXECUTION_EXISTS`), verifies active pipeline/node membership + DAG acyclicity + `AC-17` explicit `inputVersions` + target dataset `ACTIVE` schema (and `expectedSchemaVersionId` match if explicitly pinned on `outputContract`), keeps Phase 6 `GET/POST /pipelines/:id/transformers` intact.
  - **Option B:** Require pre-created numeric DB `nodeId`s for every node in `PUT /graph` and allow duplicate `DATA_NODE`s for the same dataset (adds extra round-trips for the DAG editor and complicates dataset-level cycle detection).
- **Approved Decision:** **Option A — APPROVED (2026-12-21)** with mandatory constraints:
  1. In `PUT /graph` and `restore`, reject with `409 CONCURRENT_EXECUTION_EXISTS` if the operation would archive (`ARCHIVED`) any `TRANSFORMER_NODE` that has an active run in `QUEUED | RUNNING | CANCELLING`.
  2. `POST /pipelines/:pipelineId/transformers/:nodeId/execute` MUST verify that all `datasetId`s in `inputContract` and `outputContract` match the `INPUT`/`OUTPUT` edges attached to `nodeId` in `pipeline.activeVersionId`. Keep `exec-test` 100% backward-compatible with Phase 6 (do not require DAG edges on `exec-test`).

---

### CONFLICT-30: `EXEC_TEST` Redis Preview Contract (`API-4C`), `EXECUTE` Output Validation & Canonical Parquet Materialization
- **Status:** RESOLVED (2026-12-21)
- **Affected Scope:** `apps/backend/src/modules/pipeline/services/pipeline-worker.service.ts`, `transformation-run.service.ts`, `transformation-draft.service.ts`, `packages/shared`
- **Baseline References:**
  - `DMGW_API_Specification_v1.0_Final.md` §3.5 & `API-4C`
  - `DMGW_State_Machines_v1.0_Final.md` §4.1–4.2 (`SM-3B`)
  - `DMGW_SRS_v1.0_Final.md` §10.4, `AC-18`, `AC-19`, `AC-20`
  - `docs/governance/conflicts/CONFLICTS_v1.4_phase4.md` (`CONFLICT-19` native DuckDB Parquet types)
- **Description:**
  1. `API-4C` defines Redis key `dmgw:exec-test:{runId}` with 30-minute TTL (`1800s`) and `410 Gone` (`EXEC_TEST_RESULT_EXPIRED`), but does not fix the sample row cap, response JSON shape, or error codes when a run is not `EXEC_TEST` or not yet `SUCCESS`.
  2. For `EXECUTE`, State Machines §4.1 requires checking `100%` of outputs against Output Contract and each Target Dataset's **Active Schema Validation** before creating/replacing `transformation_drafts`, and ensuring published Parquet files work seamlessly with Phase 5 `DuckDbHttpfsService` Data Viewer (including 0-row outputs and typed columns per `CONFLICT-19`).
  3. For `Publish Draft`, SRS §4.2 & State Machines §4.2 require re-verifying Active Schema + checking `SM-3B` stale targets (`409 TARGET_VERSION_CHANGED`), but do not specify the exact error code when a Target Dataset's Active Schema changed between `EXECUTE` and `Publish`.
- **Proposed Options:**
  - **Option A (Recommended):**
    1. **`EXEC_TEST` Redis Preview:** After Sandbox exits `0`, `PipelineWorkerService` reads `/outputs/<outKey>.parquet` using `DuckDbEphemeralFactory` (no change to `runtime/python-sandbox/runner.py` or `dmgw-py-runtime:1.0.0`!), extracts up to **100 sample rows per output** (soft JSON budget 512 KB across all outputs; sets `truncated: true` if trimmed), and writes `ExecTestResultDto` to Redis `dmgw:exec-test:{runId}` with `EX 1800`. `GET /api/v1/runs/:runId/test-result` returns `400 VALIDATION_ERROR` if `runMode !== 'EXEC_TEST'`, `409 INVALID_STATE_TRANSITION` if `status !== 'SUCCESS'`, and `410 EXEC_TEST_RESULT_EXPIRED` if Redis key is missing/expired.
    2. **`EXECUTE` Output Validation & Canonical Parquet:** After Sandbox exits `0`, `PipelineWorkerService` validates **every** output in `outputContract` inside Ephemeral DuckDB against the Target Dataset's current `ACTIVE` schema version using `IntakeFacade.validateDuckDbRawBatchTable(...)` (enforcing `required`, `nullable`, `dataType`, `BUSINESS_KEY` uniqueness, and all attached `validation_rule_versions`, including `REFERENCE`).
       - If **any** output has `errorCount > 0` (or target dataset lacks an `ACTIVE` schema, or pinned `expectedSchemaVersionId` mismatches): mark run `FAILED` with summarized `errorSummary`, leave any previous Draft untouched, queue any partial S3 uploads into `ArtifactCleanupService`, throw `UnrecoverableError`. Warnings (`WARNING`) do not block Draft creation and are stored in `validation_summary` & `output_validation_result`.
       - When all outputs pass (`errorCount === 0`): re-materialize each output via DuckDB into a native schema-typed Parquet (`CONFLICT-19`, supporting 0-row outputs cleanly), compute SHA-256 `content_hash`, upload to `projects/{projectId}/datasets/{targetDatasetId}/drafts/{runId}/{outputName}.parquet`, and atomically replace `transformation_drafts` + inputs/outputs (queueing replaced Draft keys with `DRAFT_REPLACED`) + mark run `SUCCESS` + emit `SYSTEM` Audit `TRANSFORM_DRAFT_CREATED`. If DB commit fails post-upload, queue newly uploaded keys into `ArtifactCleanupService` (`APPLY_FAILED`).
    3. **Publish Draft Schema & `SM-3B` Checks:** Inside `DatabaseService.lockDatasetsForUpdate(sortedTargetIds, tx)`:
       - Any `pendingCommitId !== null` -> `409 DATASET_LOCKED`.
       - Any `lockedDataset.activeSchemaVersionId !== draftOutput.validatedSchemaVersionId` -> `409 SCHEMA_MISMATCH` (`details: { mismatchedTargets }`).
       - Any `lockedDataset.currentVersionId !== draftOutput.expectedBaseVersionId` not matched by `acknowledgedTargetVersions[targetDatasetId] === lockedDataset.currentVersionId` -> `409 TARGET_VERSION_CHANGED` (`details: { changedTargets }` per API Spec §4.4).
  - **Option B:** Skip `validation_rule_versions` on `EXECUTE` (check column names only) and store raw Pandas Parquet without DuckDB type canonicalization (risks invalid data entering published versions and DuckDB Data Viewer type mismatches on 0-row/date outputs).
- **Approved Decision:** **Option A — APPROVED (2026-12-21)** (keep `runtime/python-sandbox/runner.py` & `dmgw-py-runtime:1.0.0` untouched; enforce Redis preview TTL 1800s + `410 EXEC_TEST_RESULT_EXPIRED`, full schema/rules validation + canonical DuckDB Parquet on `EXECUTE`, and `DATASET_LOCKED` / `SCHEMA_MISMATCH` / `SM-3B` `TARGET_VERSION_CHANGED` on `publish`, including `expectedBaseVersionId === null` changing to a real published `currentVersionId`).

---

### CONFLICT-31: Execution History Flat List & Lazy Lineage Endpoints / Direction Support (`API Spec §3.5/4.5` vs Phase 7 Brief)
- **Status:** RESOLVED (2026-12-21)
- **Affected Scope:** `apps/backend/src/modules/pipeline`, `packages/shared`, `apps/web` (Screens 5, 18, 19)
- **Baseline References:**
  - `DMGW_API_Specification_v1.0_Final.md` §3.5 & §4.5 (`API-1B`, `API-4B`)
  - `DMGW_SRS_v1.0_Final.md` §11.3, §14.2, `AC-22`
- **Description:**
  1. API Spec §3.5 defines `GET /transformers/:nodeId/executions` and `GET /executions/:executionId` (`version:read`), whereas the Phase 7 brief also mentions a project-level filterable list `GET /executions`.
  2. API Spec §3.5 & §4.5 define `GET /data-nodes/:nodeId/versions/:versionId/lineage` and `POST /lineage/expand` (`{ datasetVersionId, cursor?, limit?, visitedVersionIds?, currentDepth }`) as **upstream-only** (stopping at Source/Import per SRS §11.3 & `AC-22`), whereas the Phase 7 brief also mentions opening Lineage directly from Screen 5 (`GET /versions/:versionId/lineage`) and optional `direction: 'UPSTREAM' | 'DOWNSTREAM' | 'BOTH'`.
- **Proposed Options:**
  - **Option A (Recommended — Canonical API Spec + Clean Additive Extensions):**
    1. **Execution History:** Implement canonical `GET /api/v1/transformers/:nodeId/executions` (`version:read`, `transformerNode`) and `GET /api/v1/executions/:executionId` (`version:read`, `execution`), **plus** additive `GET /api/v1/executions?projectId=&pipelineId=&transformerNodeId=&datasetId=&page=&limit=` (`version:read`, `projectId` required for anti-IDOR scope check).
    2. **Lazy Lineage:**
       - Implement canonical `GET /api/v1/data-nodes/:nodeId/versions/:versionId/lineage` (`lineage:read`, scope `dataNode`, verifies `version.datasetId === dataNode.datasetId`) returning root + first 1-hop upstream.
       - Add additive `GET /api/v1/versions/:versionId/lineage` (`lineage:read`, scope `datasetVersion`) so Screen 5 Version Detail & Execution Detail can open Lineage for any `DatasetVersion` even without a specific `dataNodeId`.
       - Implement canonical `POST /api/v1/lineage/expand` (`lineage:read`, scope `datasetVersion` via `bodyOrQueryKey: 'datasetVersionId'`) with body `{ datasetVersionId, direction?: 'UPSTREAM' | 'DOWNSTREAM' | 'BOTH', cursor?, limit?, visitedVersionIds?, currentDepth }`:
         - Defaults `direction` to `'UPSTREAM'` (100% compatible with API Spec §4.5).
         - Supports optional `'DOWNSTREAM'` and `'BOTH'` (1-hop via `execution_inputs -> executions -> execution_outputs`).
         - Enforces `ConfigFacade` `lineage.max_expand_nodes` (50) and `lineage.max_depth` (50, rejecting `currentDepth >= maxDepth` with `400 VALIDATION_ERROR`), opaque cursor pagination (`API-1B`), and `visitedVersionIds` deduplication (`isDeduplicated: true`).
  - **Option B:** Strictly omit `GET /executions`, `GET /versions/:versionId/lineage`, and `DOWNSTREAM` direction in `POST /lineage/expand` (forces Screen 5 users to hunt for a DataNode ID first and omits downstream exploration requested in Phase 7 brief).
- **Approved Decision:** **Option A — APPROVED (2026-12-21)** with mandatory constraint: the `'UPSTREAM'` branch MUST cleanly handle `DatasetVersion`s whose `operationType` is `CR_APPLY` or `CS_APPLY` (returning `parentVersion` / CR/CS/Batch provenance info and stopping cleanly at Source/Import per SRS §11.3, with zero errors when `sourceExecutionId === null`).

---

## 2. Additive Protected Core & Cross-Module Facade Amendments (Traceability Notes)

### INFO-26: Additive `ResourceScopeType` Union Values (`apps/backend/src/core/security/security.decorators.ts`)
- **Status:** APPROVED (2026-12-21)
- **Scope:** Protected Core (`security.decorators.ts`) — 2-line additive change only (`PermissionGuard` untouched, since `PermissionGuard.resolveScope()` already supports `resourceType` + `bodyOrQueryKey`!).
- **Change:** Add `'dataNode' | 'execution'` to `ResourceScopeType` so `PipelineModule.onModuleInit()` registers DB-backed anti-IDOR scope resolvers for `GET /data-nodes/:nodeId/versions/:versionId/lineage` (`dataNode`) and `GET /executions/:executionId` (`execution`).

### INFO-27: Additive `@dmgw/shared` Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)
- **Status:** APPROVED (2026-12-21) (+ additive `errors-and-config.ts` if needed)
- **Scope:** Protected Core (`packages/shared/src/contracts.ts`) — strictly additive exports, 0 breaking changes to Phase 0–6 contracts.
- **Change:** Add `EXEC_TEST_REDIS_KEY_PREFIX`, `EXEC_TEST_TTL_SEC`, `EXEC_TEST_MAX_PREVIEW_ROWS`, DAG Graph/Layout/Version/Restore DTOs, `ExecTestResultDto`, `ExecuteTransformationRequestDto`, `TransformationDraftDto` / `PublishDraftRequestDto` / `PublishDraftResponseDto` / `RejectDraftRequestDto`, `ExecutionDto`, `LineageResponseDto` / `ExpandLineageRequestDto` / `ExpandLineageResponseDto`.

### INFO-28: Additive Cross-Module Facade Methods & DI Wiring (Strict Facade, 0 Cross-Module Schema Imports)
- **Status:** APPROVED (2026-12-21) (+ symmetric `forwardRef(() => PipelineModule)` in `ChangeManagementModule` if required; additive `worker.module.ts` provider wiring if required while keeping 0 HTTP controllers)
- **Scope:** `DatasetFacade`, `VersioningFacade`, `PipelineModule`, `ChangeManagementModule`, `WorkerAppModule` (0 HTTP controllers).
- **Change:**
  - `DatasetFacade`: add `getDatasetsByIds(ids, tx?)` and `getActiveSchemasByDatasetIds(ids, tx?)` for hydrating DAG DataNodes, Drafts, Executions, and Lineage without touching `dataset.schema.ts` from `pipeline`.
  - `VersioningFacade`: add `getVersionsWithMetadataByIds(versionIds, tx?)` and `queryParquetRowsByS3Key(...)` (using `@Optional()` injected global `DuckDbHttpfsService`, `S3Service`, `ConfigFacade` so existing 1-arg unit tests remain 100% compatible and `pipeline` never duplicates `DuckDbHttpfsService` SQL logic).
  - `PipelineModule`: import `forwardRef(() => ChangeManagementModule)` (and symmetric `forwardRef` where needed) for atomic `markOpenItemsUnavailableByVersionChange` on Draft Publish and CR provenance lookup in Lineage.
  - `PipelineWorkerService`: inject existing global/worker providers (`RedisService`, `DuckDbEphemeralFactory`, `DatasetFacade`, `IntakeFacade`, `ArtifactCleanupService`) — `WorkerAppModule` stays 100% controller-free (`HLD-2C`).

### INFO-29: Zero Changes to `runtime/python-sandbox/` (`dmgw-py-runtime:1.0.0`)
- **Status:** APPROVED (2026-12-21)
- **Scope:** Informational confirmation.
- **Detail:** `runtime/python-sandbox/runner.py` from Phase 6 already writes `/outputs/<outName>.parquet` and `/outputs/_result_meta.json`. All Phase 7 `EXEC_TEST` Redis preview extraction and `EXECUTE` schema validation / canonical Parquet materialization run cleanly in `PipelineWorkerService` via `DuckDbEphemeralFactory`, requiring **0 edits** to `runtime/python-sandbox/` and **0 Docker image rebuilds**.
