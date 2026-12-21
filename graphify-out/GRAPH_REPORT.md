# Graph Report - DMGW  (2026-12-21)

## Corpus Check
- 293 files · ~285,538 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 34 file(s) not represented in the graph (top: (none) 32, .conf 2)

## Summary
- 3338 nodes · 11765 edges · 146 communities (115 shown, 31 thin omitted)
- Extraction: 91% EXTRACTED · 9% INFERRED · 0% AMBIGUOUS · INFERRED: 1095 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `7a50fdb4`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- AppShell
- Two-Phase Async Commit Worker (`CR_APPLY` / `CS_APPLY`)
- environment
- Architecture & SRS Baseline
- HTTP Pipeline & Idempotency
- TransactionContext
- contracts.ts
- API, DB & State Specs
- api-client.ts
- devDependencies
- @nestjs/common
- ref_node_crypto
- Root Workspace Tooling Manifest
- versioning.facade.ts
- Web App Package Manifest
- .getUsersByIds
- DuckDbModule
- Datasets REST Controller
- services
- Change Requests REST Controller
- ConfigController
- .executeApply
- reconciliation-worker.service.ts
- Data Intake REST Controller
- execution-lineage.service.ts
- Change Sets REST Controller
- app.module.ts
- .recordEvent
- WorkspaceService
- Change Set Service & Locks
- environment
- reconciliation.controller.ts
- PipelineController
- AppError
- Shared Package Manifest
- versioning-query.helper.ts
- IntakeFacade
- domain-policy.guard.ts
- Schemas & Validation Controller
- pipeline.dto.ts
- dev-watch.mjs
- Organizations REST Controller
- transformation-run.service.ts
- .getProjectById
- AuthController
- Projects REST Controller
- useAuth
- Data Sources REST Controller
- transformation-draft.controller.ts
- runner.py
- dataset.facade.ts
- dependencies
- backend/package.json
- Backend NPM Scripts
- environment
- [nodeId]/page.tsx
- ConfigService
- nginx
- Backend TypeScript Config
- Base TypeScript Compiler Options
- Workspace TypeScript Configs
- Web TypeScript Compiler Options
- ErrorAlert
- imports/page.tsx
- ReconciliationService
- Backend TS Decorator Options
- [reconciliationId]/page.tsx
- MinIO Init Compose Service
- Docker Compose Healthchecks
- Shared TS Declaration Options
- permission.guard.ts
- ExecutionLineageController
- MinIO Compose Service
- Postgres Test Compose Service
- Redis Compose Service
- E2E TypeScript Config
- minio
- Idempotency Integration Test Stub
- DatabaseService
- postgres
- Postgres Compose Environment
- OffsetPaginationMeta
- PNPM Workspace Config
- IdempotencyModule
- services
- PipelineModule
- audit-history-view.tsx
- depends_on
- options
- [versionId]/page.tsx
- change-request.service.ts
- lineage/[versionId]/page.tsx
- DockerSandboxRunner
- ReconciliationModule
- Phase 0 Handoff Report — System Backbone
- Hướng dẫn Triển khai & Vận hành Production DMGW (Ubuntu 64 GB chung GitLab Omnibus)
- api
- migrate
- Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)
- x-backend-common-env
- docker-socket-proxy
- dev.mjs
- INCIDENTS.md
- 1. Observed Symptoms
- transform.interceptor.ts
- INCIDENT-01: `tsx watch` (`esbuild`) Omits `emitDecoratorMetadata`, Crashing NestJS DI Bootstrap on `dev:api` & `dev:worker`
- CorrelationIdMiddleware
- DatabaseModule
- pipeline-output-materializer.helper.ts
- QueueProducerModule
- contracts.spec.ts
- app-providers.tsx
- ExportController
- UsersController
- PipelineNodeType
- sandbox-build.mjs
- drizzle-kit
- IdempotencyInterceptor
- .createVersion
- errors-and-config.ts
- INFO-31: Additive Shared Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)
- Baseline Conflicts Archive v1.1 (Phase 1)
- Baseline Conflicts & Human-in-the-Loop Escalation Log (Master Index)
- schemas/page.tsx
- ChangeRequestSourceType
- healthcheck
- conflicts/page.tsx
- Baseline Conflicts Archive v1.2 (Phase 2)
- postgres
- redis
- worker
- Baseline Conflicts Archive v1.3 (Phase 3)
- intake.dto.ts
- docker-socket-proxy
- Phase 5 Handoff Report — Versioning & Audit Ready for Phase 6 Swarm
- 1. Phase 8 Deliverables Summary
- RedisModule
- S3Module
- @nestjs/platform-express
- reflect-metadata
- jest@^29.7.0
- @types/multer@^2.3.0
- backup-db.sh
- generate-self-signed-tls.sh
- prod-up.sh
- restore-db.sh

## God Nodes (most connected - your core abstractions)
1. `AppError` - 177 edges
2. `TransactionContext` - 135 edges
3. `RequirePermission()` - 129 edges
4. `@nestjs/common` - 121 edges
5. `DatabaseService` - 104 edges
6. `RequestWithContext` - 98 edges
7. `DatasetFacade` - 88 edges
8. `ErrorCode` - 70 edges
9. `AppShell()` - 70 edges
10. `getEnv()` - 68 edges

## Surprising Connections (you probably didn't know these)
- `CONFLICT-31: Execution History Flat List & Lazy Lineage Endpoints / Direction Support (`API Spec §3.5/4.5` vs Phase 7 Brief)` --references--> `ConfigFacade`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.7_phase7.md → apps/backend/src/modules/config/facades/config.facade.ts
- `4. Verification` --references--> `WorkerAppModule`  [INFERRED]
  docs/governance/incidents/INCIDENTS_v1.0_dev_runtime.md → apps/backend/src/worker.module.ts
- `3. Phase 5 Exit Criteria Verification (All 6 Gates + Hygiene Passed — Exit Code 0)` --references--> `WorkerAppModule`  [INFERRED]
  docs/governance/PHASE_5_HANDOFF.md → apps/backend/src/worker.module.ts
- `3. Phase 6 Exit Criteria Verification (All Gates + Hygiene Passed — Exit Code 0)` --references--> `WorkerAppModule`  [INFERRED]
  docs/governance/PHASE_6_HANDOFF.md → apps/backend/src/worker.module.ts
- `3. Phase 7 Exit Criteria Verification (All Gates + Hygiene Passed — Exit Code 0)` --references--> `WorkerAppModule`  [INFERRED]
  docs/governance/PHASE_7_HANDOFF.md → apps/backend/src/worker.module.ts

## Import Cycles
- 2-file cycle: `apps/web/src/providers/app-providers.tsx -> apps/web/src/providers/workspace-context.tsx -> apps/web/src/providers/app-providers.tsx`
- 2-file cycle: `apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts -> apps/backend/src/core/infrastructure/s3/s3.module.ts -> apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/iam/iam.module.ts`
- 2-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`
- 2-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`
- 3-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 3-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 3-file cycle: `apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/iam/iam.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/intake/intake.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/config/config.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/config/config.module.ts`
- 3-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`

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

## Communities (146 total, 31 thin omitted)

### Community 0 - "AppShell"
Cohesion: 0.09
Nodes (37): ProjectAuditPage(), CHANGE_TYPE_FILTERS, ChangeRequestDetailPage(), coerceFieldValue(), crStatusBadgeClass(), formatValue(), ChangeRequestsListPage(), CR_STATUS_OPTIONS (+29 more)

### Community 1 - "Two-Phase Async Commit Worker (`CR_APPLY` / `CS_APPLY`)"
Cohesion: 0.20
Nodes (6): Baseline Conflicts Archive v1.4 (Phase 4), DatasetFacade (Exported Phase 2–4 Facade), IntakeFacade (Exported Phase 3–4 Facade), ReconciliationFacade (Exported Phase 4 Facade), Change Management Module (23 REST Endpoints), Phase 4 Handoff Report — Change Management

### Community 2 - "environment"
Cohesion: 0.09
Nodes (42): environment, API_PORT, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_NAME, BOOTSTRAP_ADMIN_PASSWORD, COOKIE_SECURE, CORS_ORIGIN, DATABASE_URL (+34 more)

### Community 3 - "Architecture & SRS Baseline"
Cohesion: 0.08
Nodes (39): core/infrastructure Shared Platform Layer, DMGW Dev Infrastructure & Verification Gates, AGENTS.md — DMGW Multi-Agent Swarm Operating Guide, audit Domain Module (AuditFacade), change-management Domain Module (ChangeManagementFacade), config Domain Module (ConfigFacade), dataset Domain Module (DatasetFacade), iam Domain Module (IamFacade) (+31 more)

### Community 4 - "HTTP Pipeline & Idempotency"
Cohesion: 0.05
Nodes (81): AuthenticatedActor, ZodValidationPipe, refreshTokens, userSystemRoles, BeginIdempotencyResult, hashRequestPayload(), IDEMPOTENT_META_KEY, IdempotentOptions (+73 more)

### Community 5 - "TransactionContext"
Cohesion: 0.06
Nodes (9): TransactionContext, reconciliationConflicts, PipelineFacade, ReconciliationFacade, Baseline Conflicts & Contract Decisions Requiring Approval, CONFLICT-33: Export Idempotency, Lifecycle/Failure S3 Cleanup Reason, `APPROVER` Download Permission & Audit Actions, CONFLICT-34: 90-Day Retention Cron Scope (`DATA_BATCH` vs `CHANGE_SET` Error Reports, Terminal Runs Guard & Audit Granularity), CONFLICT-35: Preliminary `AC-01` → `AC-26` Audit & 2 Minor Acceptance Test Coverage Gaps (`AC-12` & `AC-22`) (+1 more)

### Community 6 - "contracts.ts"
Cohesion: 0.04
Nodes (60): fetchWithAuth(), doFetch(), parseRawErrorResponse(), postJsonEnvelope(), SubmitChangeRequestResponse, AddChangeRequestItemsDto, AddChangeSetMembersRequestDto, ApiPaginatedResponse (+52 more)

### Community 7 - "API, DB & State Specs"
Cohesion: 0.09
Nodes (30): API Group 1: Authentication & Permission Catalog (6 Endpoints), API Group 2B: Dataset, DataSource, Validation Rules, Schema & DatasetVersion (18 Endpoints), Standard Error Envelope & Error Codes (API-1C), API Group 3: Data Intake, Reconciliation, Change Request & Change Set (33 Endpoints), 3-Scope Permission Catalog (51 Permissions), API Group 4: Pipeline DAG, Transformation, Runs/Draft, Lineage, Audit & Export (32 Endpoints), DMGW REST API Specification v1.0, API Group 2A: Users, Organizations, Projects, Config & Runtime Images (24 Endpoints) (+22 more)

### Community 8 - "api-client.ts"
Cohesion: 0.06
Nodes (48): WorkspaceOrganizationRef, batchBadgeClass(), BatchDetailPage(), formatBytes(), formatSourceScope(), NON_TERMINAL_STATUSES, RECONCILIATION_IN_FLIGHT, reconciliationBadgeClass() (+40 more)

### Community 9 - "devDependencies"
Cohesion: 0.11
Nodes (19): devDependencies, @nestjs/testing@^12.0.0, rimraf@^6.0.1, supertest@^7.1.0, tsx@^4.19.3, @types/cookie-parser@^1.4.8, @types/jest@^29.5.14, @types/node@^22.14.0 (+11 more)

### Community 10 - "@nestjs/common"
Cohesion: 0.06
Nodes (56): AppModule, AppEnv, booleanFromEnv, envSchema, getEnv(), loadEnv(), runMigrations(), seedDatabase() (+48 more)

### Community 11 - "ref_node_crypto"
Cohesion: 0.08
Nodes (28): BOOTSTRAP_ADMIN_CREDENTIALS, loginAsBootstrapAdmin(), loginViaUi(), redisGet(), startWorkerProcess(), waitForRedisHeartbeat(), devDependencies, @dmgw/shared@workspace:* (+20 more)

### Community 12 - "Root Workspace Tooling Manifest"
Cohesion: 0.05
Nodes (45): devDependencies, cross-env@^7.0.3, eslint@^9.24.0, eslint-config-prettier@^10.1.2, @eslint/js@^9.24.0, globals@^16.0.0, prettier@^3.5.3, rimraf@^6.0.1 (+37 more)

### Community 13 - "versioning.facade.ts"
Cohesion: 0.12
Nodes (35): auditEvents, bigintId, bigintIdentityPk, datasets, datasetSchemaVersions, dataSources, permissions, rolePermissions (+27 more)

### Community 14 - "Web App Package Manifest"
Cohesion: 0.06
Nodes (40): dependencies, @dmgw/shared@workspace:*, next@^15.3.2, react@^19.1.0, react-dom@^19.1.0, @tanstack/react-query@^5.74.0, zod@^3.24.2, devDependencies (+32 more)

### Community 15 - ".getUsersByIds"
Cohesion: 0.09
Nodes (6): DatasetsService, QueryDraftOutputRowsBodyInput, TransformationDraftService, ExportService, VersioningService, DatasetDto

### Community 17 - "Datasets REST Controller"
Cohesion: 0.12
Nodes (4): DatasetsController, createDatasetSchema, listDatasetsQuerySchema, updateDatasetSchema

### Community 18 - "services"
Cohesion: 0.07
Nodes (29): cpus, environment, mem_limit, DUCKDB_WORKER_MEMORY_LIMIT, NODE_OPTIONS, cpus, mem_limit, ports (+21 more)

### Community 21 - ".executeApply"
Cohesion: 0.17
Nodes (3): changeRequests, parseJsonValue(), summarizeValidationFindings()

### Community 22 - "reconciliation-worker.service.ts"
Cohesion: 0.07
Nodes (53): canonicalizeJson(), buildNormalizedFullRecord(), compareCrOrder(), CrRecordMutation, extractImportCrMutations(), extractManualCrMutations(), loadRowsIntoValidationTable(), ManualCrItemPatch (+45 more)

### Community 24 - "execution-lineage.service.ts"
Cohesion: 0.10
Nodes (21): executions, ExpandLineageBodyInput, assertLineageExpandGuards(), decodeLineageCursor(), encodeLineageCursor(), ExecutionLineageService, isVersionDeduplicated(), DatasetVersionMetadataRow (+13 more)

### Community 26 - "app.module.ts"
Cohesion: 0.28
Nodes (10): IDEMPOTENCY_TTL_RESOLVER, AuditModule, ChangeManagementModule, ConfigModule, DatasetModule, IamModule, IntakeModule, VersioningModule (+2 more)

### Community 27 - ".recordEvent"
Cohesion: 0.12
Nodes (11): ChangeRequestService, formatSqlTypedLiteral(), itemCompositeKey(), quoteSqlIdent(), quoteSqlLiteral(), isContainerExpired(), Phase 5 Graphify & Baseline Audit Summary, AuditEventDto (+3 more)

### Community 28 - "WorkspaceService"
Cohesion: 0.07
Nodes (11): AuditController, UsersService, WorkspaceService, AddMemberRequestDto, CreateProjectRequestDto, CreateUserRequestDto, OrganizationMemberDto, ProjectDto (+3 more)

### Community 30 - "environment"
Cohesion: 0.08
Nodes (24): environment, AUTH, BUILD, COMMIT, CONFIGS, CONTAINERS, DISTRIBUTION, EVENTS (+16 more)

### Community 32 - "PipelineController"
Cohesion: 0.09
Nodes (20): PipelineController, bigintId, expandLineageBodySchema, GetPipelineGraphQueryInput, getPipelineGraphQuerySchema, listExecutionsQuerySchema, ListPipelineVersionsQueryInput, listPipelineVersionsQuerySchema (+12 more)

### Community 33 - "AppError"
Cohesion: 0.10
Nodes (12): AppError, ListPipelinesQueryInput, PipelineGraphService, MutationContext, PipelineService, assertDependencyManifestAllowed(), assertExplicitInputVersionsMatchContract(), assertValidContracts() (+4 more)

### Community 34 - "Shared Package Manifest"
Cohesion: 0.10
Nodes (23): devDependencies, jest@^29.7.0, rimraf@^6.0.1, ts-jest@^29.2.5, @types/jest@^29.5.14, typescript@^5.8.2, exports, jest (+15 more)

### Community 35 - "versioning-query.helper.ts"
Cohesion: 0.06
Nodes (36): VersioningController, ListVersionsQueryInput, QueryVersionRowsBodyInput, buildSafeExportFileName(), escapeCsvField(), ExportSchemaSpec, serializeCellForCsv(), serializeCellForXlsx() (+28 more)

### Community 36 - "IntakeFacade"
Cohesion: 0.14
Nodes (4): IntakeService, DataBatchDto, DataBatchProfileDto, ValidationRunDto

### Community 37 - "domain-policy.guard.ts"
Cohesion: 0.16
Nodes (12): AntiSelfApprovalPolicy, DomainPolicy, DomainPolicyContext, DomainPolicyGuard, DraftPublishPolicy, DomainPolicyName, DomainPolicyRequirement, REQUIRE_DOMAIN_POLICY_KEY (+4 more)

### Community 38 - "Schemas & Validation Controller"
Cohesion: 0.11
Nodes (16): Idempotent(), SchemasController, bigintId, codeString, createDatasetSchemaSchema, createValidationRuleSchema, createValidationRuleVersionSchema, dataSourceStatusEnum (+8 more)

### Community 39 - "pipeline.dto.ts"
Cohesion: 0.09
Nodes (15): TransformationRunController, bigintId, createPipelineBodySchema, createTransformationVersionBodySchema, createTransformerNodeBodySchema, ExecTestTransformationBodyInput, execTestTransformationBodySchema, GetTransformationRunLogsQueryInput (+7 more)

### Community 40 - "dev-watch.mjs"
Cohesion: 0.14
Nodes (15): attachTscStream(), BACKEND_DIR, prefixStream(), requestedTargets, require, restartChain, restartTargets(), ROOT_DIR (+7 more)

### Community 42 - "transformation-run.service.ts"
Cohesion: 0.08
Nodes (39): DATABASE_URL_OVERRIDE, DbExecutor, DrizzleDb, TransactionClient, projectConfigs, runtimeImages, executionInputs, executionOutputs (+31 more)

### Community 43 - ".getProjectById"
Cohesion: 0.17
Nodes (4): SchemasService, DatasetSchemaVersionDto, ValidationRuleDto, ValidationRuleVersionDto

### Community 44 - "AuthController"
Cohesion: 0.08
Nodes (7): HealthController, Public(), AuthController, AuthService, hashToken(), parseExpiresInSeconds(), HealthResponseDto

### Community 46 - "useAuth"
Cohesion: 0.16
Nodes (15): nextConfig, LoginPage(), ExecutionDetailPage(), formatDateTime(), ExecutionsListContent(), formatDateTime(), ProjectExecutionsPage(), formatCellValue() (+7 more)

### Community 47 - "Data Sources REST Controller"
Cohesion: 0.12
Nodes (4): DataSourcesController, createDataSourceSchema, listDataSourcesQuerySchema, updateDataSourceSchema

### Community 48 - "transformation-draft.controller.ts"
Cohesion: 0.12
Nodes (11): TransformationDraftController, bigintId, draftOutputRowFilterOpSchema, ExecuteTransformationBodyInput, executeTransformationBodySchema, PublishDraftBodyInput, publishDraftBodySchema, queryDraftOutputRowsBodySchema (+3 more)

### Community 49 - "runner.py"
Cohesion: 0.14
Nodes (8): build_safe_builtins(), restricted_import(), safe_getattr(), check_ast(), flush_and_exit(), ImportGuardError, main(), OutputContractError

### Community 50 - "dataset.facade.ts"
Cohesion: 0.11
Nodes (23): schemaVersionValidationRules, validationRules, validationRuleVersions, dataBatchProfiles, VALID_DATA_TYPES, writeErrorReportCsv(), ColumnProfileStatDto, DatasetSchemaVersionSummaryDto (+15 more)

### Community 51 - "dependencies"
Cohesion: 0.10
Nodes (21): dependencies, bcryptjs@^3.0.2, bullmq@^5.50.0, cookie-parser@^1.4.7, dotenv@^16.4.7, drizzle-orm@^0.45.0, @duckdb/node-api@1.4.5-r.1, exceljs@^4.4.0 (+13 more)

### Community 52 - "backend/package.json"
Cohesion: 0.14
Nodes (13): @aws-sdk/client-s3@^3.900.0, @dmgw/shared@workspace:*, ioredis@^5.6.1, ts-jest@^29.2.5, @types/express@^5.0.1, @dmgw/shared, ts-jest, name (+5 more)

### Community 53 - "Backend NPM Scripts"
Cohesion: 0.14
Nodes (14): scripts, build, clean, db:migrate, db:seed, dev:api, dev:backend, dev:worker (+6 more)

### Community 54 - "environment"
Cohesion: 0.08
Nodes (24): environment, AUTH, BUILD, COMMIT, CONFIGS, CONTAINERS, DISTRIBUTION, EVENTS (+16 more)

### Community 55 - "[nodeId]/page.tsx"
Cohesion: 0.14
Nodes (13): ProjectDataSourcesPage(), SOURCE_TYPE_PRESETS, InputRow, isNonTerminalRunStatus(), NON_TERMINAL_RUN_STATUSES, OutputRow, runStatusBadgeClass(), TransformationWorkbenchPage() (+5 more)

### Community 56 - "ConfigService"
Cohesion: 0.19
Nodes (7): systemConfigs, ConfigService, CreateRuntimeImageRequestDto, PatchSystemConfigItemDto, RuntimeImageDto, SystemConfigDto, UpdateRuntimeImageRequestDto

### Community 57 - "nginx"
Cohesion: 0.10
Nodes (20): condition, api, web, cpus, depends_on, image, mem_limit, networks (+12 more)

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

### Community 62 - "ErrorAlert"
Cohesion: 0.21
Nodes (19): AdminSystemConfigPage(), formatVal(), parseTypedVal(), AdminRuntimeImagesPage(), AdminUsersPage(), OrganizationDashboardPage(), ProjectsListPage(), formatVal() (+11 more)

### Community 63 - "imports/page.tsx"
Cohesion: 0.38
Nodes (6): DatasetImportsPage(), FilterRowDraft, formatBytes(), NON_TERMINAL_STATUSES, ScopeModeOption, statusBadgeClass()

### Community 64 - "ReconciliationService"
Cohesion: 0.25
Nodes (3): ReconciliationService, ImportChangeRequestSummaryDto, ReconciliationDto

### Community 65 - "Backend TS Decorator Options"
Cohesion: 0.25
Nodes (8): compilerOptions, declaration, emitDecoratorMetadata, experimentalDecorators, module, moduleResolution, outDir, sourceMap

### Community 66 - "[reconciliationId]/page.tsx"
Cohesion: 0.39
Nodes (7): CLASSIFICATION_OPTIONS, classificationBadgeClass(), formatSourceScope(), formatValue(), IN_FLIGHT_STATUSES, ReconciliationResultPage(), statusBadgeClass()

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
Cohesion: 0.10
Nodes (13): PermissionGuard, ResolvedResourceScope, ResourceScopeRegistry, ResourceScopeResolverFn, REQUIRE_PERMISSION_KEY, ResourceScopeType, SecurityModule, INFO-26: Additive `ResourceScopeType` Union Values (`apps/backend/src/core/security/security.decorators.ts`) (+5 more)

### Community 71 - "ExecutionLineageController"
Cohesion: 0.18
Nodes (4): ExecutionLineageController, ListExecutionsQueryInput, ListTransformerExecutionsQueryInput, ExecutionDto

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

### Community 76 - "minio"
Cohesion: 0.12
Nodes (18): MINIO_ROOT_PASSWORD, MINIO_ROOT_USER, S3_BUCKET, command, cpus, environment, image, entrypoint (+10 more)

### Community 78 - "DatabaseService"
Cohesion: 0.04
Nodes (40): JsonLoggerService, DatabaseService, DuckDbEphemeralFactory, DuckDbHttpfsService, IdempotencyService, RedisService, ArtifactCleanupService, S3Service (+32 more)

### Community 79 - "postgres"
Cohesion: 0.17
Nodes (11): container_name, image, ports, restart, volumes, services, postgres, volumes (+3 more)

### Community 80 - "Postgres Compose Environment"
Cohesion: 0.53
Nodes (6): POSTGRES_DB, POSTGRES_PASSWORD, POSTGRES_USER, TZ, environment, environment

### Community 81 - "OffsetPaginationMeta"
Cohesion: 0.19
Nodes (13): escapeLikePattern(), isPlainObject(), parseJsonSafe(), escapeLikePattern(), parseJsonSafe(), quoteSqlLiteral(), ChangeRequestItemsPageResponse, ReconciliationItemsPageResponse (+5 more)

### Community 82 - "PNPM Workspace Config"
Cohesion: 0.33
Nodes (5): allowBuilds, esbuild, msgpackr-extract, @scarf/scarf, packages

### Community 84 - "services"
Cohesion: 0.12
Nodes (16): driver, driver, internal, driver, internal, networks, dmgw-edge, dmgw-internal (+8 more)

### Community 85 - "PipelineModule"
Cohesion: 0.20
Nodes (6): PipelineModule, Baseline Conflicts & Protected Core Amendments — v1.6 (Phase 6), INFO-22: Infrastructure & Env Config Additions, INFO-23: Sandbox Infrastructure Implementation & Default Runtime Image Seed, INFO-25: Additive Shared Contracts & Circular DI Prevention (`graphify`-Verified), Protected Core File Amendments (APPROVED — 2026-12-20)

### Community 86 - "audit-history-view.tsx"
Cohesion: 0.24
Nodes (10): AdminAuditPage(), AuditHistoryInner(), handleApply(), pushFilters(), AuditHistoryView(), AuditHistoryViewProps, FilterState, formatDateTime() (+2 more)

### Community 87 - "depends_on"
Cohesion: 0.15
Nodes (17): depends_on, docker-socket-proxy, migrate, minio, minio-init, postgres, redis, condition (+9 more)

### Community 88 - "options"
Cohesion: 0.22
Nodes (16): logging, logging, driver, options, logging, logging, logging, logging (+8 more)

### Community 89 - "[versionId]/page.tsx"
Cohesion: 0.22
Nodes (8): coerceScalar(), DatasetVersionDetailPage(), buildDraftFilter(), handleAddFilter(), FILTER_OPS, formatCellValue(), formatDateTime(), summaryNumber()

### Community 90 - "change-request.service.ts"
Cohesion: 0.08
Nodes (49): approvals, changeRequestItems, changeSetMembers, changeSets, crDeleteDecisions, OPEN_CR_STATUSES, OPEN_CS_STATUSES, OpenCompetingProposal (+41 more)

### Community 91 - "lineage/[versionId]/page.tsx"
Cohesion: 0.43
Nodes (7): DatasetVersionLineagePage(), ExecutionPill(), LineageViewerContent(), handleExpand(), renderNodeBranch(), toggleCollapse(), OriginStopPill()

### Community 92 - "DockerSandboxRunner"
Cohesion: 0.07
Nodes (24): resetEnvCache(), DockerCreateContainerPayload, DockerHttpResponse, DockerSandboxRunner, enqueue(), flushLines(), demuxDockerLogStream(), toDockerBindPath() (+16 more)

### Community 94 - "Phase 0 Handoff Report — System Backbone"
Cohesion: 0.17
Nodes (8): Baseline Conflicts Archive v1.0 (Phase 0), Baseline 53-Table PostgreSQL & Drizzle Schema, Phase 0 Core Modules (`iam`, `workspace`, `config`, `audit`), Phase 0 Handoff Report — System Backbone, SandboxRunnerPort Boundary (Deferred to Phase 6), @dmgw/shared Contracts Package, Next.js Web Auth Shell & Single-Flight Silent Refresh, Foundation Admin, Workspace & Schema UI (Screens 2, 3, 4, 6, 7)

### Community 95 - "Hướng dẫn Triển khai & Vận hành Production DMGW (Ubuntu 64 GB chung GitLab Omnibus)"
Cohesion: 0.12
Nodes (15): 1. Phân bổ Tài nguyên & Quy hoạch Cổng (Chung sống với GitLab Omnibus), 2. Chuẩn bị Máy chủ Ubuntu (Thực hiện 1 lần), 3. Cấu hình `.env.prod` & Chứng chỉ TLS, 4. Build Image & Khởi chạy Lần đầu (Bootstrap), 5. Backup & Restore, 6. Nâng cấp Phiên bản & Rollback, 7. Mục chờ ghép CI/CD (GitLab Runner & Registry — Bước tiếp theo), Chọn 1 trong 2 phương án TLS: (+7 more)

### Community 96 - "api"
Cohesion: 0.16
Nodes (14): build, command, cpus, image, mem_limit, networks, restart, NEXT_PUBLIC_API_BASE_URL (+6 more)

### Community 97 - "migrate"
Cohesion: 0.14
Nodes (14): disable, command, healthcheck, image, networks, restart, command, healthcheck (+6 more)

### Community 98 - "Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)"
Cohesion: 0.16
Nodes (13): Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`), Baseline Conflicts & Protected Core Amendments — v1.5 (Phase 5), CONFLICT-20: Exact Filter / Projection / Sort Contract for `POST /api/v1/versions/:versionId/rows/query` (`API-2B`), CONFLICT-21: `GET /api/v1/versions/:versionId/changes` — Metadata & Provenance Summary vs Synchronous Parquet-to-Parquet Diff, CONFLICT-22: Audit Query Parameters, Single-Event Detail Endpoint & Scope-Aware UI Routes, CONFLICT-23: `AC-26` Dynamic `idempotency.ttl_hours` DI Fix & `IDEMPOTENCY_CLEANUP_JOB` Placement (Phase 5 vs Phase 8), Conflicts & Decisions Requiring Human Approval, Audit REST API & Idempotency Maintenance (`modules/audit` & `core/infrastructure/idempotency`) (+5 more)

### Community 99 - "x-backend-common-env"
Cohesion: 0.14
Nodes (14): x-backend-common-env, DATABASE_URL, JWT_ACCESS_SECRET, NODE_ENV, REDIS_HOST, REDIS_PASSWORD, REDIS_PORT, S3_ACCESS_KEY (+6 more)

### Community 100 - "docker-socket-proxy"
Cohesion: 0.33
Nodes (6): container_name, image, ports, restart, volumes, docker-socket-proxy

### Community 101 - "dev.mjs"
Cohesion: 0.21
Nodes (13): args, downOnExit, ensureEnvFiles(), killTree(), main(), prefixStream(), REQUIRED_CONTAINERS, ROOT (+5 more)

### Community 102 - "INCIDENTS.md"
Cohesion: 0.29
Nodes (6): Governance Protocol, Incident Entry Template, Project Incidents & Technical Events Log (Master Index), Resolved Incident Summaries, v1.0 — Local Dev Runtime (`2026-12-21`), Versioned Incident Archive Index

### Community 103 - "1. Observed Symptoms"
Cohesion: 0.22
Nodes (3): HttpExceptionFilter, JwtAuthGuard, 1. Observed Symptoms

### Community 105 - "INCIDENT-01: `tsx watch` (`esbuild`) Omits `emitDecoratorMetadata`, Crashing NestJS DI Bootstrap on `dev:api` & `dev:worker`"
Cohesion: 0.29
Nodes (6): 2. Root Cause Analysis, 3. Evaluated Options & Approved Resolution, 4. Verification, 5. Prevention Guardrails, INCIDENT-01: `tsx watch` (`esbuild`) Omits `emitDecoratorMetadata`, Crashing NestJS DI Bootstrap on `dev:api` & `dev:worker`, Project Incident & Runtime Event Log (`v1.0` — Dev Runtime)

### Community 108 - "pipeline-output-materializer.helper.ts"
Cohesion: 0.08
Nodes (24): buildVarcharCastExpr(), computeFileSha256(), extractExecTestPreview(), loadParquetIntoRawBatchTable(), materializeCanonicalParquet(), normalizeJsonValue(), quoteIdent(), quoteLiteral() (+16 more)

### Community 110 - "contracts.spec.ts"
Cohesion: 0.06
Nodes (53): DraftOutputRowsPageResponse, idempotencyHeader(), UpdatePipelineLayoutResponseDto, CONFLICT-29: Pipeline DAG `PUT /graph` & `PATCH /layout` Payload Contract, Edge Rules & `EXECUTE` Preconditions, INFO-27: Additive `@dmgw/shared` Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`), ARTIFACT_CLEANUP_SWEEP_JOB, CancelTransformationRunResponseDto, CR_APPLY_JOB (+45 more)

### Community 111 - "app-providers.tsx"
Cohesion: 0.24
Nodes (9): metadata, RootLayout(), dmgwApi, AppProviders(), AuthContext, AuthContextValue, WorkspaceProvider(), AuthMeResponseDto (+1 more)

### Community 114 - "PipelineNodeType"
Cohesion: 0.29
Nodes (10): detectCycleInDirectedGraph(), NormalizedPipelineEdge, validatePipelineGraphStructure(), EditableEdge, EditableNode, PipelineGraphEdgeDto, SavePipelineGraphEdgeInputDto, SavePipelineGraphNodeInputDto (+2 more)

### Community 115 - "sandbox-build.mjs"
Cohesion: 0.33
Nodes (3): build, inspect, ROOT

### Community 118 - ".createVersion"
Cohesion: 0.14
Nodes (3): TransformationController, CreateTransformationVersionBodyInput, ListTransformationVersionsQueryInput

### Community 120 - "INFO-31: Additive Shared Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)"
Cohesion: 0.20
Nodes (17): VersionRowsPageResponse, CONFLICT-32: Delivery Metadata Contract (`SRS §12.2` / `AC-25` vs `deliveries` DDL & API Spec §3.5) + XLSX/CSV Metadata Embedding, INFO-31: Additive Shared Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`), A. Shared Contracts & Protected Core Amendments (`Wave 1`), CreateExportRequestDto, DatasetVersionDetailDto, DatasetVersionDto, DeliveryArtifactDto (+9 more)

### Community 121 - "Baseline Conflicts Archive v1.1 (Phase 1)"
Cohesion: 0.26
Nodes (3): Baseline Conflicts Archive v1.1 (Phase 1), Dataset Module (16 REST Endpoints), Phase 1 Handoff Report — Foundation Completion

### Community 122 - "Baseline Conflicts & Human-in-the-Loop Escalation Log (Master Index)"
Cohesion: 0.21
Nodes (3): DMGW Architecture Rules & Swarm Governance, Baseline Conflicts & Human-in-the-Loop Escalation Log (Master Index), Local Docker Dev Infrastructure (`docker-compose.dev.yml`)

### Community 123 - "schemas/page.tsx"
Cohesion: 0.22
Nodes (8): DATA_TYPES, DatasetSchemasPage(), EditableFieldRow, emptyFieldRow(), parseRuleConfigJson(), RULE_TYPES, SEVERITIES, ActivateDatasetSchemaResponseDto

### Community 124 - "ChangeRequestSourceType"
Cohesion: 0.50
Nodes (4): RawCrProvenance, DatasetVersionChangeRequestProvenanceDto, MissingEligibleChangeRequestDto, ChangeRequestSourceType

### Community 125 - "healthcheck"
Cohesion: 0.55
Nodes (11): healthcheck, interval, retries, start_period, test, timeout, healthcheck, healthcheck (+3 more)

### Community 126 - "conflicts/page.tsx"
Cohesion: 0.36
Nodes (8): ConflictCard(), applyQuickPick(), ConflictCardProps, formatBusinessKey(), formatDisplayValue(), formatInputValue(), ReconciliationConflictsPage(), ReconciliationConflictDto

### Community 127 - "Baseline Conflicts Archive v1.2 (Phase 2)"
Cohesion: 0.31
Nodes (4): Baseline Conflicts Archive v1.2 (Phase 2), Intake Module (5 REST Endpoints), Phase 2 Handoff Report — Data Intake, Reusable Live Worker E2E Fixture (`worker.fixture.ts`)

### Community 128 - "postgres"
Cohesion: 0.25
Nodes (8): command, cpus, image, mem_limit, networks, restart, volumes, postgres

### Community 129 - "redis"
Cohesion: 0.25
Nodes (8): command, cpus, image, mem_limit, networks, restart, volumes, redis

### Community 130 - "worker"
Cohesion: 0.25
Nodes (8): worker, command, cpus, image, mem_limit, networks, restart, volumes

### Community 131 - "Baseline Conflicts Archive v1.3 (Phase 3)"
Cohesion: 0.32
Nodes (6): Baseline Conflicts Archive v1.3 (Phase 3), Data Intake & Batch Profiling UI (Screens 8–9), Reconciliation Module (7 REST Endpoints), Reconciliation Diff & Conflict Resolution UI (Screens 9–11), Phase 3 Handoff Report — Reconciliation, Change Request & Change Set Governance UI (Screens 12–13)

### Community 132 - "intake.dto.ts"
Cohesion: 0.29
Nodes (6): bigintId, dataBatchStatusEnum, importModeEnum, scalarValue, sourceScopeSchema, uploadImportBodySchema

### Community 133 - "docker-socket-proxy"
Cohesion: 0.29
Nodes (7): cpus, image, mem_limit, networks, restart, volumes, docker-socket-proxy

### Community 134 - "Phase 5 Handoff Report — Versioning & Audit Ready for Phase 6 Swarm"
Cohesion: 0.29
Nodes (6): 1. Phase 5 Deliverables Tree (Added & Updated Files), 2. Backend API, Worker & AC-24/AC-26 Summary, 3. Phase 5 Exit Criteria Verification (All 6 Gates + Hygiene Passed — Exit Code 0), 4. `graphify` Knowledge Graph Reference for Phases 6–8, Phase 5 Handoff Report — Versioning & Audit Ready for Phase 6 Swarm, Versioning REST API (`modules/versioning` — 4 Immutable Read-Only Endpoints per API Spec §3.3)

### Community 135 - "1. Phase 8 Deliverables Summary"
Cohesion: 0.29
Nodes (7): 1. Phase 8 Deliverables Summary, 3. Knowledge Graph (`graphify`) Final Sync, 4. MVP Completion & Local Operations Quickstart, B. Backend API — Export & Delivery in `versioning` Module (`Wave 2A`), D. Frontend — SRS Screen 21 Export & Delivery (`Wave 3A`), DMGW Phase 8 & Final MVP Handoff (`Export & Delivery, 90-Day Retention Cron & Final Acceptance`), E. Integration, E2E & Acceptance Tests (`Waves 3B & 4`)

## Knowledge Gaps
- **5 isolated node(s):** `RFC-4180`, `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)`, `MVP In-Scope & Out-of-Scope Boundaries`, `3-Scope Permission Catalog (51 Permissions)`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 955 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **31 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `AppError` connect `AppError` to `HTTP Pipeline & Idempotency`, `TransactionContext`, `@nestjs/common`, `versioning.facade.ts`, `.getUsersByIds`, `execution-lineage.service.ts`, `.recordEvent`, `WorkspaceService`, `Change Set Service & Locks`, `PipelineController`, `versioning-query.helper.ts`, `IntakeFacade`, `domain-policy.guard.ts`, `pipeline.dto.ts`, `transformation-run.service.ts`, `.getProjectById`, `AuthController`, `dataset.facade.ts`, `ConfigService`, `ReconciliationService`, `permission.guard.ts`, `ExecutionLineageController`, `OffsetPaginationMeta`, `change-request.service.ts`, `PipelineNodeType`?**
  _High betweenness centrality (0.062) - this node is a cross-community bridge._
- **Are the 4 inferred relationships involving `TransactionContext` (e.g. with `Phase 5 Graphify & Baseline Audit Summary` and `CONFLICT-33: Export Idempotency, Lifecycle/Failure S3 Cleanup Reason, `APPROVER` Download Permission & Audit Actions`) actually correct?**
  _`TransactionContext` has 4 INFERRED edges - model-reasoned connections that need verification._
- **What connects `RFC-4180`, `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)` to the rest of the system?**
  _5 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `AppShell` be split into smaller, more focused modules?**
  _Cohesion score 0.08784313725490196 - nodes in this community are weakly interconnected._
- **Why does `RequestWithContext` connect `Change Requests REST Controller` to `HTTP Pipeline & Idempotency`, `Datasets REST Controller`, `ConfigController`, `Data Intake REST Controller`, `Change Sets REST Controller`, `.recordEvent`, `WorkspaceService`, `Change Set Service & Locks`, `reconciliation.controller.ts`, `PipelineController`, `domain-policy.guard.ts`, `Schemas & Validation Controller`, `pipeline.dto.ts`, `Organizations REST Controller`, `AuthController`, `Projects REST Controller`, `Data Sources REST Controller`, `transformation-draft.controller.ts`, `permission.guard.ts`, `change-request.service.ts`, `ExportController`, `UsersController`, `.createVersion`?**
  _High betweenness centrality (0.061) - this node is a cross-community bridge._
- **Should `environment` be split into smaller, more focused modules?**
  _Cohesion score 0.08826945412311266 - nodes in this community are weakly interconnected._
- **Why does `RequirePermission()` connect `Change Sets REST Controller` to `HTTP Pipeline & Idempotency`, `Datasets REST Controller`, `Change Requests REST Controller`, `ConfigController`, `Data Intake REST Controller`, `execution-lineage.service.ts`, `reconciliation.controller.ts`, `PipelineController`, `versioning-query.helper.ts`, `Schemas & Validation Controller`, `pipeline.dto.ts`, `Organizations REST Controller`, `Projects REST Controller`, `Data Sources REST Controller`, `transformation-draft.controller.ts`, `ExecutionLineageController`, `ExportController`, `UsersController`, `.createVersion`?**
  _High betweenness centrality (0.049) - this node is a cross-community bridge._