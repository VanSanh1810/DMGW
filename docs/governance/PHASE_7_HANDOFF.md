# Phase 7 Handoff Report — Pipeline DAG, Draft/Publish & Lineage Ready for Phase 8 Swarm

- **Project:** Data Migration & Governance Workspace (DMGW)
- **Date:** 2026-12-21
- **Status:** **READY FOR PHASE 8 (Export XLSX/CSV, 90-Day Retention Cron & Final Acceptance Suite)**
- **Swarm Execution Model:** Orchestrator + 8 Planned Sub-agents (`p7-shared-facades`, `p7-be-dag-lineage`, `p7-be-worker`, `p7-be-draft-exec`, `p7-fe-dag-workbench`, `p7-fe-draft-lineage`, `p7-test-be-int`, `p7-test-e2e`) running `gemini-4-neon-medium` with skills `ponytail` + Graph-First (`graphify`) across 5 collision-free waves (max 2 concurrent workers/wave; zero fix-helper waves required; all 8 workers killed/released between waves).
- **Approved Governance Decisions:** `docs/governance/conflicts/CONFLICTS_v1.7_phase7.md` (`CONFLICT-28`..`31` Option A + all mandatory technical constraints + `INFO-26`..`29`, indexed in `docs/governance/CONFLICTS.md`).

---

## 1. Phase 7 Deliverables Tree (Added & Updated Files)

```text
DMGW/
├── docs/governance/
│   ├── CONFLICTS.md                                  # Updated Master Index & Phase 7 v1.7 approved summary
│   ├── PHASE_7_HANDOFF.md                            # This handoff report
│   └── conflicts/
│       └── CONFLICTS_v1.7_phase7.md                  # Approved Phase 7 conflicts & Protected Core amendments (Option A)
├── packages/shared/src/
│   ├── contracts.ts                                  # Additive: EXEC_TEST_* constants + DAG Graph/Layout/Version/Restore, ExecTestResult, Execute, Draft/Publish/Reject, Execution History, and Lazy Lineage DTOs
│   └── contracts.spec.ts                             # Unit tests covering Phase 7 constants & contracts (10/10 passing)
├── apps/backend/
│   ├── src/
│   │   ├── core/security/security.decorators.ts      # Approved INFO-26: added 'dataNode' | 'execution' to ResourceScopeType
│   │   └── modules/
│   │       ├── dataset/facades/dataset.facade.ts     # Additive: getDatasetsByIds, getActiveSchemasByDatasetIds
│   │       ├── versioning/facades/versioning.facade.ts # Additive: @Optional() duckDbHttpfs/s3Service, DatasetVersionMetadataRow, getVersionsWithMetadataByIds, queryParquetRowsByS3Key
│   │       └── pipeline/                             # COMPLETE PHASE 7 SCOPE (+17 new endpoints -> 31 total endpoints, 5 scope resolvers)
│   │           ├── pipeline.module.ts                # Wired all 5 controllers & 6 services, forwardRef(() => ChangeManagementModule), registered 'dataNode' & 'execution' scopes
│   │           ├── facades/pipeline.facade.ts        # Additive: resolveProjectIdForDataNode, resolveProjectIdForExecution
│   │           ├── dto/
│   │           │   ├── pipeline-dag-lineage.dto.ts   # Zod schemas for DAG Graph/Layout/Restore, Execution List, Lineage Expand
│   │           │   └── pipeline-draft.dto.ts         # Zod schemas for Execute, Draft Publish/Reject, Draft Output Rows Query
│   │           ├── controllers/
│   │           │   ├── pipeline.controller.ts        # Preserved 6 Phase 6 routes + added 5 DAG Graph/Layout/Versions/Restore routes
│   │           │   ├── transformation-run.controller.ts # Preserved 5 Phase 6 routes + added POST .../execute & GET /runs/:runId/test-result
│   │           │   ├── transformation-draft.controller.ts # 4 canonical CONFLICT-28 Draft routes (GET draft, rows/query, publish w/ DraftPublishPolicy + @Idempotent, reject)
│   │           │   └── execution-lineage.controller.ts # 6 Execution History & Lazy Lineage routes
│   │           └── services/
│   │               ├── pipeline-dag.helper.{ts,spec.ts} # Pure Kahn cycle detection, <=1 DATA_NODE/dataset, strict bipartite edges, maxDagNodes guard (8/8 unit tests)
│   │               ├── pipeline-graph.service.ts     # getGraph, saveGraph (Save-to-Version + running-node archive guard), updateLayout (no version bump), listVersions, restoreVersion
│   │               ├── execution-lineage.service.ts  # Execution history + Lazy Lineage (UPSTREAM/DOWNSTREAM/BOTH, CR_APPLY/CS_APPLY sourceProvenance, base64url cursor, 50-node/50-depth caps, visitedVersionIds dedup)
│   │               ├── execution-lineage.helper.spec.ts # Unit tests for cursor, depth/limit guards, deduplication (5/5 unit tests)
│   │               ├── pipeline-output-materializer.helper.{ts,spec.ts} # DuckDB Ephemeral EXEC_TEST preview (100-row / 512 KB cap), raw_batch loader, canonical CONFLICT-19 Parquet materializer + SHA-256 (6/6 unit tests)
│   │               ├── pipeline-worker.service.ts    # Upgraded post-exit-0: EXEC_TEST -> Redis dmgw:exec-test:{runId} TTL 1800s; EXECUTE -> full Active Schema & rules validation -> canonical Parquet + S3 upload -> atomic single-Draft replacement w/ DRAFT_REPLACED cleanup
│   │               ├── transformation-run.service.ts # Preserved Phase 6 exec-test; added triggerExecute (SM-3A FOR UPDATE + active DAG edge verification) & getExecTestResult (410 EXEC_TEST_RESULT_EXPIRED)
│   │               └── transformation-draft.service.ts # Single-draft lifecycle: pipeline_nodes->datasets deterministic lock order, expectedDraftId guard, DATASET_LOCKED, SCHEMA_MISMATCH, SM-3B TARGET_VERSION_CHANGED (incl. null->realVersion), atomic multi-output Publish + UNAVAILABLE + 1-hop OUTDATED
│   └── test/integration/
│       ├── pipeline-dag-lineage.int-spec.ts          # 6 comprehensive real-Docker + MinIO + Redis + Postgres tmpfs integration scenarios (parallel-safe container assertion)
│       └── transformation-sandbox.int-spec.ts        # Hardened afterAll container ownership filter by testDb.dbName for parallel Jest isolation
├── apps/web/src/
│   ├── lib/pipeline-api.ts                           # Added all 17 Phase 7 typed API methods
│   ├── components/app-shell.tsx                      # Additive RBAC-gated Executions sidebar link (nav-project-executions)
│   └── app/projects/[projectId]/
│       ├── datasets/[datasetId]/versions/[versionId]/page.tsx # Additive "View Lineage" & Execution Detail provenance links (Screen 5)
│       ├── executions/
│       │   ├── page.tsx                              # Filterable paginated Execution History list (<Suspense>-wrapped)
│       │   └── [executionId]/page.tsx                # Immutable Execution Detail provenance snapshot with links to Screen 5 & Screen 19
│       ├── lineage/[versionId]/page.tsx              # SRS Screen 19 Read-only Lazy Lineage Viewer (1-hop upstream/downstream, cursor Load More, dedup/OUTDATED/origin-stop pills)
│       └── pipelines/
│           ├── page.tsx                              # Added "DAG Graph" link (open-graph-<code>) preserving all Phase 6 testids
│           ├── [pipelineId]/page.tsx                 # SRS Screens 14–15 Interactive Pipeline DAG Editor (Save Layout vs Save Graph Version, Version History & Restore, OUTDATED/DRAFT badges)
│           └── [pipelineId]/transformers/[nodeId]/
│               ├── page.tsx                          # Upgraded SRS Screens 16–17 Workbench: EXEC_TEST Redis preview table + 410 expired banner + Execute (Generate Draft) + Draft Review link
│               └── draft/page.tsx                    # SRS Screen 18 Draft Review & Atomic Multi-output Publish (DuckDB preview, SM-3B 2-step confirmation, Reject Draft)
├── e2e/tests/
│   └── phase7-pipeline-lineage.spec.ts               # Live api+worker+docker-socket-proxy+web Chromium E2E across Screens 14–19
└── graphify-out/                                     # Refreshed AST knowledge graph (3,003 nodes, 10,379 edges, 113 communities)
```

---

## 2. Backend Phase 7 REST API Surface (+17 Endpoints — 31 Total in `modules/pipeline`)

| Endpoint | Permission & Scope | Highlights |
| --- | --- | --- |
| `GET /api/v1/pipelines/:pipelineId/graph` | `pipeline:read` (`pipeline`) | Optional `?versionId=`; hydrates `DATA_NODE` (`datasetCode`, `datasetCurrentVersionNumber`, `isOutdated`) & `TRANSFORMER_NODE` (`latestVersionNumber`, `hasDraft`) + `maxDagNodes`. |
| `PUT /api/v1/pipelines/:pipelineId/graph` | `pipeline:manage` (`pipeline`) | Save-to-Version: `<= 1 DATA_NODE/dataset`, strict bipartite edges, Kahn cycle check (`400 DAG_CYCLE_DETECTED`), `maxDagNodes` (`400 DAG_NODE_LIMIT_EXCEEDED`), active-run archive guard (`409 CONCURRENT_EXECUTION_EXISTS`), creates new `ACTIVE` `pipeline_versions` + `PIPELINE_VERSION_CREATED` Audit. |
| `PATCH /api/v1/pipelines/:pipelineId/layout` | `pipeline:manage` (`pipeline`) | Updates `pipeline_nodes.pos_x`/`pos_y` only — never creates a `pipeline_versions` row (`API-4A`). |
| `GET /api/v1/pipelines/:pipelineId/versions` | `pipeline:read` (`pipeline`) | Paginated immutable `pipeline_versions` (`versionNumber DESC`) with `nodeCount`/`edgeCount`. |
| `POST /api/v1/pipelines/:pipelineId/versions/:versionId/restore` | `pipeline:manage` (`pipeline`) | Clones historical snapshot into `versionNumber + 1` (`ACTIVE`, `restoredFromVersionId`), enforces `maxDagNodes`, acyclicity, and active-run archive guard + `PIPELINE_VERSION_RESTORED` Audit. |
| `POST /api/v1/pipelines/:pipelineId/transformers/:nodeId/execute` | `transform:execute` (`pipeline`) | `@Idempotent({ required: true })`, `202 Accepted`; verifies active version DAG acyclicity + contract datasets match active `INPUT`/`OUTPUT` edges (`422 OUTPUT_CONTRACT_MISMATCH`), `AC-17` explicit `inputVersions`, target Active Schemas, and `SM-3A` (`FOR UPDATE` -> `409 CONCURRENT_EXECUTION_EXISTS`). Phase 6 `exec-test` kept 100% backward-compatible. |
| `GET /api/v1/runs/:runId/test-result` | `transform:read` (`transformationRun`) | Reads `ExecTestResultDto` from Redis `dmgw:exec-test:{runId}` (`TTL 1800s`): `400` non-`EXEC_TEST`, `409` non-`SUCCESS`, **`410 EXEC_TEST_RESULT_EXPIRED`** when expired (`API-4C`). |
| `GET /api/v1/transformers/:nodeId/draft` | `transform:read` (`transformerNode`) | Returns `{ data: TransformationDraftDto \| null }` with hydrated inputs/outputs, `staleTargetDatasets`, and `schemaMismatchTargets`. |
| `POST /api/v1/transformers/:nodeId/draft/outputs/:outputName/rows/query` | `transform:read` (`transformerNode`) | Stateless DuckDB `httpfs` preview (max `pagination.data_max_limit = 200`) via `VersioningFacade.queryParquetRowsByS3Key`. |
| `POST /api/v1/transformers/:nodeId/draft/publish` | `transform:publish` (`transformerNode`) + `DRAFT_PUBLISH` policy | `@Idempotent({ required: true })`; deterministic lock order (`pipeline_nodes FOR UPDATE` -> `lockDatasetsForUpdate ORDER BY id ASC FOR UPDATE`), `expectedDraftId` check, `409 DATASET_LOCKED`, `409 SCHEMA_MISMATCH`, 2-step `SM-3B` `409 TARGET_VERSION_CHANGED` (incl. `null -> realVersion`); atomically creates `executions` + I/O + all `dataset_versions` (reusing `artifact_s3_key`, 0 S3 cleanup queued), marks open CR/CS `UNAVAILABLE`, flags 1-hop downstream `is_outdated = TRUE`, deletes Draft, emits `TRANSFORM_DRAFT_PUBLISHED` Audit. |
| `POST /api/v1/transformers/:nodeId/draft/reject` | `transform:reject_draft` (`transformerNode`) | Locks `pipeline_nodes FOR UPDATE`, checks optional `expectedDraftId`, queues all `artifact_s3_key`s into `pending_artifact_cleanups` (`DRAFT_REJECTED`), deletes Draft, emits `TRANSFORM_DRAFT_REJECTED` Audit. |
| `GET /api/v1/transformers/:nodeId/executions` | `version:read` (`transformerNode`) | Paginated immutable Execution History for a TransformerNode. |
| `GET /api/v1/executions` | `version:read` (`projectId` query) | Project-scoped filterable Execution History (`?projectId`, `?pipelineId`, `?transformerNodeId`, `?datasetId`). |
| `GET /api/v1/executions/:executionId` | `version:read` (`execution`) | Immutable Execution Detail snapshot (`runtimeImageTag`, `dependencyManifest`, `parameters`, inputs/outputs). |
| `GET /api/v1/data-nodes/:nodeId/versions/:versionId/lineage` | `lineage:read` (`dataNode`) | Canonical API Spec root + 1-hop upstream loader (verifies `version.datasetId === dataNode.datasetId`). |
| `GET /api/v1/versions/:versionId/lineage` | `lineage:read` (`datasetVersion`) | Direct Version root + 1-hop upstream loader for Screen 5 & Execution Detail. |
| `POST /api/v1/lineage/expand` | `lineage:read` (`datasetVersion` via body) | 1-hop lazy expansion (`direction`: default `'UPSTREAM'`, supports `'DOWNSTREAM' \| 'BOTH'`), `lineage.max_expand_nodes` (50) & `lineage.max_depth` (50) guards, base64url cursor pagination, `visitedVersionIds` deduplication, clean `CR_APPLY`/`CS_APPLY` `sourceProvenance` stop with 0 errors when `sourceExecutionId === null`. |

---

## 3. Phase 7 Exit Criteria Verification (All Gates + Hygiene Passed — Exit Code 0)

| Gate | Command / Check | Result |
| --- | --- | --- |
| Local Infra | `docker compose -f docker-compose.dev.yml ps` | **PASS** (5/5 containers `healthy`: `postgres`, `postgres-test`, `redis`, `minio`, `dmgw-docker-socket-proxy`; `dmgw-py-runtime:1.0.0` untouched) |
| Typecheck | `pnpm typecheck` | **PASS** (5/5 workspace tasks, `strict: true`, 26.2s, exit 0) |
| Lint | `pnpm lint` | **PASS** (5/5 workspace tasks, 0 errors, 11.4s, exit 0) |
| Build | `pnpm build` | **PASS** (3/3 tasks: `@dmgw/shared`, `@dmgw/backend`, `@dmgw/web` [31 routes], 42.6s, exit 0) |
| Unit Tests | `pnpm test` | **PASS** (`@dmgw/shared`: 10/10; `@dmgw/backend`: 14/14 suites, 87/87 tests incl. `pipeline-dag.helper`, `execution-lineage.helper`, `pipeline-output-materializer.helper`, 14.3s, exit 0) |
| Integration Tests | `pnpm test:int` | **PASS** (21/21 suites, 57/57 tests in parallel on `postgres-test` tmpfs — Phases 0–7 incl. 6/6 real-Docker `pipeline-dag-lineage.int-spec.ts` [43.8s] & 7/7 `transformation-sandbox.int-spec.ts` [48.5s], 114.3s total, exit 0) |
| E2E Tests | `pnpm test:e2e` | **PASS** (8/8 Chromium specs: `smoke-auth` 1.9s + `phase1` 6.8s + `phase2` 8.9s + `phase3` 16.8s + `phase4` 15.8s + `phase5` 7.3s + `phase6` 12.7s + `phase7-pipeline-lineage` 16.8s, 2.1m total, exit 0) |
| Architecture & Hygiene | Diff, Strict Facade, Worker, Docker, LF, `/tmp/`, Ports | **PASS** (0 changes in `docs/baseline/`, 0 cross-module schema imports across all 10 modules, `WorkerAppModule` 0 HTTP controllers, 0 lingering `dmgw.managed=true` containers, 0 CRLF across all modified/new files + normalized `graphify-out`, 0 hardcoded host `/tmp/`, 0 listeners on `3000`/`3001`) |

---

## 4. `graphify` Knowledge Graph Reference for Phase 8

Refreshed after Phase 7 (`graphify update .`, 0 LLM tokens, date backup directory `2026-12-21` removed, LF normalized):

- **Artifact Paths:**
  - Graph JSON: `graphify-out/graph.json` (`3,003` nodes, `10,379` edges, `113` communities)
  - Report & Manifest: `graphify-out/GRAPH_REPORT.md`, `graphify-out/manifest.json`, `graphify-out/graph.html`
- **Standard Token-Saving CLI Commands (`graphify 0.9.131`):**
  - `graphify def <SymbolName>`
  - `graphify callers <Name> --depth 2` / `graphify callees <Name>` / `graphify importers <relative/file.ts>` / `graphify affected "<Node>"`
  - `graphify outline <relative/file.ts>`
  - `graphify cycles --max-length 5 --top 25`
  - `graphify query "<question>" --budget 2000 --depth 2` / `graphify explain "<Node>"`
  - `graphify update .` *(after code changes; delete any `graphify-out/<YYYY-MM-DD>/` backup dir and normalize LF in `graphify-out/*.{json,md}` on Windows).*

---

## 5. Readiness & Boundaries for Phase 8 (Export, Retention Cron & Final Acceptance)

1. **Ready Phase 0–7 Foundation:**
   - All 9 core workflow domains (`iam`, `workspace`, `config`, `audit`, `dataset`, `intake`, `reconciliation`, `change-management`, `versioning` [versions + viewer], `pipeline` [DAG, sandbox, preview, multi-output draft/publish, executions, `OUTDATED`, lazy lineage]) are implemented and verified end-to-end.
   - `deliveries` and `delivery_artifacts` tables are already in place in `versioning.schema.ts`; `exceljs`, `S3Service`, `DuckDbEphemeralFactory`, `ArtifactCleanupService`, and `MaintenanceProcessor` are live and ready for Phase 8 Export XLSX/CSV + 90-day Retention Cron (`retention.days`).
2. **Deferred Scope Kept Clean:** Export XLSX/CSV endpoints (`POST/GET /datasets/:id/exports`, `GET /exports/:deliveryId`, `GET /exports/:deliveryId/download` — Screen 21), 90-day Retention Cron for technical logs (`transformation_run_logs`) & batch error reports, and the consolidated Acceptance Test (`AC-01..26`) verification suite remain cleanly scoped for Phase 8.
3. **Windows 8 GB RAM Operating Rule:** Continue capping concurrent Swarm workers to 2 per wave, killing completed workers between waves before `pnpm build`/`test:int`/`test:e2e`, filtering any parallel Docker integration test container assertions by `testDb.dbName`, and overriding Sandbox `ProjectConfig` (`sandbox.max_vcpu = 0.5`, `sandbox.max_memory_gb = 0.5`) in tests.
