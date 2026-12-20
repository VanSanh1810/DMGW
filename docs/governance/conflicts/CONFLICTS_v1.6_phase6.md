# Baseline Conflicts & Protected Core Amendments — v1.6 (Phase 6)

- **Version:** `v1.6`
- **Phase / Scope:** Phase 6 — Transformation Foundation (`docker-socket-proxy`, `runtime/python-sandbox`, `core/infrastructure/sandbox`, `pipeline` Transformation/Runs/Logs/Cancel, `transform-exec` & `maintenance` Worker, `@dmgw/shared`, Screens 16–17 Workbench UI)
- **Status:** APPROVED (2026-12-20)
- **Created Date:** 2026-12-20
- **Approved By:** Human (Option A across `CONFLICT-24`..`27` with mandatory technical constraints + `INFO-22`..`25` approved)

---

## Phase 6 Graphify & Baseline Audit Summary

Audited Phase 6 SSOT sections (`SRS §3.2, §10.1–10.4, §14.2, §15 Screens 16–17, AC-16/17/23/24/26, §17.1`; `HLD §2.3, §4.1–4.3, §6.1–6.3, HLD-3A/3B/3C, HLD-5A/5B/5C`; `Database Design §3.4 Cluster 4, DB-1G, DB-4C, DB-4D`; `DMGW_PostgreSQL_Schema_v1.0_Final.sql` lines 180–194 & 599–745; `State Machines §4.1 SM-3A`; `API Spec §3.5, API-4B`) and inspected the codebase via `graphify` (`cycles`, `importers`, `outline`, `def`):

- **`PipelineModule` Current State (`graphify outline` / `importers`):**
  - `PipelineModule` currently exports only `PipelineFacade` (`countByProject`, `findDirectDownstreamOutputVersionIds`, `getExecutionProvenanceById`) with 0 controllers and 0 services.
  - Imported by `AppModule`, `WorkspaceModule`, and `VersioningModule` (`PipelineFacade` also injected in `ChangeManagementWorkerService` and `WorkerAppModule`).
  - **Circular DI Risk Identified Early via `graphify importers`:** Wiring `PipelineModule` to import `WorkspaceModule`, `VersioningModule`, `DatasetModule`, `ConfigModule`, `IamModule`, `AuditModule` will form a 2-hop cycle with `WorkspaceModule` and `VersioningModule`. Therefore `WorkspaceModule`/`WorkspaceService`, `VersioningModule`/`VersioningService`, and `PipelineModule` MUST use `forwardRef(...)` symmetrically.
- **Host Environment Verified (Windows Native + Docker Desktop WSL2):**
  - Docker Engine `29.10.2`, `OSType=linux`, `OperatingSystem=Docker Desktop`, kernel `6.18.58.1-microsoft-standard-WSL2`.
  - Direct bind-mount probe verified `/run/desktop/mnt/host/<drive_lower>/...` resolves Windows host directories directly inside the Linux Docker daemon behind `/var/run/docker.sock`.
- **`runtime_images` Seed Gap Found:**
  - `apps/backend/src/core/infrastructure/database/seed.ts` seeds 52 permissions, 6 roles, 16 `system_configs`, and the bootstrap System Admin, but does not yet seed a default curated `runtime_images` record matching the Phase 6 Sandbox image.

---

## Conflicts & Decisions Requiring Human Approval

### CONFLICT-24: Phase 6 vs Phase 7 Boundary — Mandatory DB FKs (`pipelines` / `pipeline_nodes`) & Phase 6 Run Trigger Contract
- **Status:** APPROVED (2026-12-20)
- **Affected Scope:** `packages/shared`, `apps/backend/src/modules/pipeline`, `apps/backend/src/worker`, `apps/web`
- **Baseline References:**
  - `docs/baseline/DMGW_PostgreSQL_Schema_v1.0_Final.sql` lines 599–735 (`pipelines`, `pipeline_versions`, `pipeline_nodes`, `transformations`, `transformation_versions`, `transformation_runs`)
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.5 (lines 157–178)
  - `docs/baseline/DMGW_State_Machines_v1.0_Final.md` §4.1 (`SM-3A`)
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §10.4, §17.1 (Phase 6 vs Phase 7 split)
- **Description:**
  1. **Mandatory FK Chain in Frozen DDL:** `transformations.transformer_node_id` is `NOT NULL UNIQUE REFERENCES pipeline_nodes(id)`, and `transformation_runs.pipeline_version_id` (`NOT NULL REFERENCES pipeline_versions(id)`) + `transformer_node_id` (`NOT NULL REFERENCES pipeline_nodes(id)`) cannot be NULL. However, API Spec §3.5 has no standalone `POST /pipelines/:pipelineId/transformers` endpoint because full DAG editing (`PUT /pipelines/:pipelineId/graph`) belongs to Phase 7.
  2. **Phase 6 Run Trigger vs Phase 7 Draft/Preview:** `transformation_runs.run_mode` CHECK allows only `'EXEC_TEST'` or `'EXECUTE'`. Full `EXECUTE` creates `transformation_drafts` (Phase 7) and full `EXEC_TEST` includes Redis preview `/runs/:runId/test-result` (Phase 7). In addition, API Spec §3.5 marks `Idempotency-Key` as `—` on `exec-test` and `Bắt buộc` on `execute`, whereas Phase 6 requires verifying `Idempotency-Key` enforcement on the Phase 6 run trigger endpoint.
- **Proposed Options:**
  - **Option A (Recommended — Clean Forward-Compatible Phase 6 Shell):**
    1. Implement the 4 canonical Pipeline metadata endpoints from API Spec §3.5: `GET /api/v1/pipelines`, `POST /api/v1/pipelines` (atomically creates initial `pipeline_versions` v1 `ACTIVE` + sets `pipelines.active_version_id`), `GET /api/v1/pipelines/:pipelineId`, `PATCH /api/v1/pipelines/:pipelineId`.
    2. Add 2 minimal, forward-compatible Transformer Node endpoints for Phase 6 (reused seamlessly by Phase 7's `PUT /graph`):
       - `GET /api/v1/pipelines/:pipelineId/transformers` (`pipeline:read`, scope `pipeline`): lists `TRANSFORMER_NODE` records with `transformationId` and `latestVersion`.
       - `POST /api/v1/pipelines/:pipelineId/transformers` (`pipeline:manage`, scope `pipeline`): creates a `pipeline_nodes` row (`nodeType = 'TRANSFORMER_NODE'`, `datasetId = NULL`), 1-1 `transformations` row, and attaches it to the pipeline's `ACTIVE` `pipeline_version_nodes` (no DAG edges or Save-to-Version yet).
    3. Implement the canonical Transformation Version & Async Run endpoints from API Spec §3.5:
       - `GET /api/v1/transformers/:nodeId/versions` (`transform:read`), `GET /api/v1/transformers/:nodeId/versions/:versionId` (`transform:read`), `POST /api/v1/transformers/:nodeId/versions` (`transform:manage`).
       - `POST /api/v1/pipelines/:pipelineId/transformers/:nodeId/exec-test` (`transform:execute`, `202 Accepted`, `runMode = 'EXEC_TEST'`, **with `@Idempotent({ required: true })`** to enforce AC-26 and prevent duplicate container spawns on double-submit). Requires explicit `inputVersions: Record<string, BigIntId>` matching `inputContract` (validated via `VersioningFacade`, `status IN ('PUBLISHED', 'SUPERSEDED')`, same `projectId`, never auto-selecting latest per `AC-17`), optional `transformationVersionId?` (defaults to `latestVersionId`), and optional `parameters?`.
       - `GET /api/v1/transformers/:nodeId/runs` (`transform:read`), `GET /api/v1/runs/:runId` (`transform:read`), `GET /api/v1/runs/:runId/logs` (`transform:read`, `?afterOffset=0&limit=100`), `POST /api/v1/runs/:runId/cancel` (`transform:cancel`).
    4. Worker executes the real Python Sandbox container for `EXEC_TEST`, verifies all declared `outputContract` Parquet files were generated & readable, streams incremental logs into `transformation_run_logs`, and cleans up container + job dir in `finally` — **without** creating `transformation_drafts`, `executions`, `dataset_versions`, or Redis `/test-result` preview (all deferred cleanly to Phase 7 alongside `PUT /graph`, `PATCH /layout`, `/versions/restore`, `/execute`, `/draft/*`, `/executions/*`, and `/lineage/*`).
- **Approved Decision:** **Option A (Approved 2026-12-20).** Implement the 4 canonical Pipeline endpoints, 2 forward-compatible Transformer Node endpoints, and Transformation Version / `exec-test` (`@Idempotent({ required: true })`, explicitly documented as an intentional deviation from API Spec §3.5 to prevent duplicate container spawns) / `runs` / `logs` / `cancel`. Enforce `pipeline.max_nodes` via `ConfigFacade` and emit `AuditEvent` for create/update/run/cancel operations.

---

### CONFLICT-25: `transformation_runs.status` Canonical Enum (`SUCCESS`), JSONB Contracts (`dependencyManifest` / `inputContract` / `outputContract`), Import Guard Policy & Default `runtime_images` Seed
- **Status:** APPROVED (2026-12-20)
- **Affected Scope:** `packages/shared`, `runtime/python-sandbox/runner.py`, `apps/backend/src/modules/pipeline`, `apps/backend/src/core/infrastructure/database/seed.ts`
- **Baseline References:**
  - `docs/baseline/DMGW_PostgreSQL_Schema_v1.0_Final.sql` lines 180–194, 658–674, 714
  - `docs/baseline/DMGW_State_Machines_v1.0_Final.md` §4.1
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §10.1–10.2, §10.4
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.5 (line 169)
  - `packages/shared/src/enums.ts` line 292 (`TransformationRunStatus.SUCCESS`)
- **Description:**
  1. **Status Value:** Frozen PostgreSQL `CHECK`, State Machines §4.1, SRS §10.4, and `@dmgw/shared` all define the terminal success value as **`SUCCESS`** (not `SUCCEEDED`).
  2. **Unspecified JSONB Shapes:** Baseline documents define `dependency_manifest`, `input_contract`, and `output_contract` as `JSONB NOT NULL` and specify named mappings (`def transform(inputs, context): return {"output_name": df}`), without pinning exact JSON property schemas.
  3. **Import Guard Timing & Safe Stdlib:** API Spec §3.5 enforces `runtimeImage.status === 'ACTIVE'` and `dependencyManifest ⊆ runtimeImage.allowedPackages` (`422 DISALLOWED_DEPENDENCY`) when creating a `transformation_version`, while the Python Import Guard runs inside `runner.py` in the container. To allow realistic transforms and timeout/cancel testing (`time.sleep`), the safe stdlib allowlist must be explicitly defined vs forbidden OS/network/process modules.
  4. **Default Curated Runtime Image Seed:** `seed.ts` currently seeds 0 rows into `runtime_images`, leaving dev/E2E workspaces without an active runtime image unless manually created.
- **Proposed Options:**
  - **Option A (Recommended):**
    1. Keep canonical **`TransformationRunStatus.SUCCESS = 'SUCCESS'`** everywhere (DB, API, Worker, FE).
    2. Standardize canonical JSONB contracts in `@dmgw/shared`:
       - `dependencyManifest: Record<string, string>` — every `(pkg, version)` entry MUST exist with exact version match in `runtimeImage.allowedPackages` (else `422 DISALLOWED_DEPENDENCY`).
       - `inputContract: Record<string, { datasetId: BigIntId; description?: string }>` — non-empty (`>= 1` entry), keys match `^[a-zA-Z_][a-zA-Z0-9_]*$` (prevents path traversal), every `datasetId` verified in the same `projectId` via `DatasetFacade`.
       - `outputContract: Record<string, { targetDatasetId: BigIntId; expectedSchemaVersionId?: BigIntId | null; description?: string }>` — non-empty (`>= 1` entry), keys match `^[a-zA-Z_][a-zA-Z0-9_]*$`, every `targetDatasetId` verified in the same `projectId` via `DatasetFacade`.
       - `context` passed to `transform(inputs, context)`: `{ run_id, run_mode, transformation_version_id, parameters }` (zero credentials or host paths).
       - Newly created `transformation_versions` remain immutable (`status = 'ACTIVE'`); `transformations.latest_version_id` advances to the newest version without mutating historical versions.
    3. **Two-Layer Hybrid Allowlist (`HLD-3C`):**
       - API `POST /transformers/:nodeId/versions` enforces `runtimeImage.status === 'ACTIVE'`, `dependencyManifest ⊆ runtimeImage.allowedPackages` (`422 DISALLOWED_DEPENDENCY`), and non-empty valid contract keys/datasets.
       - Container `runner.py` enforces **AST Guard + Restricted Builtins + Runtime `__import__` & `sys.meta_path` Guard**: allows `dependencyManifest` packages (+ engine core `pandas`/`numpy`/`pyarrow` only if declared in `dependencyManifest`, while runner itself pre-loads `pandas`/`pyarrow` for Parquet I/O) plus safe pure stdlib (`math`, `cmath`, `decimal`, `fractions`, `statistics`, `datetime`, `time`, `calendar`, `json`, `re`, `string`, `collections`, `itertools`, `functools`, `operator`, `typing`, `dataclasses`, `enum`, `copy`, `uuid`, `hashlib`, `hmac`, `base64`, `bisect`, `heapq`, `random`, `textwrap`, `unicodedata`, `numbers`, `abc`, `warnings`, `pprint`); **strictly blocks** `os`, `sys`, `subprocess`, `socket`, `http`, `urllib`, `requests`, `shutil`, `pathlib`, `ctypes`, `importlib`, `builtins`, `io`, `tempfile`, `glob`, `signal`, `multiprocessing`, `threading`, `concurrent`, `asyncio`, `ssl`, `pty`, `pickle`, `inspect`, `eval`, `exec`, `compile`, `open`, `__import__`, and dangerous dunder attribute traversal (exit code `42` -> run `FAILED`; Output Contract mismatch exit code `43` -> run `FAILED`).
    4. Idempotently seed 1 default curated image in `seed.ts` (`imageTag = env.SANDBOX_DEFAULT_IMAGE_TAG` default `'dmgw-py-runtime:1.0.0'`, `pythonVersion = '3.12'`, `allowedPackages = { pandas: '2.2.3', pyarrow: '18.1.0', numpy: '2.1.3' }`, `status = 'ACTIVE'`, `isDefault = true`, using `onConflictDoNothing` so admin edits are preserved).
  - **Option B:** Block disallowed Python `import` statements already at `POST /transformers/:nodeId/versions` via regex in Node.js (rejected because it cannot accurately parse Python AST and would prevent end-to-end testing of the container Import Guard against real runs).
- **Approved Decision:** **Option A (Approved 2026-12-20)** with 2 mandatory constraints: (1) In `runner.py`, scope AST check + restricted `__builtins__` (custom `__import__`) strictly to the user `exec()` namespace so internal lazy imports of `pandas`/`pyarrow`/`numpy` (e.g. `to_parquet`) remain intact; (2) Integration tests must independently prove both layers: (a) user script importing `os`/`socket`/`subprocess`/`requests` fails at Import Guard (exit `42`), and (b) real Docker isolation fails writes to `/inputs` (`:ro`) and rootfs (`--read-only`) via `df.to_parquet(...)` AND proves `--network=none` blocks real networking at the container namespace level via `DockerSandboxRunner`.

---

### CONFLICT-26: Windows Native Worker <-> Docker Desktop (`docker-socket-proxy`) Bind Mount Path Architecture
- **Status:** APPROVED (2026-12-20)
- **Affected Scope:** `apps/backend/src/core/config/env.ts`, `apps/backend/src/core/infrastructure/sandbox/`, `runtime/python-sandbox/Dockerfile`
- **Baseline References:**
  - `docs/baseline/DMGW High-Level Architecture Design (HLD) v1.0.md` §4.1–4.2 (`HLD-3A`, `HLD-3B`)
  - `docs/governance/ARCHITECTURE_RULES.md` §3 (Windows Native Compatibility — no hardcoded `/tmp/` on host)
- **Description:**
  The NestJS Worker runs natively on Windows (`process.platform === 'win32'`), whereas `docker-socket-proxy` forwards HTTP API requests directly to the Linux Docker daemon inside Docker Desktop's WSL2 VM. Passing raw Windows `C:\...` strings in `HostConfig.Binds` over the raw Linux Docker Engine HTTP API risks colon-delimiter parsing failures and mismatches the WSL2 filesystem mount namespace.
- **Proposed Options:**
  - **Option A (Recommended — Verified on Host Docker Desktop WSL2):**
    1. Worker creates per-job isolated directories at `path.join(workRoot, safeJobId, 'inputs')` and `path.join(workRoot, safeJobId, 'outputs')`, where `workRoot = env.SANDBOX_WORK_DIR || path.join(os.tmpdir(), 'dmgw-sandbox')` (zero hardcoded `/tmp/` on host).
    2. Use Docker Engine HTTP API **`HostConfig.Mounts`** (`[{ Type: 'bind', Source: hostInputsDockerPath, Target: '/inputs', ReadOnly: true }, { Type: 'bind', Source: hostOutputsDockerPath, Target: '/outputs', ReadOnly: false }]`) instead of colon-delimited `Binds` strings.
    3. Provide pure helper `toDockerBindPath(hostPath, platform, prefix)` (unit-tested): on `win32`, translates `<Drive>:\foo\bar` -> `<prefix>/<drive_lower>/foo/bar` with default `SANDBOX_DOCKER_MOUNT_PREFIX=/run/desktop/mnt/host` (verified live on this machine's Docker Desktop WSL2); on Linux/macOS (`prefix === ''`), passes POSIX path unchanged.
    4. Container runs as non-root `USER 10001:10001` (`dmgw`) with `ReadonlyRootfs: true` and small `Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=64m' }` (for PyArrow/Python scratch space without writing to rootfs); on non-win32 hosts Worker ensures `outputs` dir mode `0o777` so UID `10001` can always write `/outputs`.
  - **Option B:** Use Docker named volumes + tar archive upload (`PUT /containers/:id/archive`) instead of bind mounts (deviates from `HLD-3B` bind-mount design and adds unnecessary memory/tar overhead on large Parquet files).
- **Approved Decision:** **Option A (Approved 2026-12-20).** Use `HostConfig.Mounts` + `toDockerBindPath` (`/run/desktop/mnt/host/<drive_lower>/...` on `win32`) + non-root `USER 10001:10001` + `ReadonlyRootfs: true` + `Tmpfs` 64m for `/tmp`.

---

### CONFLICT-27: `docker-socket-proxy` Security Surface, API `/health` Isolation & Additive `SandboxRunnerPort` Contract
- **Status:** APPROVED (2026-12-20)
- **Affected Scope:** `docker-compose.dev.yml`, `apps/backend/src/core/infrastructure/sandbox/sandbox-runner.port.ts`, `apps/backend/src/core/health/health.controller.ts`
- **Baseline References:**
  - `docs/baseline/DMGW High-Level Architecture Design (HLD) v1.0.md` §2.3 (`HLD-2C`), §4.1 (`HLD-3A`), §6.1–6.3 (`HLD-5B`, `HLD-5C`)
  - `docs/governance/ARCHITECTURE_RULES.md` §2 (Protected Core Files)
- **Description:**
  1. `docker-socket-proxy` must expose only the minimum Docker Engine API surface needed by the Worker and must never expose an unauthenticated Docker socket to the LAN.
  2. Existing Phase 0 `SandboxRunnerPort` only defines `execute()` and `killContainer()`, which lacks log streaming callback, container-created callback (`container_id`), cancel heartbeat predicate, `removeContainer()`, `listManagedContainers()` (needed by the 5-minute Sandbox Reaper), and `startedContainer` flag (needed by `HLD-5C` to auto-retry `SYSTEM_ERROR` only when it occurred *before* user code started).
  3. Under `HLD-2C`, the API Process does not talk to Docker Socket Proxy — only the Worker Process does.
- **Proposed Options:**
  - **Option A (Recommended):**
    1. Add `docker-socket-proxy` (`tecnativa/docker-socket-proxy:latest`, container `dmgw-docker-socket-proxy`) to `docker-compose.dev.yml` bound strictly to **`127.0.0.1:${DOCKER_PROXY_PORT:-2375}:2375`**, mounting `/var/run/docker.sock:/var/run/docker.sock:ro`, with **minimum permissions only**: `CONTAINERS=1`, `IMAGES=1`, `POST=1`, `PING=1`, and all privileged/unused surfaces explicitly `0` (`AUTH`, `BUILD`, `COMMIT`, `CONFIGS`, `DISTRIBUTION`, `EVENTS`, `EXEC`, `GRPC`, `INFO`, `NETWORKS`, `NODES`, `PLUGINS`, `SECRETS`, `SERVICES`, `SESSION`, `SWARM`, `SYSTEM`, `TASKS`, `VOLUMES`), plus healthcheck `wget -q --spider http://127.0.0.1:2375/_ping || exit 1`.
    2. Keep `GET /api/v1/health` (API Process) unchanged (`postgres`, `redis`, `minio`, `duckdb`) per `HLD-2C` isolation; Worker verifies proxy connectivity via `SandboxRunnerPort.ping()`.
    3. Extend `SandboxRunnerPort` additively (100% backward-compatible with Phase 0 symbol & types): add optional request fields (`pidsLimit`, `expiresAt`, `cancelPollIntervalMs`, `onContainerCreated`, `onLogChunk`, `shouldCancel`), result fields (`startedContainer`, `systemError`), and port methods (`removeContainer`, `listManagedContainers`, `inspectContainer`, `ping`), implemented by `DockerSandboxRunner` using Node 22 native HTTP (`node:http`) with Docker 8-byte multiplexed log stream demuxing (`STDOUT`/`STDERR`) — zero external Docker CLI shell-out!
  - **Option B:** Shell out to `docker` CLI from Worker (violates `HLD-3A` Docker Socket Proxy architecture and introduces shell/escaping fragility on Windows).
- **Approved Decision:** **Option A (Approved 2026-12-20).** Bind `docker-socket-proxy` strictly to `127.0.0.1:2375` with minimal permissions, keep API `/api/v1/health` isolated (`HLD-2C`), and implement `DockerSandboxRunner` via `node:http` (0 CLI shell-out) with 8-byte log stream demuxing and `startedContainer` flag per `HLD-5C`.

---

## Protected Core File Amendments (APPROVED — 2026-12-20)

### INFO-22: Infrastructure & Env Config Additions
- `docker-compose.dev.yml`: add `docker-socket-proxy` service per `CONFLICT-27` Option A.
- `.env.example`, `apps/backend/.env.example`, `apps/backend/src/core/config/env.ts`: add optional-with-default vars (`DOCKER_PROXY_URL=http://127.0.0.1:2375`, `DOCKER_PROXY_PORT=2375`, `SANDBOX_WORK_DIR` [empty -> `os.tmpdir()/dmgw-sandbox`], `SANDBOX_DOCKER_MOUNT_PREFIX` [empty -> `/run/desktop/mnt/host` on `win32`, `''` on POSIX], `SANDBOX_DEFAULT_IMAGE_TAG=dmgw-py-runtime:1.0.0`, `SANDBOX_PIDS_LIMIT=128`).
- Root `package.json` & `scripts/dev.mjs`: add cross-platform `pnpm sandbox:build` (`node scripts/sandbox-build.mjs`) and include `dmgw-docker-socket-proxy` in `REQUIRED_CONTAINERS` in `scripts/dev.mjs`.

### INFO-23: Sandbox Infrastructure Implementation & Default Runtime Image Seed
- `apps/backend/src/core/infrastructure/sandbox/`: additive extension of `sandbox-runner.port.ts` + new `sandbox-path.helper.ts`, `docker-sandbox.runner.ts`, `sandbox.module.ts`, `docker-sandbox.runner.spec.ts`.
- `apps/backend/src/core/infrastructure/database/seed.ts`: idempotent seed of 1 default `runtime_images` row (`dmgw-py-runtime:1.0.0`, `onConflictDoNothing`).

### INFO-24: Security Scope Union & Controller-Free Worker Wiring
- `apps/backend/src/core/security/security.decorators.ts`: additive 2-line union extension (`'transformerNode' | 'transformationRun'`) in `ResourceScopeType`.
- `apps/backend/src/worker.module.ts` & `apps/backend/src/worker/worker.processors.ts`: register `SandboxModule`, `PipelineWorkerService`, `SandboxReaperService`, `WorkerTempSweeperService` (0 HTTP controllers — strict `HLD-2C`); wire `TransformExecProcessor` (`TRANSFORM_RUN_JOB`, `concurrency: 2`) and `MaintenanceProcessor` (`SANDBOX_REAPER_JOB` every 5 min, `WORKER_TEMP_SWEEP_JOB` on startup & every 15 min).

### INFO-25: Additive Shared Contracts & Circular DI Prevention (`graphify`-Verified)
- `packages/shared/src/contracts.ts` & `contracts.spec.ts`: additive job constants (`TRANSFORM_RUN_JOB`, `SANDBOX_REAPER_JOB`, `WORKER_TEMP_SWEEP_JOB`) and Phase 6 Pipeline/Transformation/Run/Log DTOs; zero breaking changes to Phase 0–5 exports.
- `apps/backend/src/modules/workspace/{workspace.module,services/workspace.service}.ts` & `apps/backend/src/modules/versioning/{versioning.module,services/versioning.service}.ts`: wrap `PipelineModule`/`PipelineFacade` references in `forwardRef(...)` to eliminate NestJS circular DI when `PipelineModule` imports `WorkspaceModule` & `VersioningModule`.
