# Graph Report - DMGW  (2026-12-21)

## Corpus Check
- 245 files · ~221,230 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 29 file(s) not represented in the graph (top: (none) 29)

## Summary
- 2652 nodes · 9177 edges · 112 communities (92 shown, 20 thin omitted)
- Extraction: 91% EXTRACTED · 9% INFERRED · 0% AMBIGUOUS · INFERRED: 802 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `67aefd4b`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- AppShell
- Governance Rules & Conflicts
- DatabaseService
- Architecture & SRS Baseline
- HTTP Pipeline & Idempotency
- Change Management Facade & Locking
- contracts.ts
- API, DB & State Specs
- api-client.ts
- versioning.service.ts
- Environment Config & Migrations
- dev.mjs
- Root Workspace Tooling Manifest
- drizzle-orm
- Web App Package Manifest
- .getUsersByIds
- worker.module.ts
- Datasets REST Controller
- transformation-sandbox.int-spec.ts
- Change Requests REST Controller
- ConfigController
- .executeApply
- change-merge-engine.ts
- Data Intake REST Controller
- IamFacade
- Change Sets REST Controller
- app.module.ts
- AppError
- WorkspaceService
- Change Set Service & Locks
- environment
- reconciliation.controller.ts
- PipelineService
- .recordEvent
- Shared Package Manifest
- backend/package.json
- IntakeFacade
- domain-policy.guard.ts
- Schemas & Validation Controller
- pipeline.dto.ts
- dev.mjs
- Organizations REST Controller
- transformation-run.service.ts
- @nestjs/common
- Auth REST Controller
- Projects REST Controller
- [nodeId]/page.tsx
- Data Sources REST Controller
- change-requests-apply.int-spec.ts
- runner.py
- enums.ts
- backend/package.json
- Conflicts & Decisions Requiring Human Approval
- Backend NPM Scripts
- Users REST Controller
- ErrorAlert
- schemas.service.ts
- VersioningController
- Backend TypeScript Config
- Base TypeScript Compiler Options
- Workspace TypeScript Configs
- Web TypeScript Compiler Options
- app-shell.tsx
- Batch Detail UI Page
- WorkspaceFacade
- Backend TS Decorator Options
- [reconciliationId]/page.tsx
- MinIO Init Compose Service
- Docker Compose Healthchecks
- Shared TS Declaration Options
- permission.guard.ts
- docker-sandbox.runner.ts
- MinIO Compose Service
- Postgres Test Compose Service
- Redis Compose Service
- E2E TypeScript Config
- versioning-query.helper.ts
- Idempotency Integration Test Stub
- Conflict Resolution Card UI
- postgres
- Postgres Compose Environment
- .processTransformationRun
- PNPM Workspace Config
- Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)
- DockerSandboxRunner
- .createVersion
- audit-history-view.tsx
- DuckDbHttpfsService
- docker-sandbox.runner.ts
- [versionId]/page.tsx
- config.service.ts
- ChangeRequestStatus
- workspace.service.ts
- .listAuditEvents
- pipeline.schema.ts
- ReconciliationService
- change-management-api.ts
- audit.controller.ts
- sandbox-reaper.service.ts
- AuthService
- docker-socket-proxy
- Phase 5 Graphify & Baseline Audit Summary
- imports/page.tsx
- HttpExceptionFilter
- transform.interceptor.ts
- toDockerBindPath
- CorrelationIdMiddleware
- DatabaseModule
- DuckDbModule
- QueueProducerModule
- RedisModule
- S3Module

## God Nodes (most connected - your core abstractions)
1. `AppError` - 145 edges
2. `TransactionContext` - 116 edges
3. `@nestjs/common` - 107 edges
4. `RequirePermission()` - 105 edges
5. `RequestWithContext` - 89 edges
6. `DatabaseService` - 87 edges
7. `DatasetFacade` - 66 edges
8. `getEnv()` - 64 edges
9. `AppShell()` - 57 edges
10. `WorkspaceFacade` - 54 edges

## Surprising Connections (you probably didn't know these)
- `Versioning REST API (`modules/versioning` — 4 Immutable Read-Only Endpoints per API Spec §3.3)` --references--> `DuckDbHttpfsService`  [INFERRED]
  docs/governance/PHASE_5_HANDOFF.md → apps/backend/src/core/infrastructure/duckdb/duckdb.module.ts
- `3. Phase 5 Exit Criteria Verification (All 6 Gates + Hygiene Passed — Exit Code 0)` --references--> `WorkerAppModule`  [INFERRED]
  docs/governance/PHASE_5_HANDOFF.md → apps/backend/src/worker.module.ts
- `Phase 6 Graphify & Baseline Audit Summary` --references--> `ChangeManagementWorkerService`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.6_phase6.md → apps/backend/src/modules/change-management/services/change-management-worker.service.ts
- `Phase 5 Graphify & Baseline Audit Summary` --references--> `MaintenanceProcessor`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.5_phase5.md → apps/backend/src/worker/worker.processors.ts
- `INFO-24: Security Scope Union & Controller-Free Worker Wiring` --references--> `MaintenanceProcessor`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.6_phase6.md → apps/backend/src/worker/worker.processors.ts

## Import Cycles
- 2-file cycle: `apps/web/src/providers/app-providers.tsx -> apps/web/src/providers/workspace-context.tsx -> apps/web/src/providers/app-providers.tsx`
- 2-file cycle: `apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts -> apps/backend/src/core/infrastructure/s3/s3.module.ts -> apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`
- 2-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`
- 2-file cycle: `apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/iam/iam.module.ts`
- 3-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 3-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 3-file cycle: `apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/iam/iam.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/intake/intake.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/config/config.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/config/config.module.ts`
- 3-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 3-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 3-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`

## Hyperedges (group relationships)
- **Atomic Approve CR/CS Two-Phase Async Commit & Recovery Protocol** — docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_two_phase_async_commit, docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_dataset_row_level_lock, docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_duckdb_ephemeral_worker, docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_idempotency_key_architecture, docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_retry_policy_and_lease_extension, docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_three_tier_garbage_collection [EXTRACTED 1.00]
- **End-to-End Facade-Connected Data Governance Pipeline (Phases 1–4)** — docs_governance_phase_1_handoff_dataset_facade, docs_governance_phase_2_handoff_intake_facade, docs_governance_phase_3_handoff_reconciliation_facade, docs_governance_phase_4_handoff_change_management_module, docs_governance_conflicts_conflicts_v1_4_phase4_info_18_cross_module_facade_hooks [EXTRACTED 1.00]
- **End-to-End Data Intake & Change Governance Workflow** — docs_baseline_dmgw_srs_v1_0_final_data_intake_and_data_batch, docs_baseline_dmgw_srs_v1_0_final_profiling_and_file_level_validation, docs_baseline_dmgw_srs_v1_0_final_reconciliation_engine, docs_baseline_dmgw_srs_v1_0_final_change_request, docs_baseline_dmgw_srs_v1_0_final_change_set, docs_baseline_dmgw_srs_v1_0_final_completeness_check_and_atomic_auto_apply, docs_baseline_dmgw_srs_v1_0_final_dataset_version [EXTRACTED 1.00]
- **Multi-Scope Two-Layer RBAC, Strict Service Facade & Append-Only Audit Architecture** — docs_baseline_dmgw_api_specification_v1_0_final_two_layer_permission_guard, docs_baseline_dmgw_api_specification_v1_0_final_permission_catalog, docs_baseline_dmgw_database_design_v1_0_final_strict_service_facade_and_physical_fks, docs_baseline_dmgw_database_design_v1_0_final_multi_org_rbac_and_config_model, docs_baseline_dmgw_database_design_v1_0_final_append_only_audit_and_delivery_design, docs_baseline_dmgw_state_machines_v1_0_final_global_sm_principles_and_retry_policy [EXTRACTED 1.00]
- **End-to-End Code-Defined Transformation & Data Lineage Workflow** — docs_baseline_dmgw_srs_v1_0_final_pipeline_dag_and_versioning, docs_baseline_dmgw_srs_v1_0_final_code_defined_transformation, docs_baseline_dmgw_srs_v1_0_final_python_runtime_and_sandbox, docs_baseline_dmgw_srs_v1_0_final_async_execution_and_draft_publish, docs_baseline_dmgw_srs_v1_0_final_outdated_freshness_flag, docs_baseline_dmgw_srs_v1_0_final_data_lineage_viewer [EXTRACTED 1.00]
- **Transformation Sandbox Execution, Atomic Draft Publish & 1-Hop Lineage Flow** — docs_baseline_dmgw_api_specification_v1_0_final_pipeline_transform_lineage_audit_export_endpoints, docs_baseline_dmgw_api_specification_v1_0_final_runs_vs_executions_api_separation, docs_baseline_dmgw_api_specification_v1_0_final_lazy_one_hop_lineage_expansion, docs_baseline_dmgw_database_design_v1_0_final_erd_pipeline_transform_execution, docs_baseline_dmgw_database_design_v1_0_final_freshness_and_lineage_anchors, docs_baseline_dmgw_state_machines_v1_0_final_sm_transformation_runs, docs_baseline_dmgw_state_machines_v1_0_final_sm_transformation_drafts, docs_baseline_dmgw_state_machines_v1_0_final_sm_dataset_versions_and_freshness [EXTRACTED 1.00]
- **Two-Phase Async Commit & Dataset Version Publication Flow** — docs_baseline_dmgw_api_specification_v1_0_final_intake_reconciliation_change_mgmt_endpoints, docs_baseline_dmgw_database_design_v1_0_final_dataset_locking_and_concurrency_indexes, docs_baseline_dmgw_database_design_v1_0_final_idempotency_keys_table, docs_baseline_dmgw_database_design_v1_0_final_pending_artifact_cleanups_table, docs_baseline_dmgw_state_machines_v1_0_final_two_phase_async_commit_and_zombie_lock, docs_baseline_dmgw_state_machines_v1_0_final_sm_change_requests, docs_baseline_dmgw_state_machines_v1_0_final_sm_change_sets, docs_baseline_dmgw_state_machines_v1_0_final_sm_dataset_versions_and_freshness [EXTRACTED 1.00]
- **Versioned Conflict Escalation & Read-Only SSOT Governance Loop** — docs_governance_architecture_rules_versioned_conflict_escalation_rule, docs_governance_conflicts_mandatory_governance_protocol, docs_governance_conflicts_conflicts_v1_0_phase0_archive, docs_governance_conflicts_conflicts_v1_1_phase1_archive, docs_governance_conflicts_conflicts_v1_2_phase2_archive, docs_governance_conflicts_conflicts_v1_3_phase3_archive, docs_governance_conflicts_conflicts_v1_4_phase4_archive [EXTRACTED 1.00]
- **Two-Phase Async Commit & Crash-Recovery Safety Mesh** — docs_governance_architecture_rules_dataset_row_level_locking, docs_governance_architecture_rules_sm_3c_dataset_version_guard, docs_governance_phase_4_handoff_two_phase_async_commit_worker, docs_governance_phase_4_handoff_zombie_lock_rescue_service, docs_governance_conflicts_conflicts_v1_4_phase4_info_16_artifact_cleanup_service, docs_governance_conflicts_conflicts_v1_4_phase4_conflict_19_native_typed_parquet_and_unified_query [INFERRED 0.95]

## Communities (112 total, 20 thin omitted)

### Community 0 - "AppShell"
Cohesion: 0.10
Nodes (29): AdminAuditPage(), ProjectAuditPage(), ProjectDataSourcesPage(), CHANGE_TYPE_FILTERS, ChangeRequestDetailPage(), coerceFieldValue(), crStatusBadgeClass(), formatValue() (+21 more)

### Community 1 - "Governance Rules & Conflicts"
Cohesion: 0.05
Nodes (30): DMGW Architecture Rules & Swarm Governance, Baseline Conflicts Archive v1.0 (Phase 0), Baseline Conflicts Archive v1.1 (Phase 1), Baseline Conflicts Archive v1.2 (Phase 2), Baseline Conflicts Archive v1.3 (Phase 3), Baseline Conflicts Archive v1.4 (Phase 4), Baseline Conflicts & Human-in-the-Loop Escalation Log (Master Index), Baseline 53-Table PostgreSQL & Drizzle Schema (+22 more)

### Community 2 - "DatabaseService"
Cohesion: 0.05
Nodes (9): DuckDbHttpfsService, QueueProducerService, ArtifactCleanupService, AuditFacade, ChangeManagementFacade, ConfigFacade, IntakeFacade, VersioningFacade (+1 more)

### Community 3 - "Architecture & SRS Baseline"
Cohesion: 0.08
Nodes (39): core/infrastructure Shared Platform Layer, DMGW Dev Infrastructure & Verification Gates, AGENTS.md — DMGW Multi-Agent Swarm Operating Guide, audit Domain Module (AuditFacade), change-management Domain Module (ChangeManagementFacade), config Domain Module (ConfigFacade), dataset Domain Module (DatasetFacade), iam Domain Module (IamFacade) (+31 more)

### Community 4 - "HTTP Pipeline & Idempotency"
Cohesion: 0.12
Nodes (28): AuthenticatedActor, RequestWithContext, ZodValidationPipe, Idempotent(), PermissionRequirement, RequireDomainPolicy(), approveActionBodySchema, createRuntimeImageSchema (+20 more)

### Community 5 - "Change Management Facade & Locking"
Cohesion: 0.07
Nodes (9): TransactionContext, DatasetFacade, PipelineFacade, 5. Readiness & Boundaries for Phase 6 (Transformation Foundation), ImportChangeRequestSummaryDto, ValidationErrorSummaryDto, ValidationRunDto, ValidationRunStatus (+1 more)

### Community 6 - "contracts.ts"
Cohesion: 0.05
Nodes (71): WorkspaceOrganizationRef, WorkspaceProjectRef, ApiPaginatedResponse, ARTIFACT_CLEANUP_SWEEP_JOB, AsyncAcceptedPayload, AuthMeOrganizationDto, AuthMeProjectDto, BigIntId (+63 more)

### Community 7 - "API, DB & State Specs"
Cohesion: 0.09
Nodes (30): API Group 1: Authentication & Permission Catalog (6 Endpoints), API Group 2B: Dataset, DataSource, Validation Rules, Schema & DatasetVersion (18 Endpoints), Standard Error Envelope & Error Codes (API-1C), API Group 3: Data Intake, Reconciliation, Change Request & Change Set (33 Endpoints), 3-Scope Permission Catalog (51 Permissions), API Group 4: Pipeline DAG, Transformation, Runs/Draft, Lineage, Audit & Export (32 Endpoints), DMGW REST API Specification v1.0, API Group 2A: Users, Organizations, Projects, Config & Runtime Images (24 Endpoints) (+22 more)

### Community 8 - "api-client.ts"
Cohesion: 0.09
Nodes (34): metadata, RootLayout(), ApiClientError, apiRequest(), ApiRequestOptions, apiRequestWithMeta(), dmgwApi, executeApiFetch() (+26 more)

### Community 9 - "versioning.service.ts"
Cohesion: 0.12
Nodes (23): ListVersionsQueryInput, listVersionsQuerySchema, queryBooleanSchema, queryVersionRowsBodySchema, scalarFilterValueSchema, versionRowFilterOpSchema, DatasetVersionRow, ChangeRequestItemsPageResponse (+15 more)

### Community 10 - "Environment Config & Migrations"
Cohesion: 0.13
Nodes (27): AppEnv, booleanFromEnv, envSchema, getEnv(), loadEnv(), runMigrations(), seedDatabase(), SeedOptions (+19 more)

### Community 11 - "dev.mjs"
Cohesion: 0.08
Nodes (26): BOOTSTRAP_ADMIN_CREDENTIALS, loginAsBootstrapAdmin(), loginViaUi(), redisGet(), startWorkerProcess(), waitForRedisHeartbeat(), devDependencies, @dmgw/shared@workspace:* (+18 more)

### Community 12 - "Root Workspace Tooling Manifest"
Cohesion: 0.05
Nodes (45): devDependencies, cross-env@^7.0.3, eslint@^9.24.0, eslint-config-prettier@^10.1.2, @eslint/js@^9.24.0, globals@^16.0.0, prettier@^3.5.3, rimraf@^6.0.1 (+37 more)

### Community 13 - "drizzle-orm"
Cohesion: 0.32
Nodes (13): bigintId, bigintIdentityPk, datasets, datasetSchemaVersions, dataSources, users, idempotencyKeys, pendingArtifactCleanups (+5 more)

### Community 14 - "Web App Package Manifest"
Cohesion: 0.06
Nodes (40): dependencies, @dmgw/shared@workspace:*, next@^15.3.2, react@^19.1.0, react-dom@^19.1.0, @tanstack/react-query@^5.74.0, zod@^3.24.2, devDependencies (+32 more)

### Community 16 - "worker.module.ts"
Cohesion: 0.06
Nodes (15): ioredis@^5.6.1, JsonLoggerService, buildBullMqConnectionOptions(), RedisService, bootstrap(), bootstrap(), ZombieLockRescueService, WorkerTempSweeperService (+7 more)

### Community 17 - "Datasets REST Controller"
Cohesion: 0.12
Nodes (4): DatasetsController, createDatasetSchema, listDatasetsQuerySchema, updateDatasetSchema

### Community 18 - "transformation-sandbox.int-spec.ts"
Cohesion: 0.09
Nodes (6): cookie-parser@^1.4.7, AppModule, WorkerAppModule, dockerProxyRequest(), TestUser, cookie-parser

### Community 19 - "Change Requests REST Controller"
Cohesion: 0.13
Nodes (9): ChangeRequestsController, addChangeRequestItemsBodySchema, bigintId, createChangeRequestBodySchema, decideDeleteCandidatesBodySchema, listChangeRequestsQuerySchema, queryChangeRequestItemsBodySchema, updateChangeRequestBodySchema (+1 more)

### Community 21 - ".executeApply"
Cohesion: 0.11
Nodes (7): escapeSqlLiteral(), ChangeManagementWorkerService, parseJsonValue(), summarizeValidationFindings(), readParquetRows(), getOrCreateCompeting(), parseJsonValue()

### Community 22 - "change-merge-engine.ts"
Cohesion: 0.14
Nodes (29): canonicalizeJson(), buildNormalizedFullRecord(), compareCrOrder(), CrRecordMutation, extractImportCrMutations(), extractManualCrMutations(), loadRowsIntoValidationTable(), ManualCrItemPatch (+21 more)

### Community 23 - "Data Intake REST Controller"
Cohesion: 0.08
Nodes (8): IntakeController, bigintId, dataBatchStatusEnum, importModeEnum, listImportsQuerySchema, scalarValue, sourceScopeSchema, uploadImportBodySchema

### Community 24 - "IamFacade"
Cohesion: 0.10
Nodes (20): permissions, refreshTokens, rolePermissions, roles, userSystemRoles, AccessTokenPayload, JwtAuthGuard, IS_PUBLIC_KEY (+12 more)

### Community 25 - "Change Sets REST Controller"
Cohesion: 0.14
Nodes (6): ChangeSetsController, addChangeSetMembersBodySchema, createChangeSetBodySchema, listChangeSetsQuerySchema, rejectChangeSetMemberBodySchema, rejectReasonBodySchema

### Community 26 - "app.module.ts"
Cohesion: 0.30
Nodes (8): IDEMPOTENCY_TTL_RESOLVER, AuditModule, ChangeManagementModule, ConfigModule, DatasetModule, IamModule, IntakeModule, WorkspaceModule

### Community 27 - "AppError"
Cohesion: 0.12
Nodes (16): AppError, changeRequests, ChangeRequestService, escapeLikePattern(), formatSqlTypedLiteral(), isPlainObject(), itemCompositeKey(), parseJsonSafe() (+8 more)

### Community 28 - "WorkspaceService"
Cohesion: 0.11
Nodes (6): WorkspaceService, WorkspaceContextValue, AddMemberRequestDto, CreateProjectRequestDto, OrganizationDto, ProjectDto

### Community 30 - "environment"
Cohesion: 0.08
Nodes (24): environment, AUTH, BUILD, COMMIT, CONFIGS, CONTAINERS, DISTRIBUTION, EVENTS (+16 more)

### Community 31 - "reconciliation.controller.ts"
Cohesion: 0.15
Nodes (6): ReconciliationController, bigintId, listConflictsQuerySchema, listReconciliationsQuerySchema, queryReconciliationItemsBodySchema, resolveConflictsBodySchema

### Community 32 - "PipelineService"
Cohesion: 0.07
Nodes (20): transformationVersions, PipelineController, bigintId, CreatePipelineBodyInput, createPipelineBodySchema, createTransformationVersionBodySchema, CreateTransformerNodeBodyInput, createTransformerNodeBodySchema (+12 more)

### Community 33 - ".recordEvent"
Cohesion: 0.16
Nodes (3): SchemasService, MutationContext, ValidationRuleDto

### Community 34 - "Shared Package Manifest"
Cohesion: 0.10
Nodes (23): devDependencies, jest@^29.7.0, rimraf@^6.0.1, ts-jest@^29.2.5, @types/jest@^29.5.14, typescript@^5.8.2, exports, jest (+15 more)

### Community 35 - "backend/package.json"
Cohesion: 0.06
Nodes (29): devDependencies, drizzle-kit@^0.31.0, jest@^29.7.0, @nestjs/testing@^12.0.0, rimraf@^6.0.1, supertest@^7.1.0, ts-jest@^29.2.5, tsx@^4.19.3 (+21 more)

### Community 36 - "IntakeFacade"
Cohesion: 0.12
Nodes (7): DatasetsService, IntakeService, DataBatchProfileDto, DatasetDto, DataSourceDto, UpdateDataSourceRequestDto, DataSourceStatus

### Community 37 - "domain-policy.guard.ts"
Cohesion: 0.18
Nodes (9): hashRequestPayload(), AntiSelfApprovalPolicy, DomainPolicy, DomainPolicyContext, DomainPolicyGuard, DraftPublishPolicy, DomainPolicyName, DomainPolicyRequirement (+1 more)

### Community 39 - "pipeline.dto.ts"
Cohesion: 0.13
Nodes (4): transformationRuns, TransformationRunController, GetTransformationRunLogsQueryInput, TransformationRunService

### Community 40 - "dev.mjs"
Cohesion: 0.13
Nodes (16): args, downOnExit, ensureEnvFiles(), killTree(), main(), prefixStream(), REQUIRED_CONTAINERS, ROOT (+8 more)

### Community 42 - "transformation-run.service.ts"
Cohesion: 0.09
Nodes (8): pipelineVersions, transformationRunLogs, transformations, assertDependencyManifestAllowed(), assertExplicitInputVersionsMatchContract(), assertValidContracts(), CONTRACT_KEY_PATTERN, idempotencyHeader()

### Community 43 - "@nestjs/common"
Cohesion: 0.09
Nodes (45): DATABASE_URL_OVERRIDE, DatabaseService, DbExecutor, DrizzleDb, TransactionClient, auditEvents, approvals, changeRequestItems (+37 more)

### Community 44 - "Auth REST Controller"
Cohesion: 0.11
Nodes (4): HealthController, Public(), AuthController, HealthResponseDto

### Community 46 - "[nodeId]/page.tsx"
Cohesion: 0.12
Nodes (12): formatVal(), parseTypedVal(), ProjectDetailPage(), InputRow, isNonTerminalRunStatus(), NON_TERMINAL_RUN_STATUSES, OutputRow, runStatusBadgeClass() (+4 more)

### Community 47 - "Data Sources REST Controller"
Cohesion: 0.07
Nodes (18): DataSourcesController, bigintId, codeString, createDatasetSchemaSchema, createDataSourceSchema, createValidationRuleSchema, createValidationRuleVersionSchema, dataSourceStatusEnum (+10 more)

### Community 48 - "change-requests-apply.int-spec.ts"
Cohesion: 0.06
Nodes (58): dataBatchProfiles, DuckDbEphemeralFactory, EphemeralDuckDbContext, S3Service, UploadStreamResult, MemberCrPatchInput, basicSchema, cellValueToString() (+50 more)

### Community 49 - "runner.py"
Cohesion: 0.14
Nodes (8): build_safe_builtins(), restricted_import(), safe_getattr(), check_ast(), flush_and_exit(), ImportGuardError, main(), OutputContractError

### Community 50 - "enums.ts"
Cohesion: 0.09
Nodes (19): RawCsProvenance, DatasetVersionChangeSetProvenanceDto, ArtifactCleanupStatus, ChangeSetStatus, DeliveryStatus, ExportFormat, OrganizationStatus, PipelineEdgeRole (+11 more)

### Community 51 - "backend/package.json"
Cohesion: 0.08
Nodes (30): dependencies, @aws-sdk/client-s3@^3.900.0, bcryptjs@^3.0.2, bullmq@^5.50.0, @dmgw/shared@workspace:*, dotenv@^16.4.7, drizzle-orm@^0.45.0, @duckdb/node-api@1.4.5-r.1 (+22 more)

### Community 52 - "Conflicts & Decisions Requiring Human Approval"
Cohesion: 0.16
Nodes (10): SandboxModule, PipelineModule, VersioningModule, Baseline Conflicts & Protected Core Amendments — v1.6 (Phase 6), INFO-22: Infrastructure & Env Config Additions, INFO-23: Sandbox Infrastructure Implementation & Default Runtime Image Seed, INFO-24: Security Scope Union & Controller-Free Worker Wiring, INFO-25: Additive Shared Contracts & Circular DI Prevention (`graphify`-Verified) (+2 more)

### Community 53 - "Backend NPM Scripts"
Cohesion: 0.15
Nodes (13): scripts, build, clean, db:migrate, db:seed, dev:api, dev:worker, lint (+5 more)

### Community 55 - "ErrorAlert"
Cohesion: 0.25
Nodes (14): AdminSystemConfigPage(), formatVal(), parseTypedVal(), AdminRuntimeImagesPage(), AdminUsersPage(), OrganizationDashboardPage(), ProjectsListPage(), ErrorAlert() (+6 more)

### Community 56 - "schemas.service.ts"
Cohesion: 0.20
Nodes (14): schemaVersionValidationRules, validationRules, validationRuleVersions, VALID_DATA_TYPES, CreateDatasetSchemaRequestDto, CreateValidationRuleRequestDto, CreateValidationRuleVersionRequestDto, SchemaAttachedRuleVersionDto (+6 more)

### Community 58 - "Backend TypeScript Config"
Cohesion: 0.18
Nodes (9): compilerOptions, outDir, rootDir, exclude, extends, include, exclude, extends (+1 more)

### Community 59 - "Base TypeScript Compiler Options"
Cohesion: 0.18
Nodes (11): compilerOptions, esModuleInterop, forceConsistentCasingInFileNames, isolatedModules, lib, noFallthroughCasesInSwitch, noUncheckedIndexedAccess, resolveJsonModule (+3 more)

### Community 60 - "Workspace TypeScript Configs"
Cohesion: 0.20
Nodes (7): exclude, extends, include, exclude, extends, include, $schema

### Community 61 - "Web TypeScript Compiler Options"
Cohesion: 0.20
Nodes (10): compilerOptions, allowJs, incremental, jsx, lib, module, moduleResolution, noEmit (+2 more)

### Community 62 - "app-shell.tsx"
Cohesion: 0.16
Nodes (17): nextConfig, SOURCE_TYPE_PRESETS, CR_STATUS_OPTIONS, SOURCE_TYPE_OPTIONS, CS_STATUS_OPTIONS, DATA_TYPES, EditableFieldRow, RULE_TYPES (+9 more)

### Community 63 - "Batch Detail UI Page"
Cohesion: 0.36
Nodes (8): batchBadgeClass(), BatchDetailPage(), formatBytes(), formatSourceScope(), NON_TERMINAL_STATUSES, RECONCILIATION_IN_FLIGHT, reconciliationBadgeClass(), runBadgeClass()

### Community 64 - "WorkspaceFacade"
Cohesion: 0.14
Nodes (3): ResourceScopeRegistry, ReconciliationModule, WorkspaceFacade

### Community 65 - "Backend TS Decorator Options"
Cohesion: 0.25
Nodes (8): compilerOptions, declaration, emitDecoratorMetadata, experimentalDecorators, module, moduleResolution, outDir, sourceMap

### Community 66 - "[reconciliationId]/page.tsx"
Cohesion: 0.19
Nodes (11): LoginPage(), CLASSIFICATION_OPTIONS, classificationBadgeClass(), formatSourceScope(), formatValue(), IN_FLIGHT_STATUSES, ReconciliationResultPage(), statusBadgeClass() (+3 more)

### Community 67 - "MinIO Init Compose Service"
Cohesion: 0.25
Nodes (8): minio, condition, container_name, depends_on, entrypoint, image, restart, minio-init

### Community 68 - "Docker Compose Healthchecks"
Cohesion: 0.56
Nodes (9): healthcheck, interval, retries, test, timeout, healthcheck, healthcheck, healthcheck (+1 more)

### Community 69 - "Shared TS Declaration Options"
Cohesion: 0.25
Nodes (8): compilerOptions, declaration, declarationMap, module, moduleResolution, outDir, rootDir, sourceMap

### Community 70 - "permission.guard.ts"
Cohesion: 0.15
Nodes (6): PermissionGuard, ResolvedResourceScope, ResourceScopeResolverFn, REQUIRE_PERMISSION_KEY, ResourceScopeType, SecurityModule

### Community 71 - "docker-sandbox.runner.ts"
Cohesion: 0.21
Nodes (6): resetEnvCache(), enqueue(), flushLines(), demuxDockerLogStream(), DemuxedDockerLogEntry, resolveSandboxWorkRoot()

### Community 72 - "MinIO Compose Service"
Cohesion: 0.18
Nodes (12): MINIO_ROOT_PASSWORD, MINIO_ROOT_USER, S3_BUCKET, command, container_name, environment, image, environment (+4 more)

### Community 73 - "Postgres Test Compose Service"
Cohesion: 0.29
Nodes (7): command, container_name, image, ports, restart, tmpfs, postgres-test

### Community 74 - "Redis Compose Service"
Cohesion: 0.29
Nodes (7): command, container_name, image, ports, restart, volumes, redis

### Community 75 - "E2E TypeScript Config"
Cohesion: 0.29
Nodes (6): compilerOptions, module, moduleResolution, noEmit, extends, include

### Community 76 - "versioning-query.helper.ts"
Cohesion: 0.22
Nodes (17): buildFilterPredicate(), buildParquetSourceSql(), BuildVersionRowsQueryParams, buildVersionRowsQuerySql(), BuiltVersionRowsSql, escapeLikePattern(), formatTypedSqlLiteral(), isValidCalendarDate() (+9 more)

### Community 78 - "Conflict Resolution Card UI"
Cohesion: 0.46
Nodes (6): ConflictCard(), applyQuickPick(), formatBusinessKey(), formatDisplayValue(), formatInputValue(), ReconciliationConflictsPage()

### Community 79 - "postgres"
Cohesion: 0.17
Nodes (11): container_name, image, ports, restart, volumes, services, postgres, volumes (+3 more)

### Community 80 - "Postgres Compose Environment"
Cohesion: 0.53
Nodes (6): POSTGRES_DB, POSTGRES_PASSWORD, POSTGRES_USER, TZ, environment, environment

### Community 81 - ".processTransformationRun"
Cohesion: 0.26
Nodes (5): buildExitCodeErrorSummary(), PipelineWorkerService, toPositiveNumber(), truncate(), TransformExecProcessor

### Community 82 - "PNPM Workspace Config"
Cohesion: 0.33
Nodes (5): allowBuilds, esbuild, msgpackr-extract, @scarf/scarf, packages

### Community 83 - "Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)"
Cohesion: 0.32
Nodes (5): Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`), Audit REST API & Idempotency Maintenance (`modules/audit` & `core/infrastructure/idempotency`), AuditEventListQueryDto, OffsetPaginationQuery, VersionRowFilterDto

### Community 86 - "audit-history-view.tsx"
Cohesion: 0.29
Nodes (8): AuditHistoryInner(), handleApply(), pushFilters(), AuditHistoryViewProps, FilterState, formatDateTime(), formatJson(), readFiltersFromParams()

### Community 87 - "DuckDbHttpfsService"
Cohesion: 0.29
Nodes (6): 1. Phase 5 Deliverables Tree (Added & Updated Files), 2. Backend API, Worker & AC-24/AC-26 Summary, 3. Phase 5 Exit Criteria Verification (All 6 Gates + Hygiene Passed — Exit Code 0), 4. `graphify` Knowledge Graph Reference for Phases 6–8, Phase 5 Handoff Report — Versioning & Audit Ready for Phase 6 Swarm, Versioning REST API (`modules/versioning` — 4 Immutable Read-Only Endpoints per API Spec §3.3)

### Community 88 - "docker-sandbox.runner.ts"
Cohesion: 0.31
Nodes (6): DockerCreateContainerPayload, DockerHttpResponse, SANDBOX_RUNNER_PORT, SandboxContainerInspectInfo, SandboxExecutionRequest, SandboxExecutionResult

### Community 89 - "[versionId]/page.tsx"
Cohesion: 0.20
Nodes (9): coerceScalar(), DatasetVersionDetailPage(), buildDraftFilter(), handleAddFilter(), FILTER_OPS, formatCellValue(), formatDateTime(), summaryNumber() (+1 more)

### Community 90 - "config.service.ts"
Cohesion: 0.14
Nodes (11): projectConfigs, systemConfigs, ConfigService, CreateRuntimeImageRequestDto, EffectiveProjectConfigDto, PatchProjectConfigItemDto, PatchSystemConfigItemDto, RuntimeImageDto (+3 more)

### Community 91 - "ChangeRequestStatus"
Cohesion: 0.50
Nodes (4): RawCrProvenance, DatasetVersionChangeRequestProvenanceDto, MissingEligibleChangeRequestDto, ChangeRequestSourceType

### Community 92 - "workspace.service.ts"
Cohesion: 0.30
Nodes (12): organizationMemberRoles, organizationMembers, organizations, projectMemberRoles, projectMembers, projects, UserWorkspaceMemberships, CreateOrganizationRequestDto (+4 more)

### Community 94 - "pipeline.schema.ts"
Cohesion: 0.20
Nodes (12): runtimeImages, executionInputs, executionOutputs, executions, pipelineNodes, pipelines, pipelineVersionEdges, pipelineVersionNodes (+4 more)

### Community 95 - "ReconciliationService"
Cohesion: 0.10
Nodes (11): reconciliationConflicts, reconciliations, ReconciliationFacade, escapeLikePattern(), parseJsonSafe(), quoteSqlLiteral(), ReconciliationService, ConflictCardProps (+3 more)

### Community 96 - "change-management-api.ts"
Cohesion: 0.11
Nodes (19): fetchWithAuth(), doFetch(), parseRawErrorResponse(), postJsonEnvelope(), SubmitChangeRequestResponse, AddChangeRequestItemsDto, AddChangeSetMembersRequestDto, ApproveActionRequestDto (+11 more)

### Community 97 - "audit.controller.ts"
Cohesion: 0.22
Nodes (6): AuditController, auditEventIdParamSchema, AuditQueryDto, auditQuerySchema, isoDatetimeSchema, parseAuditDateParam()

### Community 98 - "sandbox-reaper.service.ts"
Cohesion: 0.12
Nodes (7): ManagedSandboxContainerInfo, SandboxRunnerPort, ACTIVE_RUN_STATUSES, isContainerExpired(), SandboxReaperService, MockRunRow, CONFLICT-27: `docker-socket-proxy` Security Surface, API `/health` Isolation & Additive `SandboxRunnerPort` Contract

### Community 99 - "AuthService"
Cohesion: 0.27
Nodes (3): AuthService, hashToken(), parseExpiresInSeconds()

### Community 100 - "docker-socket-proxy"
Cohesion: 0.33
Nodes (6): container_name, image, ports, restart, volumes, docker-socket-proxy

### Community 101 - "Phase 5 Graphify & Baseline Audit Summary"
Cohesion: 0.22
Nodes (6): IdempotencyModule, Baseline Conflicts & Protected Core Amendments — v1.5 (Phase 5), CONFLICT-21: `GET /api/v1/versions/:versionId/changes` — Metadata & Provenance Summary vs Synchronous Parquet-to-Parquet Diff, CONFLICT-22: Audit Query Parameters, Single-Event Detail Endpoint & Scope-Aware UI Routes, Conflicts & Decisions Requiring Human Approval, Phase 5 Graphify & Baseline Audit Summary

### Community 102 - "imports/page.tsx"
Cohesion: 0.38
Nodes (6): DatasetImportsPage(), FilterRowDraft, formatBytes(), NON_TERMINAL_STATUSES, ScopeModeOption, statusBadgeClass()

### Community 105 - "toDockerBindPath"
Cohesion: 0.50
Nodes (4): toDockerBindPath(), CONFLICT-25: `transformation_runs.status` Canonical Enum (`SUCCESS`), JSONB Contracts (`dependencyManifest` / `inputContract` / `outputContract`), Import Guard Policy & Default `runtime_images` Seed, CONFLICT-26: Windows Native Worker <-> Docker Desktop (`docker-socket-proxy`) Bind Mount Path Architecture, Conflicts & Decisions Requiring Human Approval

## Knowledge Gaps
- **4 isolated node(s):** `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)`, `MVP In-Scope & Out-of-Scope Boundaries`, `3-Scope Permission Catalog (51 Permissions)`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 701 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **20 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `AppError` connect `AppError` to `HTTP Pipeline & Idempotency`, `Change Management Facade & Locking`, `versioning.service.ts`, `Environment Config & Migrations`, `.getUsersByIds`, `Data Intake REST Controller`, `IamFacade`, `WorkspaceService`, `Change Set Service & Locks`, `PipelineService`, `.recordEvent`, `IntakeFacade`, `domain-policy.guard.ts`, `pipeline.dto.ts`, `transformation-run.service.ts`, `@nestjs/common`, `change-requests-apply.int-spec.ts`, `schemas.service.ts`, `permission.guard.ts`, `versioning-query.helper.ts`, `config.service.ts`, `workspace.service.ts`, `.listAuditEvents`, `ReconciliationService`, `audit.controller.ts`, `AuthService`?**
  _High betweenness centrality (0.053) - this node is a cross-community bridge._
- **What connects `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)`, `MVP In-Scope & Out-of-Scope Boundaries` to the rest of the system?**
  _4 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `AppShell` be split into smaller, more focused modules?**
  _Cohesion score 0.09986504723346828 - nodes in this community are weakly interconnected._
- **Why does `@nestjs/common` connect `@nestjs/common` to `HTTP Pipeline & Idempotency`, `versioning.service.ts`, `Environment Config & Migrations`, `worker.module.ts`, `transformation-sandbox.int-spec.ts`, `IamFacade`, `app.module.ts`, `PipelineService`, `domain-policy.guard.ts`, `transformation-run.service.ts`, `Data Sources REST Controller`, `change-requests-apply.int-spec.ts`, `backend/package.json`, `schemas.service.ts`, `permission.guard.ts`, `docker-sandbox.runner.ts`, `versioning-query.helper.ts`, `docker-sandbox.runner.ts`, `config.service.ts`, `workspace.service.ts`, `pipeline.schema.ts`, `audit.controller.ts`, `sandbox-reaper.service.ts`, `transform.interceptor.ts`?**
  _High betweenness centrality (0.048) - this node is a cross-community bridge._
- **Should `Governance Rules & Conflicts` be split into smaller, more focused modules?**
  _Cohesion score 0.054945054945054944 - nodes in this community are weakly interconnected._
- **Why does `RequirePermission()` connect `Schemas & Validation Controller` to `HTTP Pipeline & Idempotency`, `Datasets REST Controller`, `Change Requests REST Controller`, `ConfigController`, `Data Intake REST Controller`, `Change Sets REST Controller`, `reconciliation.controller.ts`, `PipelineService`, `pipeline.dto.ts`, `Organizations REST Controller`, `Projects REST Controller`, `Data Sources REST Controller`, `Users REST Controller`, `VersioningController`, `.createVersion`?**
  _High betweenness centrality (0.043) - this node is a cross-community bridge._
- **Should `DatabaseService` be split into smaller, more focused modules?**
  _Cohesion score 0.04858757062146893 - nodes in this community are weakly interconnected._