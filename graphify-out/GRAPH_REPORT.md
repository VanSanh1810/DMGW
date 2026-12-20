# Graph Report - DMGW  (2026-12-20)

## Corpus Check
- 202 files · ~175,922 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 28 file(s) not represented in the graph (top: (none) 28)

## Summary
- 2101 nodes · 7324 edges · 101 communities (76 shown, 25 thin omitted)
- Extraction: 92% EXTRACTED · 8% INFERRED · 0% AMBIGUOUS · INFERRED: 596 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Admin & Dashboard Pages
- Governance Rules & Conflicts
- Core Infrastructure Services
- Architecture & SRS Baseline
- HTTP Pipeline & Idempotency
- Change Management Facade & Locking
- CR & Reconciliation Query Helpers
- API, DB & State Specs
- Web API Client & Config
- App Module & DuckDB Intake
- Environment Config & Migrations
- Playwright E2E Fixtures
- Root Workspace Tooling Manifest
- Drizzle Database Schemas
- Web App Package Manifest
- IAM Auth & Audit Facades
- Database Client & Core Tables
- Datasets REST Controller
- Idempotency Lifecycle & Datasets
- Change Requests REST Controller
- Config & Runtime Images Controller
- Change Management Schema & Errors
- Change Apply Worker & S3
- Data Intake REST Controller
- Change Merge Engine
- Change Sets REST Controller
- NestJS Domain Module Wiring
- Change Request Service
- RBAC Permission Guard & Scopes
- Change Set Service & Locks
- HTTP Exception Filter & Logger
- Reconciliation REST Controller
- Worker Maintenance & Rescue Jobs
- Dataset Schemas & Rules Service
- Shared Package Manifest
- Backend Runtime Dependencies
- Intake & Reconciliation Schemas
- Domain Policy Guard & Rules
- Schemas & Validation Controller
- Infrastructure NestJS Modules
- Dataset Schema Editor UI
- Organizations REST Controller
- Validation Rules Schema & DTOs
- Shared Domain Enums & Cleanup
- Auth REST Controller
- Projects REST Controller
- Backend Dev & Test Dependencies
- Data Sources REST Controller
- DuckDB Batch Validator & Profiler
- Reconciliation Diff Engine
- Resource Scope Registry
- Web Layout, Login & Providers
- Backend Package Metadata
- Backend NPM Scripts
- Users REST Controller
- Redis Service & Worker Heartbeat
- Reconciliation Service & DTOs
- Intake CSV & XLSX Parser
- Backend TypeScript Config
- Base TypeScript Compiler Options
- Workspace TypeScript Configs
- Web TypeScript Compiler Options
- Health Check Endpoint
- Batch Detail UI Page
- Dataset Imports UI Page
- Backend TS Decorator Options
- Reconciliation Result UI Page
- MinIO Init Compose Service
- Docker Compose Healthchecks
- Shared TS Declaration Options
- DuckDB HTTPFS S3 Service
- Sandbox Runner Port Interface
- MinIO Compose Service
- Postgres Test Compose Service
- Redis Compose Service
- E2E TypeScript Config
- BullMQ Queue Producer Service
- Idempotency Integration Test Stub
- Conflict Resolution Card UI
- Docker Compose Volumes
- Postgres Compose Environment
- Postgres Dev Compose Service
- PNPM Workspace Config
- Dataset Versioning Facade
- MinIO Compose Environment
- Drizzle Kit Config
- JWT Auth Guard Setup
- Audit REST Controller
- Change Management Module Wiring
- Change Request SQL Helpers
- Correlation ID Middleware
- Response Transform Interceptor
- Idempotency Interceptor Setup
- Idempotency Global Module
- Queue Producer Global Module
- Pipeline Module Stub
- Dotenv Dependency Entry
- IORedis Dependency Entry
- Jest Types Dependency Entry
- Next.js Config

## God Nodes (most connected - your core abstractions)
1. `AppError` - 116 edges
2. `TransactionContext` - 107 edges
3. `@nestjs/common` - 88 edges
4. `RequirePermission()` - 83 edges
5. `RequestWithContext` - 79 edges
6. `DatabaseService` - 73 edges
7. `DatasetFacade` - 57 edges
8. `getEnv()` - 53 edges
9. `ErrorCode` - 48 edges
10. `drizzle-orm` - 44 edges

## Surprising Connections (you probably didn't know these)
- `ManualCrItemPatch` --references--> `ChangeItemType`  [EXTRACTED]
  apps/backend/src/modules/change-management/services/change-merge-engine.ts → packages/shared/src/enums.ts
- `EditableFieldRow` --references--> `SchemaFieldDataType`  [EXTRACTED]
  apps/web/src/app/projects/[projectId]/datasets/[datasetId]/schemas/page.tsx → packages/shared/src/enums.ts
- `audit Domain Module (AuditFacade)` --implements--> `Append-Only Audit History & Export/Delivery Metadata`  [INFERRED]
  AGENTS.md → docs/baseline/DMGW_SRS_v1.0_Final.md
- `dataset Domain Module (DatasetFacade)` --implements--> `DatasetSchemaVersion, Schema Evolution & Business Key Lock`  [INFERRED]
  AGENTS.md → docs/baseline/DMGW_SRS_v1.0_Final.md
- `reconciliation Domain Module (ReconciliationFacade)` --implements--> `Business-Key Reconciliation Engine & Manual Conflict Resolution`  [INFERRED]
  AGENTS.md → docs/baseline/DMGW_SRS_v1.0_Final.md

## Import Cycles
- 2-file cycle: `apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts -> apps/backend/src/core/infrastructure/s3/s3.module.ts -> apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/iam/iam.module.ts`
- 2-file cycle: `apps/web/src/providers/app-providers.tsx -> apps/web/src/providers/workspace-context.tsx -> apps/web/src/providers/app-providers.tsx`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/intake/intake.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 4-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/intake/intake.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 4-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/intake/intake.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 4-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 4-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 4-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 4-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/config/config.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 4-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 5-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/intake/intake.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 5-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/intake/intake.module.ts -> apps/backend/src/modules/config/config.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 5-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/intake/intake.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`

## Hyperedges (group relationships)
- **Atomic Approve CR/CS Two-Phase Async Commit & Recovery Protocol** — docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_two_phase_async_commit, docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_dataset_row_level_lock, docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_duckdb_ephemeral_worker, docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_idempotency_key_architecture, docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_retry_policy_and_lease_extension, docs_baseline_dmgw_high_level_architecture_design_hld_v1_0_three_tier_garbage_collection [EXTRACTED 1.00]
- **End-to-End Data Intake & Change Governance Workflow** — docs_baseline_dmgw_srs_v1_0_final_data_intake_and_data_batch, docs_baseline_dmgw_srs_v1_0_final_profiling_and_file_level_validation, docs_baseline_dmgw_srs_v1_0_final_reconciliation_engine, docs_baseline_dmgw_srs_v1_0_final_change_request, docs_baseline_dmgw_srs_v1_0_final_change_set, docs_baseline_dmgw_srs_v1_0_final_completeness_check_and_atomic_auto_apply, docs_baseline_dmgw_srs_v1_0_final_dataset_version [EXTRACTED 1.00]
- **End-to-End Code-Defined Transformation & Data Lineage Workflow** — docs_baseline_dmgw_srs_v1_0_final_pipeline_dag_and_versioning, docs_baseline_dmgw_srs_v1_0_final_code_defined_transformation, docs_baseline_dmgw_srs_v1_0_final_python_runtime_and_sandbox, docs_baseline_dmgw_srs_v1_0_final_async_execution_and_draft_publish, docs_baseline_dmgw_srs_v1_0_final_outdated_freshness_flag, docs_baseline_dmgw_srs_v1_0_final_data_lineage_viewer [EXTRACTED 1.00]
- **Two-Phase Async Commit & Dataset Version Publication Flow** — docs_baseline_dmgw_api_specification_v1_0_final_intake_reconciliation_change_mgmt_endpoints, docs_baseline_dmgw_database_design_v1_0_final_dataset_locking_and_concurrency_indexes, docs_baseline_dmgw_database_design_v1_0_final_idempotency_keys_table, docs_baseline_dmgw_database_design_v1_0_final_pending_artifact_cleanups_table, docs_baseline_dmgw_state_machines_v1_0_final_two_phase_async_commit_and_zombie_lock, docs_baseline_dmgw_state_machines_v1_0_final_sm_change_requests, docs_baseline_dmgw_state_machines_v1_0_final_sm_change_sets, docs_baseline_dmgw_state_machines_v1_0_final_sm_dataset_versions_and_freshness [EXTRACTED 1.00]
- **Transformation Sandbox Execution, Atomic Draft Publish & 1-Hop Lineage Flow** — docs_baseline_dmgw_api_specification_v1_0_final_pipeline_transform_lineage_audit_export_endpoints, docs_baseline_dmgw_api_specification_v1_0_final_runs_vs_executions_api_separation, docs_baseline_dmgw_api_specification_v1_0_final_lazy_one_hop_lineage_expansion, docs_baseline_dmgw_database_design_v1_0_final_erd_pipeline_transform_execution, docs_baseline_dmgw_database_design_v1_0_final_freshness_and_lineage_anchors, docs_baseline_dmgw_state_machines_v1_0_final_sm_transformation_runs, docs_baseline_dmgw_state_machines_v1_0_final_sm_transformation_drafts, docs_baseline_dmgw_state_machines_v1_0_final_sm_dataset_versions_and_freshness [EXTRACTED 1.00]
- **Multi-Scope Two-Layer RBAC, Strict Service Facade & Append-Only Audit Architecture** — docs_baseline_dmgw_api_specification_v1_0_final_two_layer_permission_guard, docs_baseline_dmgw_api_specification_v1_0_final_permission_catalog, docs_baseline_dmgw_database_design_v1_0_final_strict_service_facade_and_physical_fks, docs_baseline_dmgw_database_design_v1_0_final_multi_org_rbac_and_config_model, docs_baseline_dmgw_database_design_v1_0_final_append_only_audit_and_delivery_design, docs_baseline_dmgw_state_machines_v1_0_final_global_sm_principles_and_retry_policy [EXTRACTED 1.00]
- **Two-Phase Async Commit & Crash-Recovery Safety Mesh** — docs_governance_architecture_rules_dataset_row_level_locking, docs_governance_architecture_rules_sm_3c_dataset_version_guard, docs_governance_phase_4_handoff_two_phase_async_commit_worker, docs_governance_phase_4_handoff_zombie_lock_rescue_service, docs_governance_conflicts_conflicts_v1_4_phase4_info_16_artifact_cleanup_service, docs_governance_conflicts_conflicts_v1_4_phase4_conflict_19_native_typed_parquet_and_unified_query [INFERRED 0.95]
- **End-to-End Facade-Connected Data Governance Pipeline (Phases 1–4)** — docs_governance_phase_1_handoff_dataset_facade, docs_governance_phase_2_handoff_intake_facade, docs_governance_phase_3_handoff_reconciliation_facade, docs_governance_phase_4_handoff_change_management_module, docs_governance_conflicts_conflicts_v1_4_phase4_info_18_cross_module_facade_hooks [EXTRACTED 1.00]
- **Versioned Conflict Escalation & Read-Only SSOT Governance Loop** — docs_governance_architecture_rules_versioned_conflict_escalation_rule, docs_governance_conflicts_mandatory_governance_protocol, docs_governance_conflicts_conflicts_v1_0_phase0_archive, docs_governance_conflicts_conflicts_v1_1_phase1_archive, docs_governance_conflicts_conflicts_v1_2_phase2_archive, docs_governance_conflicts_conflicts_v1_3_phase3_archive, docs_governance_conflicts_conflicts_v1_4_phase4_archive [EXTRACTED 1.00]

## Communities (101 total, 25 thin omitted)

### Community 0 - "Admin & Dashboard Pages"
Cohesion: 0.11
Nodes (53): AdminSystemConfigPage(), formatVal(), parseTypedVal(), AdminRuntimeImagesPage(), AdminUsersPage(), OrganizationDashboardPage(), ProjectsListPage(), ProjectDataSourcesPage() (+45 more)

### Community 1 - "Governance Rules & Conflicts"
Cohesion: 0.05
Nodes (30): DMGW Architecture Rules & Swarm Governance, Baseline Conflicts Archive v1.0 (Phase 0), Baseline Conflicts Archive v1.1 (Phase 1), Baseline Conflicts Archive v1.2 (Phase 2), Baseline Conflicts Archive v1.3 (Phase 3), Baseline Conflicts Archive v1.4 (Phase 4), Baseline Conflicts & Human-in-the-Loop Escalation Log (Master Index), Baseline 53-Table PostgreSQL & Drizzle Schema (+22 more)

### Community 2 - "Core Infrastructure Services"
Cohesion: 0.06
Nodes (11): DatabaseService, IdempotencyService, S3Service, AuditFacade, ChangeManagementFacade, ConfigFacade, DatasetFacade, IamFacade (+3 more)

### Community 3 - "Architecture & SRS Baseline"
Cohesion: 0.08
Nodes (39): core/infrastructure Shared Platform Layer, DMGW Dev Infrastructure & Verification Gates, AGENTS.md — DMGW Multi-Agent Swarm Operating Guide, audit Domain Module (AuditFacade), change-management Domain Module (ChangeManagementFacade), config Domain Module (ConfigFacade), dataset Domain Module (DatasetFacade), iam Domain Module (IamFacade) (+31 more)

### Community 4 - "HTTP Pipeline & Idempotency"
Cohesion: 0.08
Nodes (39): AuthenticatedActor, ZodValidationPipe, idempotencyKeys, BeginIdempotencyResult, hashRequestPayload(), Idempotent(), IDEMPOTENT_META_KEY, IdempotentOptions (+31 more)

### Community 5 - "Change Management Facade & Locking"
Cohesion: 0.08
Nodes (4): TransactionContext, ReconciliationFacade, ImportChangeRequestSummaryDto, ValidationRunDto

### Community 6 - "CR & Reconciliation Query Helpers"
Cohesion: 0.05
Nodes (52): escapeLikePattern(), isPlainObject(), parseJsonSafe(), escapeLikePattern(), parseJsonSafe(), quoteSqlLiteral(), WorkspaceOrganizationRef, WorkspaceProjectRef (+44 more)

### Community 7 - "API, DB & State Specs"
Cohesion: 0.09
Nodes (30): API Group 1: Authentication & Permission Catalog (6 Endpoints), API Group 2B: Dataset, DataSource, Validation Rules, Schema & DatasetVersion (18 Endpoints), Standard Error Envelope & Error Codes (API-1C), API Group 3: Data Intake, Reconciliation, Change Request & Change Set (33 Endpoints), 3-Scope Permission Catalog (51 Permissions), API Group 4: Pipeline DAG, Transformation, Runs/Draft, Lineage, Audit & Export (32 Endpoints), DMGW REST API Specification v1.0, API Group 2A: Users, Organizations, Projects, Config & Runtime Images (24 Endpoints) (+22 more)

### Community 8 - "Web API Client & Config"
Cohesion: 0.07
Nodes (41): ApiClientError, apiRequest(), ApiRequestOptions, apiRequestWithMeta(), executeApiFetch(), getAccessToken(), parseErrorResponse(), setAccessToken() (+33 more)

### Community 9 - "App Module & DuckDB Intake"
Cohesion: 0.12
Nodes (18): AppModule, DuckDbEphemeralFactory, EphemeralDuckDbContext, UploadStreamResult, IntakeWorkerService, ReconciliationWorkerService, TestUser, BaseRow (+10 more)

### Community 10 - "Environment Config & Migrations"
Cohesion: 0.16
Nodes (21): AppEnv, booleanFromEnv, envSchema, getEnv(), loadEnv(), runMigrations(), seedDatabase(), SeedOptions (+13 more)

### Community 11 - "Playwright E2E Fixtures"
Cohesion: 0.08
Nodes (24): BOOTSTRAP_ADMIN_CREDENTIALS, loginAsBootstrapAdmin(), loginViaUi(), redisGet(), startWorkerProcess(), waitForRedisHeartbeat(), devDependencies, @dmgw/shared@workspace:* (+16 more)

### Community 12 - "Root Workspace Tooling Manifest"
Cohesion: 0.06
Nodes (42): devDependencies, cross-env@^7.0.3, eslint@^9.24.0, eslint-config-prettier@^10.1.2, @eslint/js@^9.24.0, globals@^16.0.0, prettier@^3.5.3, rimraf@^6.0.1 (+34 more)

### Community 13 - "Drizzle Database Schemas"
Cohesion: 0.17
Nodes (28): bigintId, bigintIdentityPk, datasets, datasetSchemaVersions, dataSources, roles, users, dataBatches (+20 more)

### Community 14 - "Web App Package Manifest"
Cohesion: 0.06
Nodes (40): dependencies, @dmgw/shared@workspace:*, next@^15.3.2, react@^19.1.0, react-dom@^19.1.0, @tanstack/react-query@^5.74.0, zod@^3.24.2, devDependencies (+32 more)

### Community 15 - "IAM Auth & Audit Facades"
Cohesion: 0.11
Nodes (11): AuthService, hashToken(), parseExpiresInSeconds(), UsersService, AddMemberRequestDto, AuditEventDto, OrganizationMemberDto, ProjectMemberDto (+3 more)

### Community 16 - "Database Client & Core Tables"
Cohesion: 0.11
Nodes (25): DATABASE_URL_OVERRIDE, DbExecutor, DrizzleDb, TransactionClient, auditEvents, projectConfigs, runtimeImages, systemConfigs (+17 more)

### Community 17 - "Datasets REST Controller"
Cohesion: 0.07
Nodes (18): DatasetsController, bigintId, codeString, createDatasetSchema, createDatasetSchemaSchema, createValidationRuleSchema, createValidationRuleVersionSchema, dataSourceStatusEnum (+10 more)

### Community 18 - "Idempotency Lifecycle & Datasets"
Cohesion: 0.12
Nodes (6): DatasetsService, IntakeService, DataBatchDto, DataBatchProfileDto, DatasetDto, DataSourceDto

### Community 19 - "Change Requests REST Controller"
Cohesion: 0.13
Nodes (10): ChangeRequestsController, addChangeRequestItemsBodySchema, bigintId, createChangeRequestBodySchema, decideDeleteCandidatesBodySchema, listChangeRequestsQuerySchema, queryChangeRequestItemsBodySchema, rejectReasonBodySchema (+2 more)

### Community 20 - "Config & Runtime Images Controller"
Cohesion: 0.11
Nodes (8): ConfigController, ConfigService, CreateRuntimeImageRequestDto, PatchSystemConfigItemDto, RuntimeImageDto, SystemConfigDto, UpdateRuntimeImageRequestDto, RuntimeImageStatus

### Community 21 - "Change Management Schema & Errors"
Cohesion: 0.15
Nodes (25): approvals, changeRequestItems, changeRequests, changeSetMembers, changeSets, crDeleteDecisions, OPEN_CR_STATUSES, OPEN_CS_STATUSES (+17 more)

### Community 22 - "Change Apply Worker & S3"
Cohesion: 0.14
Nodes (6): ChangeManagementWorkerService, parseJsonValue(), summarizeValidationFindings(), readParquetRows(), getOrCreateCompeting(), parseJsonValue()

### Community 23 - "Data Intake REST Controller"
Cohesion: 0.09
Nodes (8): IntakeController, bigintId, dataBatchStatusEnum, importModeEnum, listImportsQuerySchema, scalarValue, sourceScopeSchema, uploadImportBodySchema

### Community 24 - "Change Merge Engine"
Cohesion: 0.16
Nodes (25): canonicalizeJson(), buildNormalizedFullRecord(), compareCrOrder(), CrRecordMutation, extractImportCrMutations(), extractManualCrMutations(), loadRowsIntoValidationTable(), ManualCrItemPatch (+17 more)

### Community 25 - "Change Sets REST Controller"
Cohesion: 0.15
Nodes (6): ChangeSetsController, addChangeSetMembersBodySchema, approveActionBodySchema, createChangeSetBodySchema, listChangeSetsQuerySchema, rejectChangeSetMemberBodySchema

### Community 26 - "NestJS Domain Module Wiring"
Cohesion: 0.24
Nodes (9): IDEMPOTENCY_TTL_RESOLVER, AuditModule, ConfigModule, DatasetModule, IamModule, IntakeModule, ReconciliationModule, VersioningModule (+1 more)

### Community 27 - "Change Request Service"
Cohesion: 0.21
Nodes (5): ChangeRequestService, itemCompositeKey(), ChangeRequestDto, ManualChangeRequestItemDto, UpsertManualCrItemDto

### Community 28 - "RBAC Permission Guard & Scopes"
Cohesion: 0.15
Nodes (4): WorkspaceService, WorkspaceContextValue, OrganizationDto, ProjectDto

### Community 29 - "Change Set Service & Locks"
Cohesion: 0.25
Nodes (4): AppError, ChangeSetService, ChangeSetDto, ChangeSetMemberDto

### Community 30 - "HTTP Exception Filter & Logger"
Cohesion: 0.13
Nodes (7): HttpExceptionFilter, JsonLoggerService, bootstrap(), bootstrap(), DataHeavyProcessor, TransformExecProcessor, reflect-metadata

### Community 31 - "Reconciliation REST Controller"
Cohesion: 0.15
Nodes (6): ReconciliationController, bigintId, listConflictsQuerySchema, listReconciliationsQuerySchema, queryReconciliationItemsBodySchema, resolveConflictsBodySchema

### Community 32 - "Worker Maintenance & Rescue Jobs"
Cohesion: 0.12
Nodes (16): ArtifactCleanupService, ZombieLockRescueService, MaintenanceProcessor, ARTIFACT_CLEANUP_SWEEP_JOB, CR_APPLY_JOB, CS_APPLY_JOB, CS_VALIDATE_JOB, CsApplyJobPayload (+8 more)

### Community 33 - "Dataset Schemas & Rules Service"
Cohesion: 0.20
Nodes (4): SchemasService, DatasetSchemaVersionDto, ValidationRuleDto, ValidationRuleVersionDto

### Community 34 - "Shared Package Manifest"
Cohesion: 0.10
Nodes (23): devDependencies, jest@^29.7.0, rimraf@^6.0.1, ts-jest@^29.2.5, @types/jest@^29.5.14, typescript@^5.8.2, exports, jest (+15 more)

### Community 35 - "Backend Runtime Dependencies"
Cohesion: 0.09
Nodes (22): dependencies, @aws-sdk/client-s3@^3.900.0, bcryptjs@^3.0.2, bullmq@^5.50.0, cookie-parser@^1.4.7, drizzle-orm@^0.45.0, @duckdb/node-api@1.4.5-r.1, exceljs@^4.4.0 (+14 more)

### Community 36 - "Intake & Reconciliation Schemas"
Cohesion: 0.17
Nodes (14): dataBatchProfiles, validationRuns, reconciliationConflicts, reconciliations, OpenCompetingProposal, IntakeFacade, DIFF_PARQUET_COLUMNS, FILTER_COLUMN_MAP (+6 more)

### Community 37 - "Domain Policy Guard & Rules"
Cohesion: 0.16
Nodes (10): AntiSelfApprovalPolicy, DomainPolicy, DomainPolicyContext, DomainPolicyGuard, DraftPublishPolicy, DomainPolicyName, DomainPolicyRequirement, REQUIRE_DOMAIN_POLICY_KEY (+2 more)

### Community 39 - "Infrastructure NestJS Modules"
Cohesion: 0.12
Nodes (8): DatabaseModule, DuckDbModule, buildBullMqConnectionOptions(), RedisModule, S3Module, WorkerAppModule, QueueName, @nestjs/bullmq

### Community 40 - "Dataset Schema Editor UI"
Cohesion: 0.12
Nodes (16): DATA_TYPES, DatasetSchemasPage(), EditableFieldRow, emptyFieldRow(), parseRuleConfigJson(), RULE_TYPES, SEVERITIES, generateIdempotencyKey() (+8 more)

### Community 42 - "Validation Rules Schema & DTOs"
Cohesion: 0.21
Nodes (14): schemaVersionValidationRules, validationRules, validationRuleVersions, VALID_DATA_TYPES, CreateValidationRuleRequestDto, CreateValidationRuleVersionRequestDto, DatasetSchemaVersionSummaryDto, SchemaAttachedRuleVersionDto (+6 more)

### Community 43 - "Shared Domain Enums & Cleanup"
Cohesion: 0.11
Nodes (18): pendingArtifactCleanups, ArtifactCleanupReason, ArtifactCleanupStatus, DeliveryStatus, ExportFormat, IdempotencyStatus, LogStreamType, OrganizationStatus (+10 more)

### Community 46 - "Backend Dev & Test Dependencies"
Cohesion: 0.11
Nodes (19): devDependencies, jest@^29.7.0, @nestjs/testing@^12.0.0, supertest@^7.1.0, ts-jest@^29.2.5, tsx@^4.19.3, @types/cookie-parser@^1.4.8, @types/node@^22.14.0 (+11 more)

### Community 47 - "Data Sources REST Controller"
Cohesion: 0.12
Nodes (4): DataSourcesController, createDataSourceSchema, listDataSourcesQuerySchema, updateDataSourceSchema

### Community 48 - "DuckDB Batch Validator & Profiler"
Cohesion: 0.21
Nodes (16): MergeChangesResult, quoteIdent(), buildBusinessKeySelect(), profileBatchInDuckDb(), queryFindings(), toDuckDbStrptimeFormat(), trimmedExpr(), typePredicate() (+8 more)

### Community 49 - "Reconciliation Diff Engine"
Cohesion: 0.17
Nodes (15): CompetingProposalIndex, CompetingRecordProposal, DetectedConflict, matchesSourceScope(), NormalizedRecord, quoteLiteral(), reconcileRecords(), ReconcileRecordsResult (+7 more)

### Community 50 - "Resource Scope Registry"
Cohesion: 0.14
Nodes (6): PermissionGuard, ResolvedResourceScope, ResourceScopeRegistry, ResourceScopeResolverFn, REQUIRE_PERMISSION_KEY, ResourceScopeType

### Community 51 - "Web Layout, Login & Providers"
Cohesion: 0.18
Nodes (10): metadata, RootLayout(), LoginPage(), dmgwApi, AppProviders(), AuthContext, AuthContextValue, WorkspaceProvider() (+2 more)

### Community 52 - "Backend Package Metadata"
Cohesion: 0.14
Nodes (13): @dmgw/shared@workspace:*, multer@^2.5.0, rimraf@^6.0.1, @types/express@^5.0.1, @types/multer@^2.3.0, @dmgw/shared, rimraf, name (+5 more)

### Community 53 - "Backend NPM Scripts"
Cohesion: 0.15
Nodes (13): scripts, build, clean, db:migrate, db:seed, dev:api, dev:worker, lint (+5 more)

### Community 56 - "Reconciliation Service & DTOs"
Cohesion: 0.27
Nodes (4): ReconciliationService, ConflictCardProps, ReconciliationConflictDto, ReconciliationDto

### Community 57 - "Intake CSV & XLSX Parser"
Cohesion: 0.38
Nodes (8): cellValueToString(), convertXlsxToNormalizedCsv(), CorruptFileError, csvEscape(), loadBatchFileIntoDuckDb(), prepareCsvFile(), quoteLiteral(), exceljs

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

### Community 63 - "Batch Detail UI Page"
Cohesion: 0.36
Nodes (8): batchBadgeClass(), BatchDetailPage(), formatBytes(), formatSourceScope(), NON_TERMINAL_STATUSES, RECONCILIATION_IN_FLIGHT, reconciliationBadgeClass(), runBadgeClass()

### Community 64 - "Dataset Imports UI Page"
Cohesion: 0.28
Nodes (8): DatasetImportsPage(), FilterRowDraft, formatBytes(), NON_TERMINAL_STATUSES, ScopeModeOption, statusBadgeClass(), intakeApi, SourceScopeFilterConditionDto

### Community 65 - "Backend TS Decorator Options"
Cohesion: 0.25
Nodes (8): compilerOptions, declaration, emitDecoratorMetadata, experimentalDecorators, module, moduleResolution, outDir, sourceMap

### Community 66 - "Reconciliation Result UI Page"
Cohesion: 0.39
Nodes (7): CLASSIFICATION_OPTIONS, classificationBadgeClass(), formatSourceScope(), formatValue(), IN_FLIGHT_STATUSES, ReconciliationResultPage(), statusBadgeClass()

### Community 67 - "MinIO Init Compose Service"
Cohesion: 0.25
Nodes (8): minio, condition, container_name, depends_on, entrypoint, image, restart, minio-init

### Community 68 - "Docker Compose Healthchecks"
Cohesion: 0.57
Nodes (8): interval, retries, test, timeout, healthcheck, healthcheck, healthcheck, healthcheck

### Community 69 - "Shared TS Declaration Options"
Cohesion: 0.25
Nodes (8): compilerOptions, declaration, declarationMap, module, moduleResolution, outDir, rootDir, sourceMap

### Community 71 - "Sandbox Runner Port Interface"
Cohesion: 0.29
Nodes (4): SANDBOX_RUNNER_PORT, SandboxExecutionRequest, SandboxExecutionResult, SandboxRunnerPort

### Community 72 - "MinIO Compose Service"
Cohesion: 0.29
Nodes (7): command, container_name, image, ports, restart, volumes, minio

### Community 73 - "Postgres Test Compose Service"
Cohesion: 0.29
Nodes (7): command, container_name, image, ports, restart, tmpfs, postgres-test

### Community 74 - "Redis Compose Service"
Cohesion: 0.29
Nodes (7): command, container_name, image, ports, restart, volumes, redis

### Community 75 - "E2E TypeScript Config"
Cohesion: 0.29
Nodes (6): compilerOptions, module, moduleResolution, noEmit, extends, include

### Community 78 - "Conflict Resolution Card UI"
Cohesion: 0.47
Nodes (5): ConflictCard(), applyQuickPick(), formatBusinessKey(), formatDisplayValue(), formatInputValue()

### Community 79 - "Docker Compose Volumes"
Cohesion: 0.33
Nodes (5): services, volumes, dmgw_minio_data, dmgw_postgres_data, dmgw_redis_data

### Community 80 - "Postgres Compose Environment"
Cohesion: 0.53
Nodes (6): POSTGRES_DB, POSTGRES_PASSWORD, POSTGRES_USER, TZ, environment, environment

### Community 81 - "Postgres Dev Compose Service"
Cohesion: 0.33
Nodes (6): container_name, image, ports, restart, volumes, postgres

### Community 82 - "PNPM Workspace Config"
Cohesion: 0.33
Nodes (5): allowBuilds, esbuild, msgpackr-extract, @scarf/scarf, packages

### Community 83 - "Dataset Versioning Facade"
Cohesion: 0.60
Nodes (3): DatasetVersionSummaryDto, DatasetVersionOperationType, DatasetVersionStatus

### Community 84 - "MinIO Compose Environment"
Cohesion: 0.50
Nodes (5): MINIO_ROOT_PASSWORD, MINIO_ROOT_USER, S3_BUCKET, environment, environment

### Community 89 - "Change Request SQL Helpers"
Cohesion: 0.67
Nodes (3): formatSqlTypedLiteral(), quoteSqlIdent(), quoteSqlLiteral()

## Knowledge Gaps
- **4 isolated node(s):** `Monorepo Workspace Structure (HLD-2A)`, `MVP In-Scope & Out-of-Scope Boundaries`, `3-Scope Permission Catalog (51 Permissions)`, `SandboxRunnerPort Boundary (Deferred to Phase 6)`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 541 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **25 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `RequestWithContext` connect `Organizations REST Controller` to `HTTP Pipeline & Idempotency`, `Datasets REST Controller`, `Change Requests REST Controller`, `Config & Runtime Images Controller`, `Change Management Schema & Errors`, `Data Intake REST Controller`, `Change Sets REST Controller`, `Change Request Service`, `RBAC Permission Guard & Scopes`, `Change Set Service & Locks`, `HTTP Exception Filter & Logger`, `Reconciliation REST Controller`, `Domain Policy Guard & Rules`, `Schemas & Validation Controller`, `Auth REST Controller`, `Projects REST Controller`, `Data Sources REST Controller`, `Resource Scope Registry`, `Users REST Controller`?**
  _High betweenness centrality (0.063) - this node is a cross-community bridge._
- **What connects `Monorepo Workspace Structure (HLD-2A)`, `MVP In-Scope & Out-of-Scope Boundaries`, `3-Scope Permission Catalog (51 Permissions)` to the rest of the system?**
  _4 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Admin & Dashboard Pages` be split into smaller, more focused modules?**
  _Cohesion score 0.11488511488511488 - nodes in this community are weakly interconnected._
- **Why does `RequirePermission()` connect `Schemas & Validation Controller` to `HTTP Pipeline & Idempotency`, `Datasets REST Controller`, `Change Requests REST Controller`, `Config & Runtime Images Controller`, `Data Intake REST Controller`, `Change Sets REST Controller`, `Reconciliation REST Controller`, `Organizations REST Controller`, `Projects REST Controller`, `Data Sources REST Controller`, `Users REST Controller`, `Users List Endpoint`?**
  _High betweenness centrality (0.058) - this node is a cross-community bridge._
- **Should `Governance Rules & Conflicts` be split into smaller, more focused modules?**
  _Cohesion score 0.054945054945054944 - nodes in this community are weakly interconnected._
- **Why does `AppError` connect `Change Set Service & Locks` to `HTTP Pipeline & Idempotency`, `Change Management Facade & Locking`, `CR & Reconciliation Query Helpers`, `Environment Config & Migrations`, `IAM Auth & Audit Facades`, `Database Client & Core Tables`, `Idempotency Lifecycle & Datasets`, `Config & Runtime Images Controller`, `Change Management Schema & Errors`, `Change Request Service`, `RBAC Permission Guard & Scopes`, `HTTP Exception Filter & Logger`, `Dataset Schemas & Rules Service`, `Intake & Reconciliation Schemas`, `Domain Policy Guard & Rules`, `Validation Rules Schema & DTOs`, `Resource Scope Registry`, `Reconciliation Service & DTOs`, `Dataset Versioning Facade`?**
  _High betweenness centrality (0.052) - this node is a cross-community bridge._
- **Should `Core Infrastructure Services` be split into smaller, more focused modules?**
  _Cohesion score 0.05995975855130785 - nodes in this community are weakly interconnected._