# Graph Report - DMGW  (2026-12-21)

## Corpus Check
- 282 files · ~279,613 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 29 file(s) not represented in the graph (top: (none) 29)

## Summary
- 3185 nodes · 11110 edges · 131 communities (105 shown, 26 thin omitted)
- Extraction: 90% EXTRACTED · 10% INFERRED · 0% AMBIGUOUS · INFERRED: 1063 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `6e9e08a2`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- AppShell
- Governance Rules & Conflicts
- DatabaseService
- Architecture & SRS Baseline
- HTTP Pipeline & Idempotency
- TransactionContext
- contracts.ts
- API, DB & State Specs
- api-client.ts
- DatasetVersionStatus
- Environment Config & Migrations
- ref_node_crypto
- Root Workspace Tooling Manifest
- dataset.facade.ts
- Web App Package Manifest
- .getUsersByIds
- worker.module.ts
- Datasets REST Controller
- .getUserById
- Change Requests REST Controller
- ConfigController
- .executeApply
- change-merge-engine.ts
- Data Intake REST Controller
- execution-lineage.service.ts
- Change Sets REST Controller
- app.module.ts
- ChangeRequestService
- WorkspaceService
- Change Set Service & Locks
- environment
- reconciliation.controller.ts
- PipelineController
- .recordEvent
- Shared Package Manifest
- export.service.ts
- IntakeFacade
- domain-policy.guard.ts
- Schemas & Validation Controller
- pipeline.dto.ts
- Organizations REST Controller
- transformation-run.service.ts
- change-requests-apply.int-spec.ts
- Auth REST Controller
- Projects REST Controller
- [nodeId]/page.tsx
- Data Sources REST Controller
- .publishDraft
- runner.py
- enums.ts
- backend/package.json
- pipeline-dag-lineage.int-spec.ts
- Backend NPM Scripts
- pipeline-output-materializer.helper.ts
- intake-validator.ts
- ValidationSeverity
- versioning.controller.ts
- Backend TypeScript Config
- Base TypeScript Compiler Options
- Workspace TypeScript Configs
- Web TypeScript Compiler Options
- app-shell.tsx
- [batchId]/page.tsx
- ReconciliationFacade
- Backend TS Decorator Options
- conflicts/page.tsx
- MinIO Init Compose Service
- Docker Compose Healthchecks
- Shared TS Declaration Options
- permission.guard.ts
- next
- MinIO Compose Service
- Postgres Test Compose Service
- Redis Compose Service
- E2E TypeScript Config
- versioning-query.helper.ts
- Idempotency Integration Test Stub
- VersioningFacade
- postgres
- Postgres Compose Environment
- pipeline-api.ts
- PNPM Workspace Config
- IdempotencyService
- sandbox-reaper.service.ts
- .createVersion
- audit-history-view.tsx
- JsonLoggerService
- pipeline.controller.ts
- [versionId]/page.tsx
- change-request.service.ts
- lineage/[versionId]/page.tsx
- INFO-24: Security Scope Union & Controller-Free Worker Wiring
- ReconciliationModule
- change-management-worker.service.ts
- intake.service.ts
- change-management-api.ts
- reconciliation.service.ts
- DuckDbHttpfsService
- ReconciliationClassification
- docker-socket-proxy
- dev.mjs
- schemas/page.tsx
- HttpExceptionFilter
- transform.interceptor.ts
- iam.facade.ts
- CorrelationIdMiddleware
- DatabaseModule
- PipelineWorkerService
- QueueProducerModule
- INFO-27: Additive `@dmgw/shared` Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)
- e2e/package.json
- ExportController
- UsersController
- EntityStatus
- worker.fixture.ts
- S3Service
- dataset.dto.ts
- PipelineService
- PipelineGraphService
- INFO-31: Additive Shared Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)
- AuthService
- loadRowsIntoValidationTable
- PipelineGraphPage
- ChangeRequestSourceType
- .lookupBaseRecordsByBusinessKeys
- .listDataSources
- IntakeModule
- IdempotencyModule
- CONFLICT-29: Pipeline DAG `PUT /graph` & `PATCH /layout` Payload Contract, Edge Rules & `EXECUTE` Preconditions
- DatasetSchemaVersionSummaryDto

## God Nodes (most connected - your core abstractions)
1. `AppError` - 177 edges
2. `TransactionContext` - 134 edges
3. `RequirePermission()` - 129 edges
4. `@nestjs/common` - 121 edges
5. `DatabaseService` - 104 edges
6. `RequestWithContext` - 98 edges
7. `DatasetFacade` - 88 edges
8. `AppShell()` - 70 edges
9. `getEnv()` - 68 edges
10. `WorkspaceFacade` - 65 edges

## Surprising Connections (you probably didn't know these)
- `3. Phase 5 Exit Criteria Verification (All 6 Gates + Hygiene Passed — Exit Code 0)` --references--> `WorkerAppModule`  [INFERRED]
  docs/governance/PHASE_5_HANDOFF.md → apps/backend/src/worker.module.ts
- `3. Phase 7 Exit Criteria Verification (All Gates + Hygiene Passed — Exit Code 0)` --references--> `WorkerAppModule`  [INFERRED]
  docs/governance/PHASE_7_HANDOFF.md → apps/backend/src/worker.module.ts
- `CONFLICT-31: Execution History Flat List & Lazy Lineage Endpoints / Direction Support (`API Spec §3.5/4.5` vs Phase 7 Brief)` --references--> `ConfigFacade`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.7_phase7.md → apps/backend/src/modules/config/facades/config.facade.ts
- `CONFLICT-26: Windows Native Worker <-> Docker Desktop (`docker-socket-proxy`) Bind Mount Path Architecture` --references--> `toDockerBindPath()`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.6_phase6.md → apps/backend/src/core/infrastructure/sandbox/sandbox-path.helper.ts
- `Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)` --references--> `ResourceScopeType`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.5_phase5.md → apps/backend/src/core/security/security.decorators.ts

## Import Cycles
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`
- 2-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`
- 2-file cycle: `apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts -> apps/backend/src/core/infrastructure/s3/s3.module.ts -> apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts`
- 2-file cycle: `apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/iam/iam.module.ts`
- 2-file cycle: `apps/web/src/providers/app-providers.tsx -> apps/web/src/providers/workspace-context.tsx -> apps/web/src/providers/app-providers.tsx`
- 3-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 3-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 3-file cycle: `apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/iam/iam.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/intake/intake.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/config/config.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/config/config.module.ts`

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

## Communities (131 total, 26 thin omitted)

### Community 0 - "AppShell"
Cohesion: 0.11
Nodes (35): AdminSystemConfigPage(), formatVal(), parseTypedVal(), AdminRuntimeImagesPage(), AdminUsersPage(), OrganizationDashboardPage(), ProjectsListPage(), ProjectDataSourcesPage() (+27 more)

### Community 1 - "Governance Rules & Conflicts"
Cohesion: 0.05
Nodes (33): DMGW Architecture Rules & Swarm Governance, Baseline Conflicts Archive v1.0 (Phase 0), Baseline Conflicts Archive v1.1 (Phase 1), Baseline Conflicts Archive v1.2 (Phase 2), Baseline Conflicts Archive v1.3 (Phase 3), Baseline Conflicts Archive v1.4 (Phase 4), Additive Protected Core & Facade Amendments Requiring Approval (`INFO-30` .. `INFO-33`), INFO-33: Additive Cross-Module Facade Methods (Strict Service Facade Compliance) (+25 more)

### Community 2 - "DatabaseService"
Cohesion: 0.06
Nodes (33): DATABASE_URL_OVERRIDE, DatabaseService, DbExecutor, DrizzleDb, TransactionClient, auditEvents, projectConfigs, runtimeImages (+25 more)

### Community 3 - "Architecture & SRS Baseline"
Cohesion: 0.08
Nodes (39): core/infrastructure Shared Platform Layer, DMGW Dev Infrastructure & Verification Gates, AGENTS.md — DMGW Multi-Agent Swarm Operating Guide, audit Domain Module (AuditFacade), change-management Domain Module (ChangeManagementFacade), config Domain Module (ConfigFacade), dataset Domain Module (DatasetFacade), iam Domain Module (IamFacade) (+31 more)

### Community 4 - "HTTP Pipeline & Idempotency"
Cohesion: 0.09
Nodes (48): AuthenticatedActor, RequestWithContext, ZodValidationPipe, BeginIdempotencyResult, hashRequestPayload(), Idempotent(), IDEMPOTENT_META_KEY, IdempotentOptions (+40 more)

### Community 5 - "TransactionContext"
Cohesion: 0.06
Nodes (9): TransactionContext, DatasetFacade, PipelineFacade, assertExplicitInputVersionsMatchContract(), Baseline Conflicts & Contract Decisions Requiring Approval, CONFLICT-33: Export Idempotency, Lifecycle/Failure S3 Cleanup Reason, `APPROVER` Download Permission & Audit Actions, CONFLICT-34: 90-Day Retention Cron Scope (`DATA_BATCH` vs `CHANGE_SET` Error Reports, Terminal Runs Guard & Audit Granularity), CONFLICT-35: Preliminary `AC-01` → `AC-26` Audit & 2 Minor Acceptance Test Coverage Gaps (`AC-12` & `AC-22`) (+1 more)

### Community 6 - "contracts.ts"
Cohesion: 0.02
Nodes (84): ApiPaginatedResponse, ARTIFACT_CLEANUP_SWEEP_JOB, AsyncAcceptedPayload, AuditEventListQueryDto, BigIntId, CancelTransformationRunResponseDto, CR_APPLY_JOB, CreateDatasetRequestDto (+76 more)

### Community 7 - "API, DB & State Specs"
Cohesion: 0.09
Nodes (30): API Group 1: Authentication & Permission Catalog (6 Endpoints), API Group 2B: Dataset, DataSource, Validation Rules, Schema & DatasetVersion (18 Endpoints), Standard Error Envelope & Error Codes (API-1C), API Group 3: Data Intake, Reconciliation, Change Request & Change Set (33 Endpoints), 3-Scope Permission Catalog (51 Permissions), API Group 4: Pipeline DAG, Transformation, Runs/Draft, Lineage, Audit & Export (32 Endpoints), DMGW REST API Specification v1.0, API Group 2A: Users, Organizations, Projects, Config & Runtime Images (24 Endpoints) (+22 more)

### Community 8 - "api-client.ts"
Cohesion: 0.08
Nodes (37): metadata, RootLayout(), LoginPage(), ApiClientError, apiRequest(), ApiRequestOptions, apiRequestWithMeta(), dmgwApi (+29 more)

### Community 9 - "DatasetVersionStatus"
Cohesion: 0.22
Nodes (10): DatasetVersionChangesDto, DatasetVersionProvenanceDto, DatasetVersionSummaryDto, ExecutionInputDto, ExecutionOutputDto, LineageNodeDto, LineageSourceProvenanceDto, TransformationDraftInputDto (+2 more)

### Community 10 - "Environment Config & Migrations"
Cohesion: 0.13
Nodes (29): AppEnv, booleanFromEnv, envSchema, getEnv(), loadEnv(), runMigrations(), seedDatabase(), SeedOptions (+21 more)

### Community 11 - "ref_node_crypto"
Cohesion: 0.19
Nodes (6): BOOTSTRAP_ADMIN_CREDENTIALS, loginAsBootstrapAdmin(), loginViaUi(), apiJson(), createDatasetWithActiveSchema(), @playwright/test

### Community 12 - "Root Workspace Tooling Manifest"
Cohesion: 0.05
Nodes (45): devDependencies, cross-env@^7.0.3, eslint@^9.24.0, eslint-config-prettier@^10.1.2, @eslint/js@^9.24.0, globals@^16.0.0, prettier@^3.5.3, rimraf@^6.0.1 (+37 more)

### Community 13 - "dataset.facade.ts"
Cohesion: 0.19
Nodes (18): bigintId, bigintIdentityPk, datasets, datasetSchemaVersions, dataSources, schemaVersionValidationRules, validationRules, validationRuleVersions (+10 more)

### Community 14 - "Web App Package Manifest"
Cohesion: 0.06
Nodes (40): dependencies, @dmgw/shared@workspace:*, next@^15.3.2, react@^19.1.0, react-dom@^19.1.0, @tanstack/react-query@^5.74.0, zod@^3.24.2, devDependencies (+32 more)

### Community 15 - ".getUsersByIds"
Cohesion: 0.13
Nodes (5): TransformationDraftService, ExportService, VersioningService, DatasetVersionDetailDto, DatasetVersionDto

### Community 16 - "worker.module.ts"
Cohesion: 0.05
Nodes (30): ioredis@^5.6.1, DuckDbModule, buildBullMqConnectionOptions(), RedisModule, S3Module, toDockerBindPath(), ZombieLockRescueService, SandboxReaperService (+22 more)

### Community 17 - "Datasets REST Controller"
Cohesion: 0.12
Nodes (4): DatasetsController, createDatasetSchema, listDatasetsQuerySchema, updateDatasetSchema

### Community 18 - ".getUserById"
Cohesion: 0.16
Nodes (8): UsersService, AddMemberRequestDto, CreateUserRequestDto, OrganizationMemberDto, ProjectMemberDto, UpdateMemberRequestDto, UserSummaryDto, MemberStatus

### Community 19 - "Change Requests REST Controller"
Cohesion: 0.11
Nodes (12): ChangeRequestsController, addChangeRequestItemsBodySchema, addChangeSetMembersBodySchema, bigintId, createChangeRequestBodySchema, createChangeSetBodySchema, decideDeleteCandidatesBodySchema, listChangeRequestsQuerySchema (+4 more)

### Community 20 - "ConfigController"
Cohesion: 0.11
Nodes (6): ConfigController, ConfigService, CreateRuntimeImageRequestDto, EffectiveProjectConfigDto, RuntimeImageDto, SystemConfigDto

### Community 21 - ".executeApply"
Cohesion: 0.18
Nodes (3): escapeSqlLiteral(), ChangeManagementWorkerService, summarizeValidationFindings()

### Community 22 - "change-merge-engine.ts"
Cohesion: 0.15
Nodes (20): canonicalizeJson(), buildNormalizedFullRecord(), compareCrOrder(), CrRecordMutation, extractImportCrMutations(), extractManualCrMutations(), ManualCrItemPatch, matchesExistingProposedField() (+12 more)

### Community 23 - "Data Intake REST Controller"
Cohesion: 0.13
Nodes (3): RequirePermission(), IntakeController, listImportsQuerySchema

### Community 24 - "execution-lineage.service.ts"
Cohesion: 0.09
Nodes (9): ExecutionLineageController, ListExecutionsQueryInput, ListTransformerExecutionsQueryInput, assertLineageExpandGuards(), decodeLineageCursor(), encodeLineageCursor(), ExecutionLineageService, isVersionDeduplicated() (+1 more)

### Community 26 - "app.module.ts"
Cohesion: 0.28
Nodes (10): IDEMPOTENCY_TTL_RESOLVER, AuditModule, ChangeManagementModule, ConfigModule, DatasetModule, IamModule, PipelineModule, VersioningModule (+2 more)

### Community 27 - "ChangeRequestService"
Cohesion: 0.20
Nodes (6): reconciliations, ChangeRequestService, itemCompositeKey(), ChangeRequestDto, ManualChangeRequestItemDto, UpsertManualCrItemDto

### Community 28 - "WorkspaceService"
Cohesion: 0.11
Nodes (7): AuditController, WorkspaceService, WorkspaceContextValue, AuditEventDto, CreateOrganizationRequestDto, OrganizationDto, ProjectDto

### Community 30 - "environment"
Cohesion: 0.08
Nodes (24): environment, AUTH, BUILD, COMMIT, CONFIGS, CONTAINERS, DISTRIBUTION, EVENTS (+16 more)

### Community 31 - "reconciliation.controller.ts"
Cohesion: 0.15
Nodes (6): ReconciliationController, bigintId, listConflictsQuerySchema, listReconciliationsQuerySchema, queryReconciliationItemsBodySchema, resolveConflictsBodySchema

### Community 33 - ".recordEvent"
Cohesion: 0.12
Nodes (7): AppError, DatasetsService, SchemasService, isContainerExpired(), DatasetDto, ValidationRuleDto, ValidationRuleVersionDto

### Community 34 - "Shared Package Manifest"
Cohesion: 0.10
Nodes (23): devDependencies, jest@^29.7.0, rimraf@^6.0.1, ts-jest@^29.2.5, @types/jest@^29.5.14, typescript@^5.8.2, exports, jest (+15 more)

### Community 35 - "export.service.ts"
Cohesion: 0.11
Nodes (22): deliveries, deliveryArtifacts, CreateExportBodyInput, createExportBodySchema, ListExportsQueryInput, listExportsQuerySchema, buildSafeExportFileName(), DeliveryFileMetadata (+14 more)

### Community 37 - "domain-policy.guard.ts"
Cohesion: 0.12
Nodes (11): AntiSelfApprovalPolicy, DomainPolicy, DomainPolicyGuard, DraftPublishPolicy, JwtAuthGuard, DomainPolicyName, SecurityModule, 1. Executive Summary (+3 more)

### Community 38 - "Schemas & Validation Controller"
Cohesion: 0.19
Nodes (3): SchemasController, updateDatasetSchemaSchema, updateValidationRuleSchema

### Community 39 - "pipeline.dto.ts"
Cohesion: 0.13
Nodes (4): TransformationRunController, GetTransformationRunLogsQueryInput, ListTransformationRunsQueryInput, TransformationRunService

### Community 42 - "transformation-run.service.ts"
Cohesion: 0.09
Nodes (26): executionInputs, executionOutputs, executions, pipelineNodes, pipelines, pipelineVersionEdges, pipelineVersionNodes, pipelineVersions (+18 more)

### Community 43 - "change-requests-apply.int-spec.ts"
Cohesion: 0.09
Nodes (21): AppModule, EphemeralDuckDbContext, UploadStreamResult, PreparedManualItem, IntakeWorkerService, ReconciliationWorkerService, TestUser, BaseRow (+13 more)

### Community 44 - "Auth REST Controller"
Cohesion: 0.11
Nodes (4): HealthController, Public(), AuthController, HealthResponseDto

### Community 46 - "[nodeId]/page.tsx"
Cohesion: 0.15
Nodes (12): DatasetExportsContent(), DatasetExportsPage(), deliveryStatusBadgeClass(), formatDateTime(), formatFileSize(), InputRow, isNonTerminalRunStatus(), NON_TERMINAL_RUN_STATUSES (+4 more)

### Community 47 - "Data Sources REST Controller"
Cohesion: 0.15
Nodes (3): DataSourcesController, createDataSourceSchema, updateDataSourceSchema

### Community 49 - "runner.py"
Cohesion: 0.14
Nodes (8): build_safe_builtins(), restricted_import(), safe_getattr(), check_ast(), flush_and_exit(), ImportGuardError, main(), OutputContractError

### Community 50 - "enums.ts"
Cohesion: 0.09
Nodes (23): ChangeSetMemberDto, PipelineGraphEdgeDto, SavePipelineGraphEdgeInputDto, TransformationRunDto, TransformationRunLogEntryDto, TransformationRunLogsResponseDto, ValidationRunDto, ArtifactCleanupReason (+15 more)

### Community 51 - "backend/package.json"
Cohesion: 0.04
Nodes (64): dependencies, @aws-sdk/client-s3@^3.900.0, bcryptjs@^3.0.2, bullmq@^5.50.0, @dmgw/shared@workspace:*, dotenv@^16.4.7, drizzle-orm@^0.45.0, @duckdb/node-api@1.4.5-r.1 (+56 more)

### Community 52 - "pipeline-dag-lineage.int-spec.ts"
Cohesion: 0.08
Nodes (12): cookie-parser@^1.4.7, QueueProducerService, TestUser, BROKEN_NULL_AMOUNT_CODE, TestUser, VALID_FAN_OUT_CODE, daysAgo(), seedProjectFixture() (+4 more)

### Community 53 - "Backend NPM Scripts"
Cohesion: 0.15
Nodes (13): scripts, build, clean, db:migrate, db:seed, dev:api, dev:worker, lint (+5 more)

### Community 54 - "pipeline-output-materializer.helper.ts"
Cohesion: 0.19
Nodes (10): buildVarcharCastExpr(), computeFileSha256(), extractExecTestPreview(), loadParquetIntoRawBatchTable(), materializeCanonicalParquet(), normalizeJsonValue(), quoteIdent(), quoteLiteral() (+2 more)

### Community 55 - "intake-validator.ts"
Cohesion: 0.17
Nodes (22): MergeChangesResult, cellValueToString(), convertXlsxToNormalizedCsv(), CorruptFileError, csvEscape(), loadBatchFileIntoDuckDb(), prepareCsvFile(), quoteIdent() (+14 more)

### Community 56 - "ValidationSeverity"
Cohesion: 0.29
Nodes (7): CreateValidationRuleRequestDto, CreateValidationRuleVersionRequestDto, SchemaAttachedRuleVersionDto, UpdateValidationRuleRequestDto, ValidationRuleErrorSummaryDto, ValidationRuleStatus, ValidationSeverity

### Community 57 - "versioning.controller.ts"
Cohesion: 0.12
Nodes (8): VersioningController, ListVersionsQueryInput, listVersionsQuerySchema, queryBooleanSchema, QueryVersionRowsBodyInput, queryVersionRowsBodySchema, scalarFilterValueSchema, versionRowFilterOpSchema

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
Cohesion: 0.13
Nodes (29): nextConfig, SOURCE_TYPE_PRESETS, CHANGE_TYPE_FILTERS, ChangeRequestDetailPage(), coerceFieldValue(), crStatusBadgeClass(), formatValue(), ChangeRequestsListPage() (+21 more)

### Community 63 - "[batchId]/page.tsx"
Cohesion: 0.15
Nodes (17): batchBadgeClass(), BatchDetailPage(), formatBytes(), formatSourceScope(), NON_TERMINAL_STATUSES, RECONCILIATION_IN_FLIGHT, reconciliationBadgeClass(), runBadgeClass() (+9 more)

### Community 64 - "ReconciliationFacade"
Cohesion: 0.12
Nodes (4): reconciliationConflicts, ReconciliationFacade, ReconciliationService, ImportChangeRequestSummaryDto

### Community 65 - "Backend TS Decorator Options"
Cohesion: 0.25
Nodes (8): compilerOptions, declaration, emitDecoratorMetadata, experimentalDecorators, module, moduleResolution, outDir, sourceMap

### Community 66 - "conflicts/page.tsx"
Cohesion: 0.18
Nodes (16): ConflictCard(), applyQuickPick(), ConflictCardProps, formatBusinessKey(), formatDisplayValue(), formatInputValue(), CLASSIFICATION_OPTIONS, classificationBadgeClass() (+8 more)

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
Cohesion: 0.11
Nodes (9): PermissionGuard, ResolvedResourceScope, ResourceScopeRegistry, ResourceScopeResolverFn, PermissionRequirement, REQUIRE_PERMISSION_KEY, ResourceScopeType, INFO-26: Additive `ResourceScopeType` Union Values (`apps/backend/src/core/security/security.decorators.ts`) (+1 more)

### Community 71 - "next"
Cohesion: 0.29
Nodes (6): formatCellValue(), formatDateTime(), parseChangedTargetsFromError(), parseValidationSummary(), TransformationDraftReviewPage(), pipelineApi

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
Cohesion: 0.21
Nodes (17): buildFilterPredicate(), buildParquetSourceSql(), BuildVersionRowsQueryParams, buildVersionRowsQuerySql(), BuiltVersionRowsSql, escapeLikePattern(), formatTypedSqlLiteral(), isValidCalendarDate() (+9 more)

### Community 78 - "VersioningFacade"
Cohesion: 0.09
Nodes (6): ChangeManagementFacade, ConfigFacade, IamFacade, VersioningFacade, CONFLICT-24: Phase 6 vs Phase 7 Boundary — Mandatory DB FKs (`pipelines` / `pipeline_nodes`) & Phase 6 Run Trigger Contract, Pipeline & Transformation REST API (`modules/pipeline` — 14 Endpoints per `CONFLICT-24` Option A)

### Community 79 - "postgres"
Cohesion: 0.17
Nodes (11): container_name, image, ports, restart, volumes, services, postgres, volumes (+3 more)

### Community 80 - "Postgres Compose Environment"
Cohesion: 0.53
Nodes (6): POSTGRES_DB, POSTGRES_PASSWORD, POSTGRES_USER, TZ, environment, environment

### Community 81 - "pipeline-api.ts"
Cohesion: 0.06
Nodes (3): DraftOutputRowsPageResponse, idempotencyHeader(), UpdatePipelineLayoutResponseDto

### Community 82 - "PNPM Workspace Config"
Cohesion: 0.33
Nodes (5): allowBuilds, esbuild, msgpackr-extract, @scarf/scarf, packages

### Community 83 - "IdempotencyService"
Cohesion: 0.10
Nodes (12): IdempotencyInterceptor, IdempotencyService, Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`), Baseline Conflicts & Protected Core Amendments — v1.5 (Phase 5), CONFLICT-20: Exact Filter / Projection / Sort Contract for `POST /api/v1/versions/:versionId/rows/query` (`API-2B`), CONFLICT-21: `GET /api/v1/versions/:versionId/changes` — Metadata & Provenance Summary vs Synchronous Parquet-to-Parquet Diff, CONFLICT-22: Audit Query Parameters, Single-Event Detail Endpoint & Scope-Aware UI Routes, Conflicts & Decisions Requiring Human Approval (+4 more)

### Community 84 - "sandbox-reaper.service.ts"
Cohesion: 0.06
Nodes (21): resetEnvCache(), DockerCreateContainerPayload, DockerHttpResponse, DockerSandboxRunner, enqueue(), flushLines(), SandboxModule, demuxDockerLogStream() (+13 more)

### Community 86 - "audit-history-view.tsx"
Cohesion: 0.20
Nodes (12): AdminAuditPage(), ProjectAuditPage(), AuditHistoryInner(), handleApply(), pushFilters(), AuditHistoryView(), AuditHistoryViewProps, FilterState (+4 more)

### Community 87 - "JsonLoggerService"
Cohesion: 0.09
Nodes (20): JsonLoggerService, DuckDbEphemeralFactory, ArtifactCleanupService, ExportWorkerService, 1. Baseline Conflicts & Contract Decisions Requiring Approval, 2. Additive Protected Core & Cross-Module Facade Amendments (Traceability Notes), Baseline Conflicts & Technical Amendments — v1.7 (Phase 7: Pipeline DAG, `EXEC_TEST` Preview, Draft/Publish & Lazy Lineage), CONFLICT-28: Canonical Transformation Draft Lifecycle, Physical Schema & Endpoint Paths (Single Current Draft vs Status-Based Drafts) (+12 more)

### Community 88 - "pipeline.controller.ts"
Cohesion: 0.08
Nodes (33): bigintId, expandLineageBodySchema, GetPipelineGraphQueryInput, getPipelineGraphQuerySchema, listExecutionsQuerySchema, ListPipelineVersionsQueryInput, listPipelineVersionsQuerySchema, listTransformerExecutionsQuerySchema (+25 more)

### Community 89 - "[versionId]/page.tsx"
Cohesion: 0.18
Nodes (8): coerceScalar(), DatasetVersionDetailPage(), buildDraftFilter(), handleAddFilter(), FILTER_OPS, formatCellValue(), formatDateTime(), summaryNumber()

### Community 90 - "change-request.service.ts"
Cohesion: 0.08
Nodes (11): approvals, changeRequestItems, changeSetMembers, changeSets, crDeleteDecisions, OPEN_CR_STATUSES, OPEN_CS_STATUSES, DIFF_FILTER_COLUMN_MAP (+3 more)

### Community 91 - "lineage/[versionId]/page.tsx"
Cohesion: 0.27
Nodes (7): DatasetVersionLineagePage(), ExecutionPill(), LineageViewerContent(), handleExpand(), renderNodeBranch(), toggleCollapse(), OriginStopPill()

### Community 92 - "INFO-24: Security Scope Union & Controller-Free Worker Wiring"
Cohesion: 0.33
Nodes (5): Baseline Conflicts & Protected Core Amendments — v1.6 (Phase 6), INFO-22: Infrastructure & Env Config Additions, INFO-23: Sandbox Infrastructure Implementation & Default Runtime Image Seed, INFO-25: Additive Shared Contracts & Circular DI Prevention (`graphify`-Verified), Protected Core File Amendments (APPROVED — 2026-12-20)

### Community 94 - "change-management-worker.service.ts"
Cohesion: 0.10
Nodes (20): OpenCompetingProposal, parseJsonValue(), MemberCrPatchInput, basicSchema, CompetingProposalIndex, CompetingRecordProposal, DetectedConflict, NormalizedRecord (+12 more)

### Community 95 - "intake.service.ts"
Cohesion: 0.15
Nodes (8): dataBatchProfiles, validationRuns, bigintId, dataBatchStatusEnum, importModeEnum, scalarValue, sourceScopeSchema, uploadImportBodySchema

### Community 96 - "change-management-api.ts"
Cohesion: 0.10
Nodes (22): RawCsProvenance, fetchWithAuth(), doFetch(), parseRawErrorResponse(), postJsonEnvelope(), SubmitChangeRequestResponse, AddChangeRequestItemsDto, AddChangeSetMembersRequestDto (+14 more)

### Community 97 - "reconciliation.service.ts"
Cohesion: 0.10
Nodes (6): DIFF_PARQUET_COLUMNS, escapeLikePattern(), FILTER_COLUMN_MAP, parseJsonSafe(), quoteSqlLiteral(), SORT_COLUMN_MAP

### Community 98 - "DuckDbHttpfsService"
Cohesion: 0.10
Nodes (8): DuckDbHttpfsService, RedisService, 1. Phase 5 Deliverables Tree (Added & Updated Files), 2. Backend API, Worker & AC-24/AC-26 Summary, 3. Phase 5 Exit Criteria Verification (All 6 Gates + Hygiene Passed — Exit Code 0), 4. `graphify` Knowledge Graph Reference for Phases 6–8, Phase 5 Handoff Report — Versioning & Audit Ready for Phase 6 Swarm, Versioning REST API (`modules/versioning` — 4 Immutable Read-Only Endpoints per API Spec §3.3)

### Community 99 - "ReconciliationClassification"
Cohesion: 0.16
Nodes (17): changeRequests, escapeLikePattern(), isPlainObject(), parseJsonSafe(), ChangeRequestItemsPageResponse, ReconciliationItemsPageResponse, ChangeRequestItemViewDto, CrDeleteDecisionDto (+9 more)

### Community 100 - "docker-socket-proxy"
Cohesion: 0.33
Nodes (6): container_name, image, ports, restart, volumes, docker-socket-proxy

### Community 101 - "dev.mjs"
Cohesion: 0.14
Nodes (16): args, downOnExit, ensureEnvFiles(), killTree(), main(), prefixStream(), REQUIRED_CONTAINERS, ROOT (+8 more)

### Community 102 - "schemas/page.tsx"
Cohesion: 0.15
Nodes (12): DATA_TYPES, DatasetSchemasPage(), EditableFieldRow, emptyFieldRow(), parseRuleConfigJson(), RULE_TYPES, SEVERITIES, idempotencyHeaders() (+4 more)

### Community 105 - "iam.facade.ts"
Cohesion: 0.20
Nodes (13): permissions, refreshTokens, rolePermissions, userSystemRoles, AccessTokenPayload, IS_PUBLIC_KEY, AuthSessionResult, REFRESH_COOKIE_NAME (+5 more)

### Community 108 - "PipelineWorkerService"
Cohesion: 0.22
Nodes (4): buildExitCodeErrorSummary(), PipelineWorkerService, toPositiveNumber(), truncate()

### Community 110 - "INFO-27: Additive `@dmgw/shared` Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)"
Cohesion: 0.22
Nodes (9): INFO-27: Additive `@dmgw/shared` Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`), ExecuteTransformationRequestDto, ExecutionDto, ExpandLineageRequestDto, ExpandLineageResponseDto, PublishDraftRequestDto, PublishDraftResponseDto, RejectDraftRequestDto (+1 more)

### Community 111 - "e2e/package.json"
Cohesion: 0.14
Nodes (17): devDependencies, @dmgw/shared@workspace:*, dotenv@^16.4.7, @playwright/test@^1.52.0, @types/node@^22.14.0, typescript@^5.8.2, @dmgw/shared, dotenv (+9 more)

### Community 114 - "EntityStatus"
Cohesion: 0.09
Nodes (21): AuthMeOrganizationDto, AuthMeProjectDto, PermissionDto, PipelineDto, PipelineGraphNodeDto, PipelineVersionSummaryDto, RoleDto, SavePipelineGraphNodeInputDto (+13 more)

### Community 115 - "worker.fixture.ts"
Cohesion: 0.18
Nodes (5): redisGet(), startWorkerProcess(), waitForRedisHeartbeat(), apiJson(), createDatasetWithActiveSchema()

### Community 117 - "dataset.dto.ts"
Cohesion: 0.15
Nodes (12): bigintId, codeString, createDatasetSchemaSchema, createValidationRuleSchema, createValidationRuleVersionSchema, dataSourceStatusEnum, entityStatusEnum, schemaFieldDataTypeEnum (+4 more)

### Community 120 - "INFO-31: Additive Shared Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)"
Cohesion: 0.25
Nodes (11): CONFLICT-32: Delivery Metadata Contract (`SRS §12.2` / `AC-25` vs `deliveries` DDL & API Spec §3.5) + XLSX/CSV Metadata Embedding, INFO-31: Additive Shared Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`), CreateExportRequestDto, DeliveryArtifactDto, DeliveryDetailDto, DeliveryDto, ExportAcceptedResponseDto, ExportDeliveryJobPayload (+3 more)

### Community 121 - "AuthService"
Cohesion: 0.43
Nodes (3): AuthService, hashToken(), parseExpiresInSeconds()

### Community 122 - "loadRowsIntoValidationTable"
Cohesion: 0.47
Nodes (6): loadRowsIntoValidationTable(), quoteIdent(), quoteLiteral(), schemaTypeToDuckDbType(), serializeValueForDuckDbVarchar(), writeTypedDatasetParquet()

### Community 124 - "ChangeRequestSourceType"
Cohesion: 0.50
Nodes (4): RawCrProvenance, DatasetVersionChangeRequestProvenanceDto, MissingEligibleChangeRequestDto, ChangeRequestSourceType

### Community 125 - ".lookupBaseRecordsByBusinessKeys"
Cohesion: 0.67
Nodes (3): formatSqlTypedLiteral(), quoteSqlIdent(), quoteSqlLiteral()

### Community 129 - "CONFLICT-29: Pipeline DAG `PUT /graph` & `PATCH /layout` Payload Contract, Edge Rules & `EXECUTE` Preconditions"
Cohesion: 0.67
Nodes (3): CONFLICT-29: Pipeline DAG `PUT /graph` & `PATCH /layout` Payload Contract, Edge Rules & `EXECUTE` Preconditions, SavePipelineGraphRequestDto, UpdatePipelineLayoutRequestDto

## Knowledge Gaps
- **5 isolated node(s):** `RFC-4180`, `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)`, `MVP In-Scope & Out-of-Scope Boundaries`, `3-Scope Permission Catalog (51 Permissions)`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 861 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **26 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `AppError` connect `.recordEvent` to `DatabaseService`, `HTTP Pipeline & Idempotency`, `TransactionContext`, `Environment Config & Migrations`, `dataset.facade.ts`, `.getUsersByIds`, `.getUserById`, `ConfigController`, `execution-lineage.service.ts`, `ChangeRequestService`, `WorkspaceService`, `Change Set Service & Locks`, `export.service.ts`, `IntakeFacade`, `domain-policy.guard.ts`, `pipeline.dto.ts`, `transformation-run.service.ts`, `ReconciliationFacade`, `permission.guard.ts`, `versioning-query.helper.ts`, `change-request.service.ts`, `change-management-worker.service.ts`, `intake.service.ts`, `reconciliation.service.ts`, `ReconciliationClassification`, `iam.facade.ts`, `PipelineService`, `PipelineGraphService`, `AuthService`?**
  _High betweenness centrality (0.055) - this node is a cross-community bridge._
- **Are the 3 inferred relationships involving `TransactionContext` (e.g. with `Phase 5 Graphify & Baseline Audit Summary` and `CONFLICT-33: Export Idempotency, Lifecycle/Failure S3 Cleanup Reason, `APPROVER` Download Permission & Audit Actions`) actually correct?**
  _`TransactionContext` has 3 INFERRED edges - model-reasoned connections that need verification._
- **What connects `RFC-4180`, `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)` to the rest of the system?**
  _5 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `AppShell` be split into smaller, more focused modules?**
  _Cohesion score 0.11161387631975868 - nodes in this community are weakly interconnected._
- **Why does `@nestjs/common` connect `HTTP Pipeline & Idempotency` to `DatabaseService`, `Environment Config & Migrations`, `dataset.facade.ts`, `worker.module.ts`, `app.module.ts`, `export.service.ts`, `domain-policy.guard.ts`, `transformation-run.service.ts`, `change-requests-apply.int-spec.ts`, `backend/package.json`, `pipeline-dag-lineage.int-spec.ts`, `versioning.controller.ts`, `permission.guard.ts`, `versioning-query.helper.ts`, `sandbox-reaper.service.ts`, `pipeline.controller.ts`, `change-request.service.ts`, `change-management-worker.service.ts`, `intake.service.ts`, `reconciliation.service.ts`, `iam.facade.ts`?**
  _High betweenness centrality (0.054) - this node is a cross-community bridge._
- **Should `Governance Rules & Conflicts` be split into smaller, more focused modules?**
  _Cohesion score 0.050888286660644384 - nodes in this community are weakly interconnected._
- **Why does `DMGW Software Requirements Specification (SRS) v1.0 Final` connect `Architecture & SRS Baseline` to `Environment Config & Migrations`?**
  _High betweenness centrality (0.054) - this node is a cross-community bridge._