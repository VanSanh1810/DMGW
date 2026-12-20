# Phase 4 Handoff Report — Change Management Ready for Phase 5 Swarm

- **Project:** Data Migration & Governance Workspace (DMGW)
- **Date:** 2026-12-20
- **Status:** **READY FOR PHASE 5 (Versioning & Audit Swarm)**
- **Swarm Execution Model:** Orchestrator + 7 Planned Sub-agents + 3 Fix Helpers (`p4-shared-facades`, `p4-be-worker`, `p4-be-api`, `p4-fe-cm`, `p4-test-cr-int`, `p4-test-cs-int`, `p4-test-e2e`, `p4-fix-di`, `p4-fix-di-2`, `p4-fix-e2e`) running `gemini-4-neon-medium` with skill `ponytail` across collision-free waves.
- **Approved Governance Decisions:** `docs/governance/conflicts/CONFLICTS_v1.4_phase4.md` (`CONFLICT-16`..`19` Option A + `INFO-16`..`18`, indexed in `docs/governance/CONFLICTS.md`).

---

## 1. Phase 4 Deliverables Tree (Added & Updated Files)

```text
DMGW/
├── docs/governance/
│   ├── CONFLICTS.md                                  # Updated index & Phase 4 v1.4 summary
│   ├── PHASE_4_HANDOFF.md                            # This handoff report
│   └── conflicts/
│       └── CONFLICTS_v1.4_phase4.md                  # Approved Phase 4 conflicts (Option A)
├── packages/shared/src/
│   ├── contracts.ts                                  # Additive: Phase 4 job constants/payloads & CR/CS/Approval/Query DTOs
│   └── contracts.spec.ts                             # Unit tests covering Phase 4 constants & enums (7/7 passing)
├── apps/backend/
│   ├── src/
│   │   ├── worker.module.ts                          # Added controller-free PipelineFacade, ChangeManagementWorkerService, ZombieLockRescueService (HLD-2C)
│   │   ├── worker/worker.processors.ts               # DataHeavyProcessor (+ CS_VALIDATE, CR_APPLY, CS_APPLY); MaintenanceProcessor (+ ZOMBIE_LOCK_RESCUE, ARTIFACT_CLEANUP_SWEEP); repeatable 60s/300s schedules
│   │   ├── core/infrastructure/s3/
│   │   │   ├── artifact-cleanup.service.ts           # Approved INFO-16: Strict Facade owner of pending_artifact_cleanups (recordPendingCleanup, sweepPendingCleanups)
│   │   │   └── s3.module.ts                          # Exports ArtifactCleanupService globally
│   │   └── modules/
│   │       ├── config/{config.module,services/config.service}.ts # forwardRef DI cycle break
│   │       ├── workspace/workspace.module.ts         # forwardRef DI cycle break
│   │       ├── dataset/{dataset.module,facades/dataset.facade}.ts # Commit lock / lease extension / finalizePublishedVersionOnDataset / findExpiredLockedDatasetIds
│   │       ├── versioning/facades/versioning.facade.ts # publishVersion (w/ SM-3C guard & SUPERSEDED transition), markVersionsOutdated
│   │       ├── intake/{intake.module,services/intake.service,facades/intake.facade}.ts # CHANGE_SET validation_runs CRUD + Phase 2 validator & CSV report wrappers
│   │       ├── pipeline/facades/pipeline.facade.ts   # Real 1-hop findDirectDownstreamOutputVersionIds (execution_inputs -> execution_outputs)
│   │       ├── reconciliation/{reconciliation.module,services/reconciliation.service,facades/reconciliation.facade}.ts # Batch conflict/reconciliation lookups + forwardRef
│   │       └── change-management/                    # COMPLETE (23 endpoints + Merge Engine + Worker + Zombie Lock Rescue + Facade)
│   │           ├── change-management.module.ts       # Registers 'changeRequest' & 'changeSet' in ResourceScopeRegistry
│   │           ├── dto/change-management.dto.ts      # Zod schemas for all 23 CR/CS endpoints
│   │           ├── facades/change-management.facade.ts # Added getDatasetIdForChangeRequest/ChangeSet & markOpenItemsUnavailableByVersionChange (4 columns + Audit)
│   │           ├── controllers/
│   │           │   ├── change-requests.controller.ts # 12 CR endpoints (@RequirePermission, @RequireDomainPolicy, @Idempotent)
│   │           │   └── change-sets.controller.ts     # 11 CS endpoints (@RequirePermission, @RequireDomainPolicy, @Idempotent, StreamableFile CSV)
│   │           └── services/
│   │               ├── change-merge-engine.ts        # Deterministic merge, CONFLICT-17 resolved conflict precedence, CROSS_CR_CONFLICT, DuckDB raw_batch loader, native typed Parquet writer
│   │               ├── change-merge-engine.spec.ts   # 5 unit tests incl. real DuckDB 7-type + 0-row Parquet roundtrip
│   │               ├── change-request.service.ts     # Manual CR CRUD + httpfs oldValue hydration, unified items/query, DELETE_CANDIDATE BULK/INDIVIDUAL, Submit/Cancel/Reject/Approve Pha 1
│   │               ├── change-set.service.ts         # CS CRUD + bundleAllEligible, SM-2B/2C member management, Validate, CSV report stream, Completeness Check + committed Audit, Approve Pha 1, Reject
│   │               ├── change-management-worker.service.ts # CS_VALIDATE_JOB + CR/CS Apply Pha 2-3 (30s heartbeat lease, fencing check, Parquet publish, UNAVAILABLE, 1-hop is_outdated, rollback + APPLY_FAILED)
│   │               └── zombie-lock-rescue.service.ts # Rescues expired pending_commit_id locks & rolls back APPLYING CR/CS
│   └── test/integration/
│       ├── change-requests-apply.int-spec.ts         # Manual/Import CR lifecycle, DELETE_CANDIDATE, Two-Phase Apply v1/v2 Parquet, AC-12, Concurrency lock, Pha 2 rollback, Fencing, Zombie Lock Rescue, AntiSelfApproval, 4 roles RBAC/IDOR
│       └── change-sets-workflow.int-spec.ts          # WorkerAppModule 0-controller check, CS bundling, CROSS_CR_CONFLICT + CSV report, CONFLICT-17 resolved precedence, SM-2B/2C, Completeness Check + persisted Audit, Atomic CS Apply + UNAVAILABLE + 1-hop is_outdated, AntiSelfApproval, RBAC/IDOR
├── apps/web/src/
│   ├── lib/change-management-api.ts                  # Typed client for all 23 CR/CS endpoints, Idempotency-Key, CSV error report download
│   └── app/projects/[projectId]/datasets/[datasetId]/
│       ├── page.tsx                                  # Added RBAC-gated links to Change Requests & Change Sets
│       ├── reconciliations/[reconciliationId]/page.tsx # Added direct link from auto-created Import CR card to Screen 12
│       ├── change-requests/{page,[crId]/page}.tsx    # SRS Screen 12: CR list, >=2 SUBMITTED quick bundle banner, Manual CR item editor, Delete Candidates, unified Diff table, APPLYING 2.5s polling, UNAVAILABLE 4-col banner, Approvals
│       └── change-sets/{page,[csId]/page}.tsx        # SRS Screen 13: CS list, multi-CR / bundleAllEligible creation, Completeness Check banner, Member history + reject-member, Validation + CSV report, VALIDATING/APPLYING 2.5s polling, Approvals
└── e2e/tests/
    └── phase4-change-management.spec.ts              # Live api+worker+web Chromium E2E: 2-actor Operator + Approver workflow (Import CR + Manual CR -> CS bundle & validate -> Approver approve -> v1 + Business Key Locked + reload persistence)
```

---

## 2. Backend API & Worker Surface Delivered

### REST API (`modules/change-management` — 23 Endpoints per API Spec §3.4)

| Group | Endpoints | Permissions & Guards | Highlights |
| --- | --- | --- | --- |
| **Change Requests (12)** | `GET/POST /change-requests`, `GET/PATCH /change-requests/:crId`, `POST /items`, `DELETE /items/:itemId`, `POST /items/query`, `POST /delete-candidates/decide`, `POST /{submit,cancel,reject,approve}` | `cr:read`, `cr:create`, `cr:update`, `cr:submit`, `cr:cancel`, `cr:reject`, `cr:approve` + `@RequireDomainPolicy('ANTI_SELF_APPROVAL')` + `@Idempotent({ required: true })` on `approve` | Scope `'changeRequest'` anti-IDOR; `CONFLICT-16` Manual validation & `httpfs` `oldValue` hydration; `CONFLICT-18` `BULK`/`INDIVIDUAL` `DELETE_CANDIDATE` + competing `SUBMITTED`/`IN_CHANGE_SET` guard; `CONFLICT-19` unified `items/query` (max 200/page); `submit` returns `meta.groupingWarning` + Audit `CS_GROUPING_WARNING`. |
| **Change Sets (11)** | `GET/POST /change-sets`, `GET /change-sets/:csId`, `GET/POST /members`, `DELETE /members/:crId`, `POST /validate`, `GET /validation-error-report`, `POST /{reject-member,approve,reject}` | `cs:read`, `cs:manage`, `cs:validate`, `cs:reject_member`, `cs:approve`, `cs:reject` + `@RequireDomainPolicy('ANTI_SELF_APPROVAL')` + `@Idempotent({ required: true })` on `approve` | Scope `'changeSet'` anti-IDOR; `bundleAllEligible`; `SM-2B` auto-reject empty CS (`CS_AUTO_REJECTED_EMPTY`); `SM-2C` downgrade `READY_FOR_APPROVAL -> PENDING` on member mutation; Completeness Check commits Audit `CS_APPROVE_BLOCKED_INCOMPLETE` before throwing `409 COMPLETENESS_CHECK_FAILED`; `StreamableFile` CSV validation error report. |

### Worker Pipeline (`data-heavy` & `maintenance` — `HLD-4A/4B/5C`, `SM-2A/3C`)
- **`CS_VALIDATE_JOB` (`data-heavy`, 3 attempts w/ 5s->15s backoff, `UnrecoverableError` on business fail):** Ephemeral DuckDB merge (`CONFLICT-17` Phase 3 resolved conflict precedence + `CROSS_CR_CONFLICT`) + Phase 2 full validator via `IntakeFacade`; writes UTF-8 BOM CSV error report on fail; race-guarded `FOR UPDATE` commit (`READY_FOR_APPROVAL` vs `PENDING`).
- **`CR_APPLY_JOB` & `CS_APPLY_JOB` (`data-heavy`, `attempts: 1`, 0 auto-retry):** 30s Heartbeat Lease Extension (`extendCommitLockLease`), Pha 2 full merge + validation + native typed Apache Parquet (`CONFLICT-19`) uploaded to MinIO, Pha 3 atomic `FOR UPDATE` Fencing Check -> `VersioningFacade.publishVersion` (`SM-3C` guard, `PUBLISHED` + prior `SUPERSEDED`) -> `DatasetFacade.finalizePublishedVersionOnDataset` (`current_version_id`, `is_business_key_locked = TRUE`, lock release) -> `APPLIED` + `approvals` -> `markOpenItemsUnavailableByVersionChange` (4 columns) -> 1-hop `is_outdated = TRUE` (`PipelineFacade` + `VersioningFacade`). On Pha 2/fencing failure: enqueues `ArtifactCleanupService.recordPendingCleanup('APPLY_FAILED')`, releases lock, rolls back status (`SUBMITTED` / `READY_FOR_APPROVAL`), logs Audit rollback, throws `UnrecoverableError`.
- **`ZOMBIE_LOCK_RESCUE_JOB` & `ARTIFACT_CLEANUP_SWEEP_JOB` (`maintenance`):** Repeatable BullMQ schedules (60s / 300s) rescuing expired `lock_expires_at < NOW()` locks and sweeping `pending_artifact_cleanups`.

---

## 3. Phase 4 Exit Criteria Verification (All 6 Gates + Hygiene Passed — Exit Code 0)

| Gate | Command / Check | Result |
| --- | --- | --- |
| Local Infra | `docker compose -f docker-compose.dev.yml ps` | **PASS** (`postgres`, `postgres-test`, `redis`, `minio` all `healthy`) |
| Typecheck | `pnpm typecheck` | **PASS** (5/5 workspace tasks, `strict: true`, exit 0) |
| Lint | `pnpm lint` | **PASS** (5/5 workspace tasks, 0 errors, exit 0) |
| Build | `pnpm build` | **PASS** (3/3 tasks: `@dmgw/shared`, `@dmgw/backend`, `@dmgw/web`, exit 0) |
| Unit Tests | `pnpm test` | **PASS** (`@dmgw/shared`: 7/7; `@dmgw/backend`: 7/7 suites, 29/29 tests incl. 5/5 DuckDB Parquet roundtrip tests; exit 0) |
| Integration Tests | `pnpm test:int` | **PASS** (17/17 suites, 34/34 tests in parallel on `postgres-test` tmpfs — Phase 0 + 1 + 2 + 3 + 4, 48.8s, exit 0) |
| E2E Tests | `pnpm test:e2e` | **PASS** (5/5 Chromium specs: `smoke-auth` 0.9s + `phase1-foundation` 5.4s + `phase2-intake` 8.5s + `phase3-reconciliation` 15.6s + `phase4-change-management` 15.2s with live `worker`, exit 0) |
| Architecture & Hygiene | Diff, Strict Facade, LF, `/tmp/`, Processes | **PASS** (0 changes in `docs/baseline/`, 0 cross-module schema imports across all modules & worker, `WorkerAppModule` 0 HTTP controllers, 0 CRLF across all 42 changed files, 0 hardcoded `/tmp/`, ports `3000`/`3001` & worker processes clean) |

---

## 4. Boundaries & Readiness for Phase 5 (Versioning & Audit Swarm)

1. **Real Published `DatasetVersion` Parquets Live on MinIO:** Phase 4 produces real native-typed `PUBLISHED` and `SUPERSEDED` `dataset_versions` rows + Apache Parquet files (`versions/{projectId}/{datasetId}/commit-{commitId}.parquet`) with `change_summary`, `content_hash`, `record_count`, and provenance FKs (`source_change_request_id` / `source_change_set_id`), ready for Phase 5 Dataset Version History (`GET /datasets/:id/versions`, `GET /versions/:id`, `GET /versions/:id/changes`) and stateless `DuckDbHttpfsService` Data Viewer (`POST /versions/:id/rows/query`).
2. **Audit Events & Cleanup Ready:** All Phase 1–4 domain transitions emit structured append-only `audit_events` (`USER` & `SYSTEM` actors, `correlation_id`, `before_value`/`after_value`) ready for Phase 5 Global/Project Audit History UI (SRS Screen 20); `ArtifactCleanupService` & `MaintenanceProcessor` are already wired for Phase 5/8 retention sweeping.
3. **Windows Memory Note:** On 8 GB Windows hosts, running heavy parallel builds while 3+ Swarm workers are concurrently alive can briefly pressure Windows commit memory; freeing finished workers between waves keeps `pnpm build`, `pnpm test:int`, and `pnpm test:e2e` passing reliably with exit code 0.
