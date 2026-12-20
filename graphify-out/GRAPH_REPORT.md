# Graph Report - DMGW  (2026-12-20)

## Corpus Check
- 220 files · ~194,894 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 28 file(s) not represented in the graph (top: (none) 28)

## Summary
- 2271 nodes · 8007 edges · 107 communities (83 shown, 24 thin omitted)
- Extraction: 92% EXTRACTED · 8% INFERRED · 0% AMBIGUOUS · INFERRED: 674 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `d485d817`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- app-shell.tsx
- Governance Rules & Conflicts
- DatabaseService
- Architecture & SRS Baseline
- HTTP Pipeline & Idempotency
- Change Management Facade & Locking
- CR & Reconciliation Query Helpers
- API, DB & State Specs
- api-client.ts
- App Module & DuckDB Intake
- Environment Config & Migrations
- Playwright E2E Fixtures
- Root Workspace Tooling Manifest
- Drizzle Database Schemas
- Web App Package Manifest
- IAM Auth & Audit Facades
- Database Client & Core Tables
- Datasets REST Controller
- dataset-api.ts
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
- HttpExceptionFilter
- Reconciliation REST Controller
- DatasetFacade
- Dataset Schemas & Rules Service
- Shared Package Manifest
- Backend Runtime Dependencies
- reconciliation.service.ts
- domain-policy.guard.ts
- Schemas & Validation Controller
- DatabaseModule
- schemas/page.tsx
- Organizations REST Controller
- .getSchemaVersionById
- enums.ts
- Auth REST Controller
- Projects REST Controller
- Backend Dev & Test Dependencies
- Data Sources REST Controller
- DuckDB Batch Validator & Profiler
- DatasetSchemaVersionDto
- permission.guard.ts
- Web Layout, Login & Providers
- Backend Package Metadata
- Backend NPM Scripts
- Users REST Controller
- DuckDbHttpfsService
- reconciliation-api.ts
- versioning.controller.ts
- Backend TypeScript Config
- Base TypeScript Compiler Options
- Workspace TypeScript Configs
- Web TypeScript Compiler Options
- ErrorAlert
- Batch Detail UI Page
- Dataset Imports UI Page
- Backend TS Decorator Options
- Reconciliation Result UI Page
- MinIO Init Compose Service
- Docker Compose Healthchecks
- Shared TS Declaration Options
- AppShell
- Sandbox Runner Port Interface
- MinIO Compose Service
- Postgres Test Compose Service
- Redis Compose Service
- E2E TypeScript Config
- workspace.service.ts
- Idempotency Integration Test Stub
- Conflict Resolution Card UI
- Docker Compose Volumes
- Postgres Compose Environment
- Postgres Dev Compose Service
- PNPM Workspace Config
- versioning.service.ts
- MinIO Compose Environment
- Drizzle Kit Config
- audit-history-view.tsx
- audit.controller.ts
- WorkspaceFacade
- [versionId]/page.tsx
- Correlation ID Middleware
- Response Transform Interceptor
- Idempotency Interceptor Setup
- Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)
- Queue Producer Global Module
- reconciliation.dto.ts
- OffsetPaginationMeta
- .constructor
- IORedis Dependency Entry
- DuckDbModule
- [csId]/page.tsx
- RedisModule
- S3Module
- ValidationFinding
- @nestjs/platform-express
- ts-jest@^29.2.5

## God Nodes (most connected - your core abstractions)
1. `AppError` - 125 edges
2. `TransactionContext` - 113 edges
3. `@nestjs/common` - 94 edges
4. `RequirePermission()` - 88 edges
5. `RequestWithContext` - 80 edges
6. `DatabaseService` - 77 edges
7. `DatasetFacade` - 61 edges
8. `getEnv()` - 55 edges
9. `AppShell()` - 53 edges
10. `ErrorCode` - 53 edges

## Surprising Connections (you probably didn't know these)
- `Phase 5 Graphify & Baseline Audit Summary` --references--> `TransactionContext`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.5_phase5.md → apps/backend/src/core/infrastructure/database/database.service.ts
- `Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)` --references--> `IdempotencyService`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.5_phase5.md → apps/backend/src/core/infrastructure/idempotency/idempotency.module.ts
- `CONFLICT-23: `AC-26` Dynamic `idempotency.ttl_hours` DI Fix & `IDEMPOTENCY_CLEANUP_JOB` Placement (Phase 5 vs Phase 8)` --references--> `IdempotencyService`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.5_phase5.md → apps/backend/src/core/infrastructure/idempotency/idempotency.module.ts
- `Phase 5 Graphify & Baseline Audit Summary` --references--> `IdempotencyService`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.5_phase5.md → apps/backend/src/core/infrastructure/idempotency/idempotency.module.ts
- `Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)` --references--> `ResourceScopeRegistry`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.5_phase5.md → apps/backend/src/core/security/permission.guard.ts

## Import Cycles
- 2-file cycle: `apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts -> apps/backend/src/core/infrastructure/s3/s3.module.ts -> apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/iam/iam.module.ts`
- 2-file cycle: `apps/web/src/providers/app-providers.tsx -> apps/web/src/providers/workspace-context.tsx -> apps/web/src/providers/app-providers.tsx`
- 3-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/intake/intake.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 3-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 3-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 4-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/config/config.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 4-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 4-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 4-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`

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

## Communities (107 total, 24 thin omitted)

### Community 0 - "app-shell.tsx"
Cohesion: 0.22
Nodes (17): AdminSystemConfigPage(), formatVal(), parseTypedVal(), OrganizationDashboardPage(), SOURCE_TYPE_PRESETS, formatVal(), parseTypedVal(), ProjectDetailPage() (+9 more)

### Community 1 - "Governance Rules & Conflicts"
Cohesion: 0.05
Nodes (30): DMGW Architecture Rules & Swarm Governance, Baseline Conflicts Archive v1.0 (Phase 0), Baseline Conflicts Archive v1.1 (Phase 1), Baseline Conflicts Archive v1.2 (Phase 2), Baseline Conflicts Archive v1.3 (Phase 3), Baseline Conflicts Archive v1.4 (Phase 4), Baseline Conflicts & Human-in-the-Loop Escalation Log (Master Index), Baseline 53-Table PostgreSQL & Drizzle Schema (+22 more)

### Community 2 - "DatabaseService"
Cohesion: 0.05
Nodes (18): JsonLoggerService, DatabaseService, DuckDbEphemeralFactory, IdempotencyService, IdempotencyTtlResolver, ArtifactCleanupService, S3Service, bootstrap() (+10 more)

### Community 3 - "Architecture & SRS Baseline"
Cohesion: 0.08
Nodes (39): core/infrastructure Shared Platform Layer, DMGW Dev Infrastructure & Verification Gates, AGENTS.md — DMGW Multi-Agent Swarm Operating Guide, audit Domain Module (AuditFacade), change-management Domain Module (ChangeManagementFacade), config Domain Module (ConfigFacade), dataset Domain Module (DatasetFacade), iam Domain Module (IamFacade) (+31 more)

### Community 4 - "HTTP Pipeline & Idempotency"
Cohesion: 0.07
Nodes (47): AuthenticatedActor, ZodValidationPipe, BeginIdempotencyResult, IDEMPOTENT_META_KEY, IdempotentOptions, IS_PUBLIC_KEY, PermissionRequirement, Public() (+39 more)

### Community 5 - "Change Management Facade & Locking"
Cohesion: 0.07
Nodes (7): TransactionContext, reconciliationConflicts, reconciliations, ChangeManagementFacade, ReconciliationFacade, AuditEventDto, ImportChangeRequestSummaryDto

### Community 6 - "CR & Reconciliation Query Helpers"
Cohesion: 0.07
Nodes (40): SubmitChangeRequestResponse, AddChangeRequestItemsDto, AddChangeSetMembersRequestDto, ApproveActionRequestDto, AsyncAcceptedPayload, AuditEventListQueryDto, AuthMeOrganizationDto, AuthMeProjectDto (+32 more)

### Community 7 - "API, DB & State Specs"
Cohesion: 0.09
Nodes (30): API Group 1: Authentication & Permission Catalog (6 Endpoints), API Group 2B: Dataset, DataSource, Validation Rules, Schema & DatasetVersion (18 Endpoints), Standard Error Envelope & Error Codes (API-1C), API Group 3: Data Intake, Reconciliation, Change Request & Change Set (33 Endpoints), 3-Scope Permission Catalog (51 Permissions), API Group 4: Pipeline DAG, Transformation, Runs/Draft, Lineage, Audit & Export (32 Endpoints), DMGW REST API Specification v1.0, API Group 2A: Users, Organizations, Projects, Config & Runtime Images (24 Endpoints) (+22 more)

### Community 8 - "api-client.ts"
Cohesion: 0.09
Nodes (24): AuthSessionResult, ApiClientError, apiRequest(), ApiRequestOptions, apiRequestWithMeta(), executeApiFetch(), generateIdempotencyKey(), parseErrorResponse() (+16 more)

### Community 9 - "App Module & DuckDB Intake"
Cohesion: 0.11
Nodes (16): AppModule, buildBullMqConnectionOptions(), QueueProducerService, UploadStreamResult, IntakeWorkerService, WorkerAppModule, TestUser, BaseRow (+8 more)

### Community 10 - "Environment Config & Migrations"
Cohesion: 0.13
Nodes (25): AppEnv, booleanFromEnv, envSchema, getEnv(), loadEnv(), runMigrations(), seedDatabase(), SeedOptions (+17 more)

### Community 11 - "Playwright E2E Fixtures"
Cohesion: 0.06
Nodes (37): BOOTSTRAP_ADMIN_CREDENTIALS, loginAsBootstrapAdmin(), loginViaUi(), redisGet(), startWorkerProcess(), waitForRedisHeartbeat(), devDependencies, @dmgw/shared@workspace:* (+29 more)

### Community 12 - "Root Workspace Tooling Manifest"
Cohesion: 0.05
Nodes (44): devDependencies, cross-env@^7.0.3, eslint@^9.24.0, eslint-config-prettier@^10.1.2, @eslint/js@^9.24.0, globals@^16.0.0, prettier@^3.5.3, rimraf@^6.0.1 (+36 more)

### Community 13 - "Drizzle Database Schemas"
Cohesion: 0.12
Nodes (34): bigintId, bigintIdentityPk, runtimeImages, datasets, datasetSchemaVersions, permissions, rolePermissions, roles (+26 more)

### Community 14 - "Web App Package Manifest"
Cohesion: 0.06
Nodes (40): dependencies, @dmgw/shared@workspace:*, next@^15.3.2, react@^19.1.0, react-dom@^19.1.0, @tanstack/react-query@^5.74.0, zod@^3.24.2, devDependencies (+32 more)

### Community 15 - "IAM Auth & Audit Facades"
Cohesion: 0.10
Nodes (9): IamFacade, AuthService, hashToken(), parseExpiresInSeconds(), UsersService, CreateUserRequestDto, UpdateUserRequestDto, UserSummaryDto (+1 more)

### Community 16 - "Database Client & Core Tables"
Cohesion: 0.19
Nodes (14): DATABASE_URL_OVERRIDE, DbExecutor, DrizzleDb, TransactionClient, auditEvents, projectConfigs, refreshTokens, AccessTokenPayload (+6 more)

### Community 17 - "Datasets REST Controller"
Cohesion: 0.12
Nodes (4): DatasetsController, createDatasetSchema, listDatasetsQuerySchema, updateDatasetSchema

### Community 18 - "dataset-api.ts"
Cohesion: 0.14
Nodes (15): dataSources, DatasetsService, ActivateDatasetSchemaResponseDto, CreateDatasetRequestDto, CreateDatasetSchemaRequestDto, CreateDataSourceRequestDto, CreateValidationRuleVersionRequestDto, DatasetDto (+7 more)

### Community 19 - "Change Requests REST Controller"
Cohesion: 0.21
Nodes (3): RequestWithContext, ChangeRequestsController, listChangeRequestsQuerySchema

### Community 20 - "Config & Runtime Images Controller"
Cohesion: 0.09
Nodes (8): systemConfigs, ConfigController, ConfigService, CreateRuntimeImageRequestDto, EffectiveProjectConfigDto, PatchSystemConfigItemDto, RuntimeImageDto, SystemConfigDto

### Community 21 - "Change Management Schema & Errors"
Cohesion: 0.10
Nodes (41): approvals, changeRequestItems, changeSetMembers, changeSets, crDeleteDecisions, OPEN_CR_STATUSES, OPEN_CS_STATUSES, OpenCompetingProposal (+33 more)

### Community 22 - "Change Apply Worker & S3"
Cohesion: 0.13
Nodes (8): ChangeManagementWorkerService, parseJsonValue(), summarizeValidationFindings(), quoteLiteral(), readParquetRows(), writeDiffParquet(), getOrCreateCompeting(), parseJsonValue()

### Community 23 - "Data Intake REST Controller"
Cohesion: 0.06
Nodes (15): dataBatchProfiles, IntakeController, bigintId, dataBatchStatusEnum, importModeEnum, listImportsQuerySchema, scalarValue, sourceScopeSchema (+7 more)

### Community 24 - "Change Merge Engine"
Cohesion: 0.15
Nodes (27): canonicalizeJson(), hashRequestPayload(), buildNormalizedFullRecord(), compareCrOrder(), CrRecordMutation, extractImportCrMutations(), extractManualCrMutations(), loadRowsIntoValidationTable() (+19 more)

### Community 26 - "NestJS Domain Module Wiring"
Cohesion: 0.23
Nodes (10): IDEMPOTENCY_TTL_RESOLVER, AuditModule, ChangeManagementModule, ConfigModule, DatasetModule, IamModule, IntakeModule, PipelineModule (+2 more)

### Community 27 - "Change Request Service"
Cohesion: 0.20
Nodes (5): ChangeRequestService, itemCompositeKey(), ChangeRequestDto, ManualChangeRequestItemDto, UpsertManualCrItemDto

### Community 28 - "RBAC Permission Guard & Scopes"
Cohesion: 0.20
Nodes (5): WorkspaceService, WorkspaceContextValue, CreateOrganizationRequestDto, OrganizationDto, ProjectDto

### Community 31 - "Reconciliation REST Controller"
Cohesion: 0.15
Nodes (6): ReconciliationController, listReconciliationsQuerySchema, ReconciliationService, ConflictCardProps, ReconciliationConflictDto, ReconciliationDto

### Community 32 - "DatasetFacade"
Cohesion: 0.08
Nodes (3): DatasetFacade, PipelineFacade, CONFLICT-21: `GET /api/v1/versions/:versionId/changes` — Metadata & Provenance Summary vs Synchronous Parquet-to-Parquet Diff

### Community 33 - "Dataset Schemas & Rules Service"
Cohesion: 0.18
Nodes (4): AppError, SchemasService, ValidationRuleDto, ValidationRuleVersionDto

### Community 34 - "Shared Package Manifest"
Cohesion: 0.10
Nodes (23): devDependencies, jest@^29.7.0, rimraf@^6.0.1, ts-jest@^29.2.5, @types/jest@^29.5.14, typescript@^5.8.2, exports, jest (+15 more)

### Community 35 - "Backend Runtime Dependencies"
Cohesion: 0.09
Nodes (22): dependencies, @aws-sdk/client-s3@^3.900.0, bcryptjs@^3.0.2, bullmq@^5.50.0, cookie-parser@^1.4.7, drizzle-orm@^0.45.0, @duckdb/node-api@1.4.5-r.1, exceljs@^4.4.0 (+14 more)

### Community 36 - "reconciliation.service.ts"
Cohesion: 0.15
Nodes (21): EphemeralDuckDbContext, CompetingProposalIndex, CompetingRecordProposal, DetectedConflict, DIFF_PARQUET_COLUMNS, NormalizedRecord, ReconcileRecordsResult, ReconciliationCounts (+13 more)

### Community 37 - "domain-policy.guard.ts"
Cohesion: 0.29
Nodes (7): AntiSelfApprovalPolicy, DomainPolicy, DomainPolicyContext, DraftPublishPolicy, DomainPolicyName, DomainPolicyRequirement, REQUIRE_DOMAIN_POLICY_KEY

### Community 38 - "Schemas & Validation Controller"
Cohesion: 0.11
Nodes (16): Idempotent(), SchemasController, bigintId, codeString, createDatasetSchemaSchema, createValidationRuleSchema, createValidationRuleVersionSchema, dataSourceStatusEnum (+8 more)

### Community 40 - "schemas/page.tsx"
Cohesion: 0.24
Nodes (7): DATA_TYPES, DatasetSchemasPage(), EditableFieldRow, emptyFieldRow(), parseRuleConfigJson(), RULE_TYPES, SEVERITIES

### Community 43 - "enums.ts"
Cohesion: 0.09
Nodes (29): schemaVersionValidationRules, validationRules, validationRuleVersions, VALID_DATA_TYPES, ColumnProfileStatDto, CreateValidationRuleRequestDto, SchemaAttachedRuleVersionDto, SchemaFieldDefinitionDto (+21 more)

### Community 46 - "Backend Dev & Test Dependencies"
Cohesion: 0.10
Nodes (21): devDependencies, jest@^29.7.0, @nestjs/testing@^12.0.0, rimraf@^6.0.1, supertest@^7.1.0, tsx@^4.19.3, @types/cookie-parser@^1.4.8, @types/jest@^29.5.14 (+13 more)

### Community 47 - "Data Sources REST Controller"
Cohesion: 0.12
Nodes (4): DataSourcesController, createDataSourceSchema, listDataSourcesQuerySchema, updateDataSourceSchema

### Community 48 - "DuckDB Batch Validator & Profiler"
Cohesion: 0.25
Nodes (17): cellValueToString(), convertXlsxToNormalizedCsv(), CorruptFileError, csvEscape(), loadBatchFileIntoDuckDb(), prepareCsvFile(), quoteIdent(), quoteLiteral() (+9 more)

### Community 49 - "DatasetSchemaVersionDto"
Cohesion: 0.21
Nodes (8): formatSqlTypedLiteral(), quoteSqlIdent(), quoteSqlLiteral(), matchesSourceScope(), reconcileRecords(), validateSourceScopeFields(), DatasetSchemaVersionDto, SchemaVersionStatus

### Community 50 - "permission.guard.ts"
Cohesion: 0.12
Nodes (7): JwtAuthGuard, PermissionGuard, ResolvedResourceScope, ResourceScopeResolverFn, REQUIRE_PERMISSION_KEY, ResourceScopeType, SecurityModule

### Community 51 - "Web Layout, Login & Providers"
Cohesion: 0.24
Nodes (9): metadata, RootLayout(), dmgwApi, AppProviders(), AuthContext, AuthContextValue, WorkspaceProvider(), AuthMeResponseDto (+1 more)

### Community 52 - "Backend Package Metadata"
Cohesion: 0.14
Nodes (13): @dmgw/shared@workspace:*, dotenv@^16.4.7, @nestjs/jwt@^12.0.0, @types/express@^5.0.1, @types/supertest@^6.0.3, @dmgw/shared, dotenv, name (+5 more)

### Community 53 - "Backend NPM Scripts"
Cohesion: 0.15
Nodes (13): scripts, build, clean, db:migrate, db:seed, dev:api, dev:worker, lint (+5 more)

### Community 55 - "DuckDbHttpfsService"
Cohesion: 0.08
Nodes (6): HealthController, DuckDbHttpfsService, escapeSqlLiteral(), RedisService, WorkerHeartbeatService, HealthResponseDto

### Community 56 - "reconciliation-api.ts"
Cohesion: 0.11
Nodes (22): escapeLikePattern(), parseJsonSafe(), quoteSqlLiteral(), getAccessToken(), setAccessToken(), silentRefresh(), fetchWithAuth(), doFetch() (+14 more)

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

### Community 62 - "ErrorAlert"
Cohesion: 0.16
Nodes (18): CHANGE_TYPE_FILTERS, ChangeRequestDetailPage(), coerceFieldValue(), crStatusBadgeClass(), formatValue(), ChangeRequestsListPage(), CR_STATUS_OPTIONS, crStatusBadgeClass() (+10 more)

### Community 63 - "Batch Detail UI Page"
Cohesion: 0.36
Nodes (8): batchBadgeClass(), BatchDetailPage(), formatBytes(), formatSourceScope(), NON_TERMINAL_STATUSES, RECONCILIATION_IN_FLIGHT, reconciliationBadgeClass(), runBadgeClass()

### Community 64 - "Dataset Imports UI Page"
Cohesion: 0.32
Nodes (7): DatasetImportsPage(), FilterRowDraft, formatBytes(), NON_TERMINAL_STATUSES, ScopeModeOption, statusBadgeClass(), intakeApi

### Community 65 - "Backend TS Decorator Options"
Cohesion: 0.25
Nodes (8): compilerOptions, declaration, emitDecoratorMetadata, experimentalDecorators, module, moduleResolution, outDir, sourceMap

### Community 66 - "Reconciliation Result UI Page"
Cohesion: 0.33
Nodes (8): CLASSIFICATION_OPTIONS, classificationBadgeClass(), formatSourceScope(), formatValue(), IN_FLIGHT_STATUSES, ReconciliationResultPage(), statusBadgeClass(), reconciliationApi

### Community 67 - "MinIO Init Compose Service"
Cohesion: 0.25
Nodes (8): minio, condition, container_name, depends_on, entrypoint, image, restart, minio-init

### Community 68 - "Docker Compose Healthchecks"
Cohesion: 0.57
Nodes (8): interval, retries, test, timeout, healthcheck, healthcheck, healthcheck, healthcheck

### Community 69 - "Shared TS Declaration Options"
Cohesion: 0.25
Nodes (8): compilerOptions, declaration, declarationMap, module, moduleResolution, outDir, rootDir, sourceMap

### Community 70 - "AppShell"
Cohesion: 0.17
Nodes (15): AdminRuntimeImagesPage(), AdminUsersPage(), LoginPage(), ProjectsListPage(), ProjectAuditPage(), ProjectDataSourcesPage(), DatasetDetailPage(), DatasetVersionsPage() (+7 more)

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

### Community 76 - "workspace.service.ts"
Cohesion: 0.22
Nodes (15): organizationMemberRoles, organizationMembers, organizations, projectMemberRoles, projectMembers, UserWorkspaceMemberships, WorkspaceOrganizationRef, WorkspaceProjectRef (+7 more)

### Community 78 - "Conflict Resolution Card UI"
Cohesion: 0.46
Nodes (6): ConflictCard(), applyQuickPick(), formatBusinessKey(), formatDisplayValue(), formatInputValue(), ReconciliationConflictsPage()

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

### Community 83 - "versioning.service.ts"
Cohesion: 0.09
Nodes (32): VersioningFacade, buildFilterPredicate(), buildParquetSourceSql(), BuildVersionRowsQueryParams, buildVersionRowsQuerySql(), BuiltVersionRowsSql, escapeLikePattern(), formatTypedSqlLiteral() (+24 more)

### Community 84 - "MinIO Compose Environment"
Cohesion: 0.50
Nodes (5): MINIO_ROOT_PASSWORD, MINIO_ROOT_USER, S3_BUCKET, environment, environment

### Community 86 - "audit-history-view.tsx"
Cohesion: 0.24
Nodes (10): AdminAuditPage(), AuditHistoryInner(), handleApply(), pushFilters(), AuditHistoryView(), AuditHistoryViewProps, FilterState, formatDateTime() (+2 more)

### Community 87 - "audit.controller.ts"
Cohesion: 0.20
Nodes (7): AuditController, auditEventIdParamSchema, AuditQueryDto, auditQuerySchema, isoDatetimeSchema, parseAuditDateParam(), CONFLICT-23: `AC-26` Dynamic `idempotency.ttl_hours` DI Fix & `IDEMPOTENCY_CLEANUP_JOB` Placement (Phase 5 vs Phase 8)

### Community 88 - "WorkspaceFacade"
Cohesion: 0.16
Nodes (3): ResourceScopeRegistry, ReconciliationModule, WorkspaceFacade

### Community 89 - "[versionId]/page.tsx"
Cohesion: 0.22
Nodes (8): coerceScalar(), DatasetVersionDetailPage(), buildDraftFilter(), handleAddFilter(), FILTER_OPS, formatCellValue(), formatDateTime(), summaryNumber()

### Community 93 - "Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)"
Cohesion: 0.22
Nodes (5): IdempotencyModule, Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`), Baseline Conflicts & Protected Core Amendments — v1.5 (Phase 5), Phase 5 Graphify & Baseline Audit Summary, VersionRowFilterDto

### Community 95 - "reconciliation.dto.ts"
Cohesion: 0.24
Nodes (4): bigintId, listConflictsQuerySchema, queryReconciliationItemsBodySchema, resolveConflictsBodySchema

### Community 96 - "OffsetPaginationMeta"
Cohesion: 0.36
Nodes (8): changeRequests, escapeLikePattern(), isPlainObject(), parseJsonSafe(), ChangeRequestItemsPageResponse, OffsetPaginationMeta, QueryChangeRequestItemsRequestDto, QueryChangeRequestItemsResponseDto

### Community 100 - "[csId]/page.tsx"
Cohesion: 0.22
Nodes (7): nextConfig, ChangeSetDetailPage(), csStatusBadgeClass(), EDITABLE_CS_STATUSES, IN_FLIGHT_CS_STATUSES, REJECTABLE_CS_STATUSES, next

## Knowledge Gaps
- **4 isolated node(s):** `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)`, `MVP In-Scope & Out-of-Scope Boundaries`, `3-Scope Permission Catalog (51 Permissions)`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 581 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **24 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `AppError` connect `Dataset Schemas & Rules Service` to `HTTP Pipeline & Idempotency`, `Change Management Facade & Locking`, `Environment Config & Migrations`, `Drizzle Database Schemas`, `IAM Auth & Audit Facades`, `Database Client & Core Tables`, `dataset-api.ts`, `Config & Runtime Images Controller`, `Change Management Schema & Errors`, `Data Intake REST Controller`, `Change Request Service`, `RBAC Permission Guard & Scopes`, `Change Set Service & Locks`, `Reconciliation REST Controller`, `reconciliation.service.ts`, `domain-policy.guard.ts`, `.getSchemaVersionById`, `enums.ts`, `DatasetSchemaVersionDto`, `permission.guard.ts`, `reconciliation-api.ts`, `workspace.service.ts`, `versioning.service.ts`, `audit.controller.ts`, `OffsetPaginationMeta`, `.constructor`?**
  _High betweenness centrality (0.062) - this node is a cross-community bridge._
- **What connects `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)`, `MVP In-Scope & Out-of-Scope Boundaries` to the rest of the system?**
  _4 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Governance Rules & Conflicts` be split into smaller, more focused modules?**
  _Cohesion score 0.054945054945054944 - nodes in this community are weakly interconnected._
- **Why does `RequestWithContext` connect `Change Requests REST Controller` to `HTTP Pipeline & Idempotency`, `Change Management Facade & Locking`, `Database Client & Core Tables`, `Datasets REST Controller`, `Config & Runtime Images Controller`, `Change Management Schema & Errors`, `Data Intake REST Controller`, `Change Sets REST Controller`, `Change Request Service`, `Change Set Service & Locks`, `domain-policy.guard.ts`, `Schemas & Validation Controller`, `Organizations REST Controller`, `Auth REST Controller`, `Projects REST Controller`, `Data Sources REST Controller`, `permission.guard.ts`, `Users REST Controller`, `audit.controller.ts`, `reconciliation.dto.ts`?**
  _High betweenness centrality (0.046) - this node is a cross-community bridge._
- **Should `DatabaseService` be split into smaller, more focused modules?**
  _Cohesion score 0.05257936507936508 - nodes in this community are weakly interconnected._
- **Why does `Baseline Conflicts & Protected Core Amendments — v1.5 (Phase 5)` connect `Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)` to `versioning.service.ts`?**
  _High betweenness centrality (0.045) - this node is a cross-community bridge._
- **Should `Architecture & SRS Baseline` be split into smaller, more focused modules?**
  _Cohesion score 0.08090117767537122 - nodes in this community are weakly interconnected._