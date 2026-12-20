# Phase 2 Handoff Report — Data Intake Ready for Phase 3 Swarm

- **Project:** Data Migration & Governance Workspace (DMGW)
- **Date:** 2026-12-20
- **Status:** **READY FOR PHASE 3 (Reconciliation Swarm)**
- **Swarm Execution Model:** Orchestrator + 6 Specialized Sub-agents (`p2-shared-core`, `p2-be-api`, `p2-fe-intake`, `p2-be-worker`, `p2-test-be`, `p2-test-e2e`) running `gemini-4-hydrogen-medium` with skill `ponytail` across 5 collision-free waves.
- **Approved Governance Decisions:** `docs/governance/conflicts/CONFLICTS_v1.2_phase2.md` (`CONFLICT-08`..`11` Option A + `INFO-08`..`11`, indexed in `docs/governance/CONFLICTS.md`).

---

## 1. Phase 2 Deliverables Tree (Added & Updated Files)

```text
DMGW/
├── docs/governance/
│   ├── CONFLICTS.md                                  # Updated index & Phase 2 v1.2 summary
│   ├── PHASE_2_HANDOFF.md                            # This handoff report
│   └── conflicts/
│       └── CONFLICTS_v1.2_phase2.md                  # Approved Phase 2 conflicts (Option A)
├── packages/shared/src/
│   ├── contracts.ts                                  # Additive: INTAKE_PROCESS_BATCH_JOB & Phase 2 Intake DTOs
│   └── contracts.spec.ts                             # Unit test for Phase 2 Intake constants & enums (5/5 passing)
├── apps/backend/
│   ├── package.json                                  # Added exceljs@4.4.0, multer@2.5.0, @types/multer@2.3.0
│   ├── src/
│   │   ├── worker.module.ts                          # Controller-free Facades + IntakeWorkerService (HLD-2C)
│   │   ├── worker/worker.processors.ts               # DataHeavyProcessor wired to IntakeWorkerService (backoff 5s -> 15s)
│   │   ├── core/
│   │   │   ├── security/security.decorators.ts       # Approved INFO-08: added 'dataBatch' to ResourceScopeType
│   │   │   └── infrastructure/s3/s3.module.ts        # Approved INFO-09: disk-streaming uploadFileFromPath & downloadToFile
│   │   └── modules/
│   │       ├── dataset/facades/dataset.facade.ts     # Additive: getDatasetByCodeInProject (for REFERENCE rules)
│   │       ├── versioning/facades/versioning.facade.ts # Additive: getPublishedVersionForDataset (for REFERENCE rules)
│   │       └── intake/                               # COMPLETE (5 endpoints + IntakeFacade + data-heavy Worker)
│   │           ├── intake.module.ts                  # Registers 'dataBatch' in ResourceScopeRegistry
│   │           ├── dto/intake.dto.ts                 # Zod schemas (SourceScopeDto, upload body, list query)
│   │           ├── facades/intake.facade.ts          # Exported Phase 3–4 facade (resolveProjectIdForBatch, getBatchRawById, getBatchDtoById, getProfileByBatchId, getLatestValidationRunForBatch)
│   │           ├── controllers/intake.controller.ts  # 5 REST endpoints (multipart disk-streaming + StreamableFile error report)
│   │           └── services/
│   │               ├── intake.service.ts             # Format/size/config checks, SHA-256 Idempotency, S3 upload, post-commit BullMQ enqueue, Audit
│   │               ├── intake-file-parser.ts         # Offline CSV & XLSX (exceljs -> CSV -> DuckDB raw_batch) + CorruptFileError
│   │               ├── intake-file-parser.spec.ts    # Parser unit tests (CSV/BOM/CRLF/XLSX/corrupt)
│   │               ├── intake-validator.ts           # DuckDB profiling, 5 structural checks, all 9 rule types (incl. real REFERENCE ANTI JOIN), UTF-8 BOM CSV error report
│   │               ├── intake-validator.spec.ts      # Validator unit tests
│   │               └── intake-worker.service.ts      # SM-1A/SM-1B lifecycle, UnrecoverableError, retry policy, SYSTEM Audit, finally cleanup
│   └── test/integration/
│       ├── intake-pipeline.int-spec.ts               # Valid CSV/XLSX, warning-only VALID, corrupt FAILED, SM-1A no auto-reconcile, jobDir cleanup, WorkerAppModule compile
│       ├── intake-validation-rules.int-spec.ts       # Structural + all rule groups + real REFERENCE on MinIO Parquet & empty target + CSV Error Report download
│       └── intake-api-rbac-idempotency.int-spec.ts   # Size/format/schema/sourceScope guards, SHA-256 Idempotency replay/mismatch, 4 Project roles + cross-project Anti-IDOR
├── apps/web/src/
│   ├── lib/intake-api.ts                             # Multipart upload (Idempotency-Key + silentRefresh), list/get/profiling, authenticated CSV download
│   └── app/projects/[projectId]/datasets/[datasetId]/
│       ├── page.tsx                                  # Added link to Data Intake / Imports
│       └── imports/
│           ├── page.tsx                              # SRS Screen 8: Upload form + SourceScope builder + Smart Polling (2.5s) batch table + Error Report download
│           └── [batchId]/page.tsx                    # SRS Screen 9: Batch Profiling (totalRecords, duplicateBkCount, columnStats) & Validation Result (ERROR/WARNING)
└── e2e/
    ├── fixtures/worker.fixture.ts                    # Spawns live dist/main.worker.js + verifies Redis dmgw:worker:health + clean afterAll shutdown
    └── tests/phase2-intake.spec.ts                   # Live api+worker+web Chromium E2E: valid CSV -> Smart Polling VALID -> Screen 9 -> invalid CSV -> INVALID -> CSV Error Report download
```

---

## 2. Backend API & Worker Surface Delivered

### REST API (`modules/intake` — 5 Endpoints per API Spec §3.4)

| Method & Path | Permission | Scope Resolver | Idemp. | HTTP | Notes |
| --- | --- | --- | --- | --- | --- |
| `POST /api/v1/datasets/:datasetId/imports` | `intake:upload` | `dataset` | **Required** | `202` | Disk-streaming multipart (`os.tmpdir()/dmgw-uploads`), `.xlsx`/`.csv`, effective `ConfigFacade` size limits, `CONFLICT-09` `sourceScope` checks, streaming SHA-256 `IdempotencyService`, MinIO upload, atomic DB + Audit `BATCH_UPLOADED`, post-commit BullMQ `data-heavy` enqueue. |
| `GET /api/v1/datasets/:datasetId/imports` | `intake:read` | `dataset` | — | `200` | Paginated (`?page`, `?limit`, `?status`, `?importMode`) with latest `ValidationRunDto` & `dataSourceName`. |
| `GET /api/v1/imports/:batchId` | `intake:read` | `dataBatch` | — | `200` | Full `DataBatchDto` with `latestValidationRun` & `profile`. |
| `GET /api/v1/imports/:batchId/profiling` | `intake:read` | `dataBatch` | — | `200` | Returns `{ data: DataBatchProfileDto | null }` (`null` while profiling in progress per `CONFLICT-08`). |
| `GET /api/v1/imports/:batchId/error-report` | `intake:read` | `dataBatch` | — | `200` | Streams UTF-8 BOM CSV directly from MinIO via `StreamableFile` (`API-1D`, zero internal S3 URL exposure). |

### Worker Pipeline (`data-heavy` — `SM-1A` & `SM-1B`)
- **Offline File Ingestion (`CONFLICT-11`):** Pure-JS `exceljs@4.4.0` converts `.xlsx` first worksheet to normalized CSV inside `path.join(os.tmpdir(), 'dmgw-jobs', jobId)`, feeding the same offline DuckDB Ephemeral `read_csv` loader as `.csv`.
- **Profiling & 9 Validation Rules:** Computes `totalRecords`, `duplicateBkCount`, and `columnStats`; enforces 5 structural checks (`required`, `nullable`, `dataType`, `BUSINESS_KEY`, `dataset.max_records`) plus all 9 `ValidationRuleType` rules (`REQUIRED`, `DATA_TYPE`, `UNIQUE`, `ENUM`, `REFERENCE` via real DuckDB `ANTI JOIN` on target `PUBLISHED` Parquet, `DATE_FORMAT`, `NUMERIC_RANGE`, `STRING_LENGTH`, `BUSINESS_KEY`) separating `ERROR` (blocking) vs `WARNING` (non-blocking).
- **Retry & Cleanup Policy (`HLD-5C`):** `INVALID` and `CorruptFileError` throw `UnrecoverableError` (0 retries); transient infra errors retry up to 2 times (`5s -> 15s` backoff) before terminal `FAILED` (`SM-1B`); `DuckDbEphemeralFactory` guarantees DuckDB close + `jobDir` removal in `finally`.

---

## 3. Phase 2 Exit Criteria Verification (All 6 Gates Passed — Exit Code 0)

| Gate | Command / Check | Result |
| --- | --- | --- |
| Local Infra | `docker compose -f docker-compose.dev.yml ps` | **PASS** (`postgres`, `postgres-test`, `redis`, `minio` all `healthy`) |
| Typecheck | `pnpm typecheck` | **PASS** (5/5 workspace tasks, `strict: true`, exit 0) |
| Lint | `pnpm lint` | **PASS** (5/5 workspace tasks, 0 errors, exit 0) |
| Build | `pnpm build` | **PASS** (3/3 tasks: `@dmgw/shared`, `@dmgw/backend`, `@dmgw/web`, exit 0) |
| Unit Tests | `pnpm test` | **PASS** (`@dmgw/shared`: 5/5; `@dmgw/backend`: 18/18 across 5 suites; exit 0) |
| Integration Tests | `pnpm test:int` | **PASS** (13/13 suites, 20/20 tests on `postgres-test` tmpfs — Phase 0 + 1 + 2, exit 0) |
| E2E Tests | `pnpm test:e2e` | **PASS** (3/3 Chromium specs: `smoke-auth.spec.ts` 0.9s + `phase1-foundation.spec.ts` 4.1s + `phase2-intake.spec.ts` 8.0s with live `worker`, exit 0) |
| Architecture & Hygiene | Diff, Strict Facade, LF, `/tmp/`, Processes | **PASS** (0 changes in `docs/baseline/`, 0 cross-module schema imports in `intake`/`worker`, `WorkerAppModule` 0 HTTP controllers, 0 CRLF across 30 Phase 2 files, 0 hardcoded `/tmp/`, ports `3000`/`3001` & worker processes clean) |

---

## 4. Boundaries & Readiness for Phase 3 (Reconciliation Swarm)

1. **`IntakeFacade` Ready for Phase 3 (`reconciliation`):** Exports `getBatchRawById` (including `rawFileS3Key`, `schemaVersionId`, `importMode`, `sourceScope`, `status`), `getBatchDtoById`, `getProfileByBatchId`, `getLatestValidationRunForBatch`, and `resolveProjectIdForBatch` — all accepting `tx?: TransactionContext`.
2. **`SM-1A` Boundary Preserved:** `VALID` batches strictly stop after validation with zero automatic reconciliation trigger; Phase 3 will expose `POST /api/v1/imports/:batchId/reconciliations` using `IntakeFacade` + `DatasetFacade` + `VersioningFacade` + `intake-file-parser.ts` (for loading raw CSV/XLSX into DuckDB Ephemeral).
3. **`worker.fixture.ts` Reusable for Phase 3–8 E2E:** Any future E2E suite testing async BullMQ jobs can reuse `startWorkerProcess()` from `e2e/fixtures/worker.fixture.ts` without modifying `e2e/playwright.config.ts`.
