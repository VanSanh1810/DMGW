# Phase 6 Handoff Report — Transformation Foundation Ready for Phase 7 Swarm

- **Project:** Data Migration & Governance Workspace (DMGW)
- **Date:** 2026-12-21
- **Status:** **READY FOR PHASE 7 (Pipeline DAG, `EXEC_TEST` Preview, Draft/Publish & Lineage Swarm)**
- **Swarm Execution Model:** Orchestrator + 7 Planned Sub-agents (`p6-sandbox-runtime`, `p6-shared-core`, `p6-be-pipeline-api`, `p6-be-worker`, `p6-fe-workbench`, `p6-test-be-int`, `p6-test-e2e`) running `gemini-4-neon-medium` with skills `ponytail` + Graph-First (`graphify`) across 4 collision-free waves (max 2 concurrent workers/wave; zero fix-helper waves required).
- **Approved Governance Decisions:** `docs/governance/conflicts/CONFLICTS_v1.6_phase6.md` (`CONFLICT-24`..`27` Option A + mandatory technical constraints + `INFO-22`..`25`, indexed in `docs/governance/CONFLICTS.md`).

---

## 1. Phase 6 Deliverables Tree (Added & Updated Files)

```text
DMGW/
├── docker-compose.dev.yml                            # Added docker-socket-proxy (dmgw-docker-socket-proxy, 127.0.0.1:2375, minimal CONTAINERS/IMAGES/POST/PING=1, all other APIs 0)
├── .env.example & apps/backend/.env.example          # Added DOCKER_PROXY_URL/PORT, SANDBOX_WORK_DIR, SANDBOX_DOCKER_MOUNT_PREFIX, SANDBOX_DEFAULT_IMAGE_TAG, SANDBOX_PIDS_LIMIT
├── package.json                                      # Added cross-platform "sandbox:build": "node scripts/sandbox-build.mjs"
├── scripts/
│   ├── sandbox-build.mjs                             # Builds & verifies curated dmgw-py-runtime:1.0.0 image (Windows Native + POSIX)
│   └── dev.mjs                                       # Added dmgw-docker-socket-proxy to REQUIRED_CONTAINERS health gate
├── runtime/python-sandbox/
│   ├── requirements.txt                              # Pinned: pandas==2.2.3, pyarrow==18.1.0, numpy==2.1.3
│   ├── Dockerfile                                    # python:3.12-slim, non-root USER 10001:10001 (dmgw), --read-only compatible
│   └── runner.py                                     # Scoped user-exec AST + restricted __builtins__ Import Guard (preserves pandas/pyarrow internal lazy imports), deterministic exits 0/42/43/1, /outputs/_result_meta.json
├── docs/governance/
│   ├── CONFLICTS.md                                  # Updated Master Index & Phase 6 v1.6 approved summary
│   ├── PHASE_6_HANDOFF.md                            # This handoff report
│   └── conflicts/
│       └── CONFLICTS_v1.6_phase6.md                  # Approved Phase 6 conflicts & Protected Core amendments (Option A)
├── packages/shared/src/
│   ├── contracts.ts                                  # Additive: TRANSFORM_RUN_JOB, SANDBOX_REAPER_JOB, WORKER_TEMP_SWEEP_JOB, DEFAULT_SANDBOX_*, TransformRunJobPayload, Pipeline/Transformer/Version/Run/Log DTOs
│   └── contracts.spec.ts                             # Unit tests covering Phase 6 constants & contracts (9/9 passing)
├── apps/backend/
│   ├── src/
│   │   ├── core/config/{env.ts,env.spec.ts}          # 6 optional-with-default Sandbox/Proxy env vars + unit tests
│   │   ├── core/security/security.decorators.ts      # Approved INFO-24: added 'transformerNode' | 'transformationRun' ('pipeline' already present)
│   │   ├── core/infrastructure/database/seed.ts      # Idempotent seed of default curated runtime_images row (dmgw-py-runtime:1.0.0, preserves admin edits)
│   │   ├── core/infrastructure/sandbox/
│   │   │   ├── sandbox-runner.port.ts                # Additive port extensions (startedContainer, systemError, onContainerCreated, onLogChunk, shouldCancel, removeContainer, listManagedContainers, inspectContainer, ping)
│   │   │   ├── sandbox-path.helper.ts                # resolveSandboxWorkRoot (os.tmpdir()), toDockerBindPath (/run/desktop/mnt/host on win32), 8-byte demuxDockerLogStream
│   │   │   ├── docker-sandbox.runner.ts              # Real node:http Docker Engine API client via proxy (0 CLI shell-out): NetworkMode='none', ReadonlyRootfs=true, Tmpfs /tmp 64m, USER 10001:10001, NanoCpus/Memory/MemorySwap/PidsLimit/CapDrop/SecurityOpt, HostConfig.Mounts, sequential log streaming, timeout/cancel kill+remove
│   │   │   ├── sandbox.module.ts                     # Exports SANDBOX_RUNNER_PORT & DockerSandboxRunner
│   │   │   └── docker-sandbox.runner.spec.ts         # Unit tests for path helper, log demux, hardened create payload, mocked proxy lifecycle
│   │   ├── worker.module.ts                          # Imported SandboxModule; registered PipelineWorkerService, SandboxReaperService, WorkerTempSweeperService (HLD-2C: 0 HTTP controllers)
│   │   ├── worker/worker.processors.ts               # TransformExecProcessor (TRANSFORM_RUN_JOB), MaintenanceProcessor (SANDBOX_REAPER_JOB every 5m, WORKER_TEMP_SWEEP_JOB startup + every 15m)
│   │   └── modules/
│   │       ├── workspace/{workspace.module,services/workspace.service}.ts # Symmetric forwardRef(() => PipelineModule/PipelineFacade)
│   │       └── pipeline/                             # COMPLETE PHASE 6 SCOPE (14 endpoints, 3 scope resolvers, worker + reaper + sweeper)
│   │           ├── pipeline.module.ts                # forwardRef DI + ResourceScopeRegistry ('pipeline', 'transformerNode', 'transformationRun')
│   │           ├── facades/pipeline.facade.ts        # Preserved 3 existing methods + added 3 scope resolver helpers
│   │           ├── dto/pipeline.dto.ts               # Zod validation schemas for all 14 endpoints
│   │           ├── controllers/{pipeline,transformation,transformation-run}.controller.ts
│   │           └── services/
│   │               ├── pipeline.service.ts           # Pipeline CRUD (auto v1 ACTIVE), Transformer Nodes (enforces pipeline.max_dag_nodes), Immutable Transformation Versions (422 DISALLOWED_DEPENDENCY + cross-project dataset anti-IDOR)
│   │               ├── transformation-run.service.ts # Exec-Test (@Idempotent required:true, AC-17 explicit inputVersions, atomic tx + post-commit BullMQ enqueue), Runs list/detail, Incremental Logs (?afterOffset), Cancel (FOR UPDATE QUEUED->CANCELLED, RUNNING->CANCELLING)
│   │               ├── transformation-guard.helper.{ts,spec.ts} # Pure allowlist, contract key & inputVersions validators (9/9 unit tests)
│   │               ├── pipeline-worker.service.ts    # Full async Sandbox runner: FOR UPDATE claim, effective config, S3 input download, UTF-8 manifest, 1.5s CANCELLING heartbeat, 2 MB capped incremental logs, HLD-5C pre-start-only retry, output Parquet validation, guaranteed finally cleanup
│   │               ├── sandbox-reaper.service.{ts,spec.ts} # 5m expired dmgw.managed=true container reaper -> force remove + active run SYSTEM_ERROR + SYSTEM Audit
│   │               └── worker-temp-sweeper.service.ts # Startup + 15m stale temp directory sweeper
│   └── test/integration/
│       ├── transformation-sandbox.int-spec.ts        # 7 integration tests against real postgres-test + MinIO + docker-socket-proxy + dmgw-py-runtime:1.0.0
│       └── intake-{pipeline,validation-rules}.int-spec.ts # Parallelism hardening: suffixed mock jobId with -${testDb.dbName} to prevent concurrent temp-dir collision
├── apps/web/src/
│   ├── lib/pipeline-api.ts                           # Typed client for all 15 Phase 6 endpoints (always sends Idempotency-Key on exec-test)
│   ├── components/app-shell.tsx                      # Added RBAC-gated Pipelines sidebar link (nav-project-pipelines)
│   └── app/projects/[projectId]/
│       ├── page.tsx                                  # Added RBAC-gated Pipelines quick link (link-project-pipelines)
│       └── pipelines/
│           ├── page.tsx                              # Pipeline list/create/archive + Transformer Nodes list/create + Open Workbench links
│           └── [pipelineId]/transformers/[nodeId]/page.tsx # SRS Screens 16–17 Workbench: Python editor, Runtime Image/Allowlist, Contracts, Version History, AC-17 Input Version pickers, 2.5s Smart Polling, Cancel button, 2s Incremental afterOffset Log Viewer
├── e2e/tests/
│   └── phase6-transformation.spec.ts                 # Live api+worker+docker-socket-proxy+web Chromium E2E: Pipeline/Transformer -> Save v1 -> Exec Test (SUCCESS + logs) -> Save v2 sleep -> Heartbeat Cancel (CANCELLED) -> reload persistence
└── graphify-out/                                     # Updated AST knowledge graph (2,652 nodes, 9,177 edges, 112 communities)
```

---

## 2. Backend API, Sandbox Isolation & Worker Summary

### Pipeline & Transformation REST API (`modules/pipeline` — 14 Endpoints per `CONFLICT-24` Option A)

| Endpoint | Permission & Scope | Highlights |
| --- | --- | --- |
| `GET /api/v1/pipelines` | `pipeline:read` (`projectId` query) | Paginated list (`ConfigFacade` max limit) with `activeVersionNumber` and active `transformerCount`. |
| `POST /api/v1/pipelines` | `pipeline:manage` (`projectId` body) | `@Idempotent({ required: false })`; atomically creates pipeline + initial `pipeline_versions` v1 (`ACTIVE`) + `PIPELINE_CREATED` Audit. |
| `GET /api/v1/pipelines/:pipelineId` | `pipeline:read` (`pipeline`) | Pipeline metadata detail. |
| `PATCH /api/v1/pipelines/:pipelineId` | `pipeline:manage` (`pipeline`) | Updates `name`/`description`/`status` (`ACTIVE`/`ARCHIVED`); guards duplicate active code on reactivate; emits Audit. |
| `GET /api/v1/pipelines/:pipelineId/transformers` | `pipeline:read` (`pipeline`) | Lists `TRANSFORMER_NODE` records with `transformationId` and latest version summary. |
| `POST /api/v1/pipelines/:pipelineId/transformers` | `pipeline:manage` (`pipeline`) | Forward-compatible shell; enforces effective `pipeline.max_dag_nodes` (`400 DAG_NODE_LIMIT_EXCEEDED`); attaches node + `transformations` row to active pipeline version. |
| `GET /api/v1/transformers/:nodeId/versions` | `transform:read` (`transformerNode`) | Paginated (`versionNumber DESC`) with creator hydration via `IamFacade`. |
| `GET /api/v1/transformers/:nodeId/versions/:versionId` | `transform:read` (`transformerNode`) | Anti-IDOR node-ownership check; returns full `TransformationVersionDto`. |
| `POST /api/v1/transformers/:nodeId/versions` | `transform:manage` (`transformerNode`) | Enforces `runtimeImage.status === ACTIVE` & exact `dependencyManifest ⊆ allowedPackages` (`422 DISALLOWED_DEPENDENCY`), safe contract keys, same-project datasets; creates immutable version + advances `latestVersionId`. |
| `POST /api/v1/pipelines/:pipelineId/transformers/:nodeId/exec-test` | `transform:execute` (`pipeline`) | **`@Idempotent({ required: true })`** (documented intentional AC-26 hardening in `CONFLICT-24`); enforces `AC-17` explicit `inputVersions` (`PUBLISHED`/`SUPERSEDED` only, zero auto-selection); commits `QUEUED` run + idempotency + Audit before enqueuing `TRANSFORM_RUN_JOB` (`attempts: 2`). |
| `GET /api/v1/transformers/:nodeId/runs` | `transform:read` (`transformerNode`) | Paginated run history (`queuedAt DESC, id DESC`), optional `status`/`runMode` filters. |
| `GET /api/v1/runs/:runId` | `transform:read` (`transformationRun`) | Run status detail (`QUEUED`/`RUNNING`/`CANCELLING`/`SUCCESS`/`FAILED`/`TIMEOUT`/`CANCELLED`/`SYSTEM_ERROR`). |
| `GET /api/v1/runs/:runId/logs` | `transform:read` (`transformationRun`) | Incremental cursor `?afterOffset=<n>&limit=<m>` (`seq_offset > afterOffset ORDER BY seq_offset ASC`), returns `{ nextOffset, hasMore, entries }`. |
| `POST /api/v1/runs/:runId/cancel` | `transform:cancel` (`transformationRun`) | `SELECT ... FOR UPDATE`: `QUEUED -> CANCELLED`, `RUNNING -> CANCELLING`, `CANCELLING` idempotent, terminal -> `409 INVALID_STATE_TRANSITION`. |

### Two-Layer Security Isolation & Maintenance Sweeps
- **Layer 1 (Scoped User-Exec Import Guard in `runner.py`):** AST static check + isolated `user_globals['__builtins__']` custom `__import__` blocks `os`, `sys`, `subprocess`, `socket`, `http`, `urllib`, `requests`, `shutil`, `pathlib`, `ctypes`, `importlib`, `open`, `eval`, `exec`, `compile`, and dunder escapes (exit `42` -> `FAILED`), without touching global `builtins.__import__` so `pandas`/`pyarrow` internal lazy imports (`to_parquet`/`read_parquet`) remain intact.
- **Layer 2 (Hardened Docker Container via `docker-socket-proxy`):** Enforced over `node:http` (`0` CLI shell-out): `NetworkMode: 'none'`, `ReadonlyRootfs: true`, `Tmpfs /tmp` (`rw,noexec,nosuid,size=64m`), `USER 10001:10001`, `NanoCpus`, `Memory == MemorySwap`, `PidsLimit`, `CapDrop: ['ALL']`, `SecurityOpt: ['no-new-privileges:true']`, `HostConfig.Mounts` (`:ro` `/inputs`, `:rw` `/outputs`) via `toDockerBindPath` (`/run/desktop/mnt/host/<drive_lower>/...` on Windows).
- **Maintenance Sweeps (`WorkerAppModule` — 0 HTTP controllers):** `SANDBOX_REAPER_JOB` every 5 min (force-removes expired `dmgw.managed=true` containers, transitions active hung runs to `SYSTEM_ERROR`, emits `SYSTEM` Audit `SANDBOX_CONTAINER_REAPED`); `WORKER_TEMP_SWEEP_JOB` on startup & every 15 min.

---

## 3. Phase 6 Exit Criteria Verification (All Gates + Hygiene Passed — Exit Code 0)

| Gate | Command / Check | Result |
| --- | --- | --- |
| Local Infra | `docker compose -f docker-compose.dev.yml up -d` | **PASS** (all 5 containers `healthy`: `postgres`, `postgres-test`, `redis`, `minio`, `dmgw-docker-socket-proxy`) |
| Sandbox Build & Seed | `pnpm sandbox:build` & `pnpm db:seed` | **PASS** (`dmgw-py-runtime:1.0.0` built & verified; idempotent seed `runtimeImagesCount: 1`) |
| Wave 1→2 Live Probe | `http://127.0.0.1:2375` lifecycle + WSL2 bind mount probe | **PASS** (`_ping OK`, `create->start->kill->DELETE?force=true`, `uid=10001`, `/inputs:ro`, `/outputs:rw`, `--read-only`, `--network=none`, 0 lingering containers) |
| Typecheck | `pnpm typecheck` | **PASS** (5/5 workspace tasks, `strict: true`, 8.7s, exit 0) |
| Lint | `pnpm lint` | **PASS** (5/5 workspace tasks, 0 errors, 6.9s, exit 0) |
| Build | `pnpm build` | **PASS** (3/3 tasks: `@dmgw/shared`, `@dmgw/backend`, `@dmgw/web` [26 routes], 14.5s, exit 0) |
| Unit Tests | `pnpm test` | **PASS** (`@dmgw/shared`: 9/9; `@dmgw/backend`: 11/11 suites, 68/68 tests incl. `docker-sandbox.runner`, `transformation-guard.helper`, `sandbox-reaper.service`, 13.6s, exit 0) |
| Integration Tests | `pnpm test:int` | **PASS** (20/20 suites, 51/51 tests in parallel on `postgres-test` tmpfs — Phases 0–6 incl. 7/7 real-Docker `transformation-sandbox.int-spec.ts`, 79.0s, exit 0) |
| E2E Tests | `pnpm test:e2e` | **PASS** (7/7 Chromium specs: `smoke-auth` 1.0s + `phase1` 5.8s + `phase2` 8.5s + `phase3` 15.5s + `phase4` 15.2s + `phase5` 4.8s + `phase6-transformation` 14.7s, 1.4m total, exit 0) |
| Architecture & Hygiene | Diff, Strict Facade, Containers, LF, `/tmp/`, Ports | **PASS** (0 changes in `docs/baseline/`, 0 cross-module schema imports, `WorkerAppModule` 0 HTTP controllers, 0 lingering `dmgw.managed=true` containers, 0 CRLF across all modified/new files + normalized `graphify-out`, 0 hardcoded host `/tmp/`, 0 listeners on `3000`/`3001`) |

---

## 4. `graphify` Knowledge Graph Reference for Phases 7–8

The AST knowledge graph was refreshed after Phase 6 (`graphify update .`, 0 LLM tokens, date backup folders removed, LF normalized):

- **Artifact Paths:**
  - Graph JSON: `graphify-out/graph.json` (`2,652` nodes, `9,177` edges, `112` communities)
  - Report & Manifest: `graphify-out/GRAPH_REPORT.md`, `graphify-out/manifest.json`, `graphify-out/graph.html`
- **Standard Token-Saving CLI Commands (`graphify 0.9.131`):**
  - `graphify def <SymbolName>`
  - `graphify callers <Name> --depth 2` / `graphify callees <Name>` / `graphify importers <relative/file.ts>` / `graphify affected "<Node>"`
  - `graphify outline <relative/file.ts>`
  - `graphify cycles --max-length 5 --top 20`
  - `graphify query "<question>" --budget 2000 --depth 2` / `graphify explain "<Node>"`
  - `graphify update .` *(after code changes; delete any `graphify-out/<YYYY-MM-DD>/` backup dir and normalize LF in `graphify-out/*.{json,md}` on Windows).*

---

## 5. Readiness & Boundaries for Phase 7 (Pipeline DAG, Draft/Publish & Lineage)

1. **Ready Phase 6 Foundation:**
   - Curated `dmgw-py-runtime:1.0.0` image + `docker-socket-proxy` + hardened `DockerSandboxRunner` (`SandboxRunnerPort`) + `PipelineWorkerService` + `SandboxReaperService` + `WorkerTempSweeperService` are live and tested.
   - `pipelines`, `pipeline_versions` (v1 `ACTIVE`), `pipeline_nodes`, `transformations`, `transformation_versions`, `transformation_runs`, and `transformation_run_logs` are wired end-to-end with `ResourceScopeRegistry` (`pipeline`, `transformerNode`, `transformationRun`) and symmetric `forwardRef` DI.
   - `runner.py` already outputs `/outputs/<name>.parquet` + `/outputs/_result_meta.json`, ready for Phase 7 `EXEC_TEST` Redis preview caching (`GET /runs/:runId/test-result`) and `EXECUTE` multi-output staging (`transformation_drafts`, `transformation_draft_inputs`, `transformation_draft_outputs`, `executions`, `execution_inputs`, `execution_outputs`).
2. **Deferred Scope Kept Clean:** Full DAG graph editor (`PUT /pipelines/:id/graph`, `PATCH /layout`, `/versions/restore`), `EXEC_TEST` Redis preview, `EXECUTE` Draft/Review/Publish/Reject + Freshness `OUTDATED` propagation from Transformation, Lazy Lineage Viewer (`GET /lineage/*`), and Phase 8 Export (`deliveries`/`delivery_artifacts`) + 90-day Retention Cron remain untouched.
3. **Windows 8 GB RAM Operating Rule:** Continue capping concurrent Swarm workers to 2 per wave, killing completed workers between waves before `pnpm build`/`test:int`/`test:e2e`, and setting `ProjectConfig` overrides (`sandbox.max_vcpu = 0.5`, `sandbox.max_memory_gb = 0.5`) in Sandbox tests.
