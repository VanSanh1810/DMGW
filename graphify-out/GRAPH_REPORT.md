# Graph Report - DMGW  (2026-12-21)

## Corpus Check
- 286 files · ~282,310 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 29 file(s) not represented in the graph (top: (none) 29)

## Summary
- 3045 nodes · 11369 edges · 127 communities (104 shown, 23 thin omitted)
- Extraction: 90% EXTRACTED · 10% INFERRED · 0% AMBIGUOUS · INFERRED: 1095 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `de06fe81`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- AppShell
- Governance Rules & Conflicts
- database.service.ts
- Architecture & SRS Baseline
- HTTP Pipeline & Idempotency
- TransactionContext
- contracts.ts
- API, DB & State Specs
- api-client.ts
- devDependencies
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
- reconciliation-worker.service.ts
- Data Intake REST Controller
- execution-lineage.service.ts
- Change Sets REST Controller
- app.module.ts
- AppError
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
- dev-watch.mjs
- Organizations REST Controller
- transformation-run.service.ts
- change-requests-apply.int-spec.ts
- Auth REST Controller
- Projects REST Controller
- pipeline-api.ts
- Data Sources REST Controller
- transformation-draft.controller.ts
- runner.py
- change-management-worker.service.ts
- dependencies
- backend/package.json
- Backend NPM Scripts
- pipeline-output-materializer.helper.ts
- intake-validator.ts
- ConfigService
- versioning.controller.ts
- Backend TypeScript Config
- Base TypeScript Compiler Options
- Workspace TypeScript Configs
- Web TypeScript Compiler Options
- app-shell.tsx
- [batchId]/page.tsx
- ReconciliationService
- Backend TS Decorator Options
- conflicts/page.tsx
- MinIO Init Compose Service
- Docker Compose Healthchecks
- Shared TS Declaration Options
- permission.guard.ts
- .check
- MinIO Compose Service
- Postgres Test Compose Service
- Redis Compose Service
- E2E TypeScript Config
- versioning-query.helper.ts
- Idempotency Integration Test Stub
- DatabaseService
- postgres
- Postgres Compose Environment
- dataset.facade.ts
- PNPM Workspace Config
- AuditController
- sandbox-reaper.service.ts
- Phase 6 Graphify & Baseline Audit Summary
- audit-history-view.tsx
- .queryVersionRows
- pipeline.controller.ts
- [versionId]/page.tsx
- change-request.service.ts
- lineage/[versionId]/page.tsx
- DockerSandboxRunner
- ReconciliationModule
- versioning-query.helper.spec.ts
- exports/page.tsx
- change-management-api.ts
- RedisService
- Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)
- audit.controller.ts
- docker-socket-proxy
- dev.mjs
- INCIDENTS.md
- 1. Observed Symptoms
- transform.interceptor.ts
- INCIDENT-01: `tsx watch` (`esbuild`) Omits `emitDecoratorMetadata`, Crashing NestJS DI Bootstrap on `dev:api` & `dev:worker`
- CorrelationIdMiddleware
- DatabaseModule
- PipelineWorkerService
- QueueProducerModule
- contracts.spec.ts
- layout.tsx
- ExportController
- UsersController
- permissions.ts
- sandbox-build.mjs
- drizzle-kit
- IdempotencyInterceptor
- PipelineService
- errors-and-config.ts
- INFO-31: Additive Shared Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)
- @types/cookie-parser@^1.4.8
- @types/node@^22.14.0
- typescript@^5.8.2
- ChangeRequestSourceType
- IntakeModule
- 1. Baseline Conflicts & Contract Decisions Requiring Approval

## God Nodes (most connected - your core abstractions)
1. `AppError` - 177 edges
2. `TransactionContext` - 135 edges
3. `RequirePermission()` - 129 edges
4. `@nestjs/common` - 121 edges
5. `DatabaseService` - 104 edges
6. `RequestWithContext` - 98 edges
7. `DatasetFacade` - 88 edges
8. `AppShell()` - 70 edges
9. `ErrorCode` - 70 edges
10. `getEnv()` - 68 edges

## Surprising Connections (you probably didn't know these)
- `Versioning REST API (`modules/versioning` — 4 Immutable Read-Only Endpoints per API Spec §3.3)` --references--> `DuckDbHttpfsService`  [INFERRED]
  docs/governance/PHASE_5_HANDOFF.md → apps/backend/src/core/infrastructure/duckdb/duckdb.module.ts
- `CONFLICT-26: Windows Native Worker <-> Docker Desktop (`docker-socket-proxy`) Bind Mount Path Architecture` --references--> `toDockerBindPath()`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.6_phase6.md → apps/backend/src/core/infrastructure/sandbox/sandbox-path.helper.ts
- `CONFLICT-31: Execution History Flat List & Lazy Lineage Endpoints / Direction Support (`API Spec §3.5/4.5` vs Phase 7 Brief)` --references--> `ConfigFacade`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.7_phase7.md → apps/backend/src/modules/config/facades/config.facade.ts
- `4. Verification` --references--> `WorkerAppModule`  [INFERRED]
  docs/governance/incidents/INCIDENTS_v1.0_dev_runtime.md → apps/backend/src/worker.module.ts
- `3. Phase 5 Exit Criteria Verification (All 6 Gates + Hygiene Passed — Exit Code 0)` --references--> `WorkerAppModule`  [INFERRED]
  docs/governance/PHASE_5_HANDOFF.md → apps/backend/src/worker.module.ts

## Import Cycles
- 2-file cycle: `apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts -> apps/backend/src/core/infrastructure/s3/s3.module.ts -> apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/iam/iam.module.ts`
- 2-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`
- 2-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`
- 2-file cycle: `apps/web/src/providers/app-providers.tsx -> apps/web/src/providers/workspace-context.tsx -> apps/web/src/providers/app-providers.tsx`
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

## Communities (127 total, 23 thin omitted)

### Community 0 - "AppShell"
Cohesion: 0.09
Nodes (45): AdminSystemConfigPage(), formatVal(), parseTypedVal(), AdminRuntimeImagesPage(), AdminUsersPage(), OrganizationDashboardPage(), ProjectsListPage(), ProjectDataSourcesPage() (+37 more)

### Community 1 - "Governance Rules & Conflicts"
Cohesion: 0.05
Nodes (30): DMGW Architecture Rules & Swarm Governance, Baseline Conflicts Archive v1.0 (Phase 0), Baseline Conflicts Archive v1.1 (Phase 1), Baseline Conflicts Archive v1.2 (Phase 2), Baseline Conflicts Archive v1.3 (Phase 3), Baseline Conflicts Archive v1.4 (Phase 4), Baseline Conflicts & Human-in-the-Loop Escalation Log (Master Index), Baseline 53-Table PostgreSQL & Drizzle Schema (+22 more)

### Community 2 - "database.service.ts"
Cohesion: 0.09
Nodes (28): DATABASE_URL_OVERRIDE, DbExecutor, DrizzleDb, TransactionClient, auditEvents, projectConfigs, runtimeImages, systemConfigs (+20 more)

### Community 3 - "Architecture & SRS Baseline"
Cohesion: 0.08
Nodes (39): core/infrastructure Shared Platform Layer, DMGW Dev Infrastructure & Verification Gates, AGENTS.md — DMGW Multi-Agent Swarm Operating Guide, audit Domain Module (AuditFacade), change-management Domain Module (ChangeManagementFacade), config Domain Module (ConfigFacade), dataset Domain Module (DatasetFacade), iam Domain Module (IamFacade) (+31 more)

### Community 4 - "HTTP Pipeline & Idempotency"
Cohesion: 0.07
Nodes (49): AuthenticatedActor, ZodValidationPipe, idempotencyKeys, BeginIdempotencyResult, IDEMPOTENT_META_KEY, IdempotentOptions, AccessTokenPayload, IS_PUBLIC_KEY (+41 more)

### Community 5 - "TransactionContext"
Cohesion: 0.06
Nodes (9): TransactionContext, PipelineFacade, ReconciliationFacade, Baseline Conflicts & Contract Decisions Requiring Approval, CONFLICT-33: Export Idempotency, Lifecycle/Failure S3 Cleanup Reason, `APPROVER` Download Permission & Audit Actions, CONFLICT-34: 90-Day Retention Cron Scope (`DATA_BATCH` vs `CHANGE_SET` Error Reports, Terminal Runs Guard & Audit Granularity), CONFLICT-35: Preliminary `AC-01` → `AC-26` Audit & 2 Minor Acceptance Test Coverage Gaps (`AC-12` & `AC-22`), 5. Readiness & Boundaries for Phase 6 (Transformation Foundation) (+1 more)

### Community 6 - "contracts.ts"
Cohesion: 0.04
Nodes (56): ApiPaginatedResponse, AsyncAcceptedPayload, AuthMeOrganizationDto, AuthMeProjectDto, BigIntId, CrDeleteDecisionDto, CreateDatasetRequestDto, CreateDataSourceRequestDto (+48 more)

### Community 7 - "API, DB & State Specs"
Cohesion: 0.09
Nodes (30): API Group 1: Authentication & Permission Catalog (6 Endpoints), API Group 2B: Dataset, DataSource, Validation Rules, Schema & DatasetVersion (18 Endpoints), Standard Error Envelope & Error Codes (API-1C), API Group 3: Data Intake, Reconciliation, Change Request & Change Set (33 Endpoints), 3-Scope Permission Catalog (51 Permissions), API Group 4: Pipeline DAG, Transformation, Runs/Draft, Lineage, Audit & Export (32 Endpoints), DMGW REST API Specification v1.0, API Group 2A: Users, Organizations, Projects, Config & Runtime Images (24 Endpoints) (+22 more)

### Community 8 - "api-client.ts"
Cohesion: 0.10
Nodes (31): LoginPage(), ApiClientError, apiRequest(), ApiRequestOptions, apiRequestWithMeta(), executeApiFetch(), generateIdempotencyKey(), getAccessToken() (+23 more)

### Community 9 - "devDependencies"
Cohesion: 0.11
Nodes (19): devDependencies, jest@^29.7.0, @nestjs/testing@^12.0.0, rimraf@^6.0.1, supertest@^7.1.0, ts-jest@^29.2.5, tsx@^4.19.3, @types/express@^5.0.1 (+11 more)

### Community 10 - "Environment Config & Migrations"
Cohesion: 0.12
Nodes (30): AppEnv, booleanFromEnv, envSchema, getEnv(), loadEnv(), runMigrations(), seedDatabase(), SeedOptions (+22 more)

### Community 11 - "ref_node_crypto"
Cohesion: 0.07
Nodes (28): BOOTSTRAP_ADMIN_CREDENTIALS, loginAsBootstrapAdmin(), loginViaUi(), redisGet(), startWorkerProcess(), waitForRedisHeartbeat(), devDependencies, @dmgw/shared@workspace:* (+20 more)

### Community 12 - "Root Workspace Tooling Manifest"
Cohesion: 0.05
Nodes (45): devDependencies, cross-env@^7.0.3, eslint@^9.24.0, eslint-config-prettier@^10.1.2, @eslint/js@^9.24.0, globals@^16.0.0, prettier@^3.5.3, rimraf@^6.0.1 (+37 more)

### Community 13 - "dataset.facade.ts"
Cohesion: 0.24
Nodes (19): bigintId, bigintIdentityPk, datasets, datasetSchemaVersions, dataSources, permissions, refreshTokens, rolePermissions (+11 more)

### Community 14 - "Web App Package Manifest"
Cohesion: 0.06
Nodes (40): dependencies, @dmgw/shared@workspace:*, next@^15.3.2, react@^19.1.0, react-dom@^19.1.0, @tanstack/react-query@^5.74.0, zod@^3.24.2, devDependencies (+32 more)

### Community 15 - ".getUsersByIds"
Cohesion: 0.12
Nodes (6): DatasetsService, ExportService, VersioningService, DatasetDto, DatasetSchemaVersionSummaryDto, DatasetVersionProvenanceDto

### Community 16 - "worker.module.ts"
Cohesion: 0.06
Nodes (24): DuckDbModule, buildBullMqConnectionOptions(), RedisModule, S3Module, SandboxModule, bootstrap(), bootstrap(), ZombieLockRescueService (+16 more)

### Community 17 - "Datasets REST Controller"
Cohesion: 0.12
Nodes (4): DatasetsController, createDatasetSchema, listDatasetsQuerySchema, updateDatasetSchema

### Community 18 - ".getUserById"
Cohesion: 0.13
Nodes (10): AuthService, hashToken(), parseExpiresInSeconds(), UsersService, AddMemberRequestDto, CreateUserRequestDto, UpdateMemberRequestDto, UpdateUserRequestDto (+2 more)

### Community 21 - ".executeApply"
Cohesion: 0.14
Nodes (4): ChangeManagementWorkerService, parseJsonValue(), summarizeValidationFindings(), DatasetSchemaVersionDto

### Community 22 - "reconciliation-worker.service.ts"
Cohesion: 0.08
Nodes (52): canonicalizeJson(), OpenCompetingProposal, buildNormalizedFullRecord(), compareCrOrder(), CrRecordMutation, extractImportCrMutations(), extractManualCrMutations(), loadRowsIntoValidationTable() (+44 more)

### Community 23 - "Data Intake REST Controller"
Cohesion: 0.09
Nodes (8): IntakeController, bigintId, dataBatchStatusEnum, importModeEnum, listImportsQuerySchema, scalarValue, sourceScopeSchema, uploadImportBodySchema

### Community 24 - "execution-lineage.service.ts"
Cohesion: 0.09
Nodes (12): ExecutionLineageController, ExpandLineageBodyInput, ListExecutionsQueryInput, assertLineageExpandGuards(), decodeLineageCursor(), encodeLineageCursor(), ExecutionLineageService, isVersionDeduplicated() (+4 more)

### Community 26 - "app.module.ts"
Cohesion: 0.34
Nodes (7): IDEMPOTENCY_TTL_RESOLVER, AuditModule, ChangeManagementModule, ConfigModule, DatasetModule, IamModule, WorkspaceModule

### Community 27 - "AppError"
Cohesion: 0.11
Nodes (15): AppError, ChangeRequestService, escapeLikePattern(), isPlainObject(), itemCompositeKey(), parseJsonSafe(), assertDependencyManifestAllowed(), assertExplicitInputVersionsMatchContract() (+7 more)

### Community 28 - "WorkspaceService"
Cohesion: 0.13
Nodes (4): WorkspaceService, AuditEventDto, CreateOrganizationRequestDto, OrganizationDto

### Community 29 - "Change Set Service & Locks"
Cohesion: 0.26
Nodes (3): ChangeSetService, ChangeSetDto, ChangeSetMemberDto

### Community 30 - "environment"
Cohesion: 0.08
Nodes (24): environment, AUTH, BUILD, COMMIT, CONFIGS, CONTAINERS, DISTRIBUTION, EVENTS (+16 more)

### Community 31 - "reconciliation.controller.ts"
Cohesion: 0.16
Nodes (6): ReconciliationController, bigintId, listConflictsQuerySchema, listReconciliationsQuerySchema, queryReconciliationItemsBodySchema, resolveConflictsBodySchema

### Community 33 - ".recordEvent"
Cohesion: 0.10
Nodes (8): SchemasService, PipelineGraphService, MutationContext, isContainerExpired(), CreateDatasetSchemaRequestDto, PipelineGraphDto, UpdateDatasetSchemaRequestDto, ValidationRuleDto

### Community 34 - "Shared Package Manifest"
Cohesion: 0.10
Nodes (23): devDependencies, jest@^29.7.0, rimraf@^6.0.1, ts-jest@^29.2.5, @types/jest@^29.5.14, typescript@^5.8.2, exports, jest (+15 more)

### Community 35 - "export.service.ts"
Cohesion: 0.20
Nodes (13): buildSafeExportFileName(), DeliveryFileMetadata, escapeCsvField(), ExportSchemaSpec, serializeCellForCsv(), serializeCellForXlsx(), serializeDateValue(), serializeJsonValue() (+5 more)

### Community 36 - "IntakeFacade"
Cohesion: 0.11
Nodes (8): IntakeService, DataBatchDto, DataBatchProfileDto, DataSourceDto, UpdateDataSourceRequestDto, ValidationErrorSummaryDto, ValidationRunDto, DataSourceStatus

### Community 37 - "domain-policy.guard.ts"
Cohesion: 0.22
Nodes (12): hashRequestPayload(), AntiSelfApprovalPolicy, DomainPolicy, DomainPolicyContext, DraftPublishPolicy, DomainPolicyName, DomainPolicyRequirement, REQUIRE_DOMAIN_POLICY_KEY (+4 more)

### Community 38 - "Schemas & Validation Controller"
Cohesion: 0.11
Nodes (16): Idempotent(), SchemasController, bigintId, codeString, createDatasetSchemaSchema, createValidationRuleSchema, createValidationRuleVersionSchema, dataSourceStatusEnum (+8 more)

### Community 39 - "pipeline.dto.ts"
Cohesion: 0.12
Nodes (7): TransformationRunController, ExecuteTransformationBodyInput, GetTransformationRunLogsQueryInput, ListTransformationRunsQueryInput, TransformationRunService, TransformationRunDto, TransformationRunLogsResponseDto

### Community 40 - "dev-watch.mjs"
Cohesion: 0.14
Nodes (15): attachTscStream(), BACKEND_DIR, prefixStream(), requestedTargets, require, restartChain, restartTargets(), ROOT_DIR (+7 more)

### Community 42 - "transformation-run.service.ts"
Cohesion: 0.11
Nodes (37): executionInputs, executionOutputs, executions, pipelineNodes, pipelines, pipelineVersionEdges, pipelineVersionNodes, pipelineVersions (+29 more)

### Community 43 - "change-requests-apply.int-spec.ts"
Cohesion: 0.09
Nodes (20): AppModule, QueueProducerService, IntakeWorkerService, ReconciliationWorkerService, WorkerAppModule, DataHeavyProcessor, TestUser, PASSTHROUGH_TRANSFORM_CODE (+12 more)

### Community 46 - "pipeline-api.ts"
Cohesion: 0.08
Nodes (28): WorkspaceOrganizationRef, ExecutionsListContent(), formatDateTime(), ProjectExecutionsPage(), formatCellValue(), formatDateTime(), parseChangedTargetsFromError(), parseValidationSummary() (+20 more)

### Community 47 - "Data Sources REST Controller"
Cohesion: 0.12
Nodes (4): DataSourcesController, createDataSourceSchema, listDataSourcesQuerySchema, updateDataSourceSchema

### Community 48 - "transformation-draft.controller.ts"
Cohesion: 0.11
Nodes (12): TransformationDraftController, bigintId, draftOutputRowFilterOpSchema, executeTransformationBodySchema, PublishDraftBodyInput, publishDraftBodySchema, QueryDraftOutputRowsBodyInput, queryDraftOutputRowsBodySchema (+4 more)

### Community 49 - "runner.py"
Cohesion: 0.14
Nodes (8): build_safe_builtins(), restricted_import(), safe_getattr(), check_ast(), flush_and_exit(), ImportGuardError, main(), OutputContractError

### Community 50 - "change-management-worker.service.ts"
Cohesion: 0.07
Nodes (31): DuckDbEphemeralFactory, EphemeralDuckDbContext, S3Service, UploadStreamResult, writeErrorReportCsv(), BROKEN_NULL_AMOUNT_CODE, TestUser, VALID_FAN_OUT_CODE (+23 more)

### Community 51 - "dependencies"
Cohesion: 0.09
Nodes (22): dependencies, @aws-sdk/client-s3@^3.900.0, bcryptjs@^3.0.2, bullmq@^5.50.0, cookie-parser@^1.4.7, dotenv@^16.4.7, drizzle-orm@^0.45.0, @duckdb/node-api@1.4.5-r.1 (+14 more)

### Community 52 - "backend/package.json"
Cohesion: 0.14
Nodes (13): @dmgw/shared@workspace:*, ioredis@^5.6.1, multer@^2.5.0, zod@^3.24.2, @types/supertest@^6.0.3, @dmgw/shared, zod, name (+5 more)

### Community 53 - "Backend NPM Scripts"
Cohesion: 0.14
Nodes (14): scripts, build, clean, db:migrate, db:seed, dev:api, dev:backend, dev:worker (+6 more)

### Community 54 - "pipeline-output-materializer.helper.ts"
Cohesion: 0.27
Nodes (14): buildVarcharCastExpr(), computeFileSha256(), extractExecTestPreview(), loadParquetIntoRawBatchTable(), materializeCanonicalParquet(), normalizeJsonValue(), quoteIdent(), quoteLiteral() (+6 more)

### Community 55 - "intake-validator.ts"
Cohesion: 0.21
Nodes (19): cellValueToString(), convertXlsxToNormalizedCsv(), CorruptFileError, csvEscape(), loadBatchFileIntoDuckDb(), prepareCsvFile(), quoteIdent(), quoteLiteral() (+11 more)

### Community 56 - "ConfigService"
Cohesion: 0.28
Nodes (4): ConfigService, PatchSystemConfigItemDto, RuntimeImageDto, SystemConfigDto

### Community 57 - "versioning.controller.ts"
Cohesion: 0.15
Nodes (3): VersioningController, ListVersionsQueryInput, QueryVersionRowsBodyInput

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
Cohesion: 0.15
Nodes (30): nextConfig, SOURCE_TYPE_PRESETS, CHANGE_TYPE_FILTERS, CR_STATUS_OPTIONS, SOURCE_TYPE_OPTIONS, EDITABLE_CS_STATUSES, IN_FLIGHT_CS_STATUSES, REJECTABLE_CS_STATUSES (+22 more)

### Community 63 - "[batchId]/page.tsx"
Cohesion: 0.16
Nodes (15): batchBadgeClass(), BatchDetailPage(), formatBytes(), formatSourceScope(), NON_TERMINAL_STATUSES, RECONCILIATION_IN_FLIGHT, reconciliationBadgeClass(), runBadgeClass() (+7 more)

### Community 64 - "ReconciliationService"
Cohesion: 0.23
Nodes (4): ReconciliationService, ConflictCardProps, ReconciliationConflictDto, ReconciliationDto

### Community 65 - "Backend TS Decorator Options"
Cohesion: 0.25
Nodes (8): compilerOptions, declaration, emitDecoratorMetadata, experimentalDecorators, module, moduleResolution, outDir, sourceMap

### Community 66 - "conflicts/page.tsx"
Cohesion: 0.20
Nodes (13): ConflictCard(), applyQuickPick(), formatBusinessKey(), formatDisplayValue(), formatInputValue(), CLASSIFICATION_OPTIONS, classificationBadgeClass(), formatSourceScope() (+5 more)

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
Cohesion: 0.13
Nodes (12): PermissionGuard, ResolvedResourceScope, ResourceScopeRegistry, ResourceScopeResolverFn, REQUIRE_PERMISSION_KEY, ResourceScopeType, SecurityModule, INFO-26: Additive `ResourceScopeType` Union Values (`apps/backend/src/core/security/security.decorators.ts`) (+4 more)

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
Cohesion: 0.49
Nodes (9): buildFilterPredicate(), buildVersionRowsQuerySql(), BuiltVersionRowsSql, escapeLikePattern(), formatTypedSqlLiteral(), isValidCalendarDate(), quoteSqlIdent(), quoteSqlLiteral() (+1 more)

### Community 78 - "DatabaseService"
Cohesion: 0.05
Nodes (20): JsonLoggerService, DatabaseService, DuckDbHttpfsService, IdempotencyService, ArtifactCleanupService, AuditFacade, ChangeManagementFacade, ConfigFacade (+12 more)

### Community 79 - "postgres"
Cohesion: 0.17
Nodes (11): container_name, image, ports, restart, volumes, services, postgres, volumes (+3 more)

### Community 80 - "Postgres Compose Environment"
Cohesion: 0.53
Nodes (6): POSTGRES_DB, POSTGRES_PASSWORD, POSTGRES_USER, TZ, environment, environment

### Community 81 - "dataset.facade.ts"
Cohesion: 0.33
Nodes (7): schemaVersionValidationRules, validationRules, validationRuleVersions, VALID_DATA_TYPES, SchemaFieldDefinitionDto, UpdateDatasetRequestDto, DatasetStatus

### Community 82 - "PNPM Workspace Config"
Cohesion: 0.33
Nodes (5): allowBuilds, esbuild, msgpackr-extract, @scarf/scarf, packages

### Community 83 - "AuditController"
Cohesion: 0.13
Nodes (9): IdempotencyModule, AuditController, Baseline Conflicts & Protected Core Amendments — v1.5 (Phase 5), CONFLICT-20: Exact Filter / Projection / Sort Contract for `POST /api/v1/versions/:versionId/rows/query` (`API-2B`), CONFLICT-21: `GET /api/v1/versions/:versionId/changes` — Metadata & Provenance Summary vs Synchronous Parquet-to-Parquet Diff, CONFLICT-22: Audit Query Parameters, Single-Event Detail Endpoint & Scope-Aware UI Routes, CONFLICT-23: `AC-26` Dynamic `idempotency.ttl_hours` DI Fix & `IDEMPOTENCY_CLEANUP_JOB` Placement (Phase 5 vs Phase 8), Conflicts & Decisions Requiring Human Approval (+1 more)

### Community 84 - "sandbox-reaper.service.ts"
Cohesion: 0.08
Nodes (16): resetEnvCache(), DockerCreateContainerPayload, DockerHttpResponse, demuxDockerLogStream(), DemuxedDockerLogEntry, resolveSandboxWorkRoot(), toDockerBindPath(), ManagedSandboxContainerInfo (+8 more)

### Community 85 - "Phase 6 Graphify & Baseline Audit Summary"
Cohesion: 0.22
Nodes (4): PipelineModule, VersioningModule, INFO-25: Additive Shared Contracts & Circular DI Prevention (`graphify`-Verified), Phase 6 Graphify & Baseline Audit Summary

### Community 86 - "audit-history-view.tsx"
Cohesion: 0.20
Nodes (12): AdminAuditPage(), ProjectAuditPage(), AuditHistoryInner(), handleApply(), pushFilters(), AuditHistoryView(), AuditHistoryViewProps, FilterState (+4 more)

### Community 87 - ".queryVersionRows"
Cohesion: 0.17
Nodes (8): escapeSqlLiteral(), BuildVersionRowsQueryParams, 1. Phase 7 Deliverables Tree (Added & Updated Files), 2. Backend Phase 7 REST API Surface (+17 Endpoints — 31 Total in `modules/pipeline`), 3. Phase 7 Exit Criteria Verification (All Gates + Hygiene Passed — Exit Code 0), 4. `graphify` Knowledge Graph Reference for Phase 8, Phase 7 Handoff Report — Pipeline DAG, Draft/Publish & Lineage Ready for Phase 8 Swarm, QueryVersionRowsRequestDto

### Community 88 - "pipeline.controller.ts"
Cohesion: 0.08
Nodes (31): bigintId, expandLineageBodySchema, GetPipelineGraphQueryInput, getPipelineGraphQuerySchema, listExecutionsQuerySchema, ListPipelineVersionsQueryInput, listPipelineVersionsQuerySchema, listTransformerExecutionsQuerySchema (+23 more)

### Community 89 - "[versionId]/page.tsx"
Cohesion: 0.22
Nodes (8): coerceScalar(), DatasetVersionDetailPage(), buildDraftFilter(), handleAddFilter(), FILTER_OPS, formatCellValue(), formatDateTime(), summaryNumber()

### Community 90 - "change-request.service.ts"
Cohesion: 0.09
Nodes (30): approvals, changeRequestItems, changeRequests, changeSetMembers, changeSets, crDeleteDecisions, reconciliationConflicts, reconciliations (+22 more)

### Community 91 - "lineage/[versionId]/page.tsx"
Cohesion: 0.43
Nodes (7): DatasetVersionLineagePage(), ExecutionPill(), LineageViewerContent(), handleExpand(), renderNodeBranch(), toggleCollapse(), OriginStopPill()

### Community 92 - "DockerSandboxRunner"
Cohesion: 0.08
Nodes (18): DockerSandboxRunner, enqueue(), flushLines(), SandboxRunnerPort, Baseline Conflicts & Protected Core Amendments — v1.6 (Phase 6), CONFLICT-25: `transformation_runs.status` Canonical Enum (`SUCCESS`), JSONB Contracts (`dependencyManifest` / `inputContract` / `outputContract`), Import Guard Policy & Default `runtime_images` Seed, CONFLICT-26: Windows Native Worker <-> Docker Desktop (`docker-socket-proxy`) Bind Mount Path Architecture, CONFLICT-27: `docker-socket-proxy` Security Surface, API `/health` Isolation & Additive `SandboxRunnerPort` Contract (+10 more)

### Community 94 - "versioning-query.helper.spec.ts"
Cohesion: 0.17
Nodes (11): listVersionsQuerySchema, queryBooleanSchema, queryVersionRowsBodySchema, scalarFilterValueSchema, versionRowFilterOpSchema, buildParquetSourceSql(), normalizeCellValue(), normalizeDuckDbVersionRows() (+3 more)

### Community 95 - "exports/page.tsx"
Cohesion: 0.39
Nodes (6): DatasetExportsContent(), DatasetExportsPage(), deliveryStatusBadgeClass(), formatDateTime(), formatFileSize(), versioningApi

### Community 96 - "change-management-api.ts"
Cohesion: 0.09
Nodes (22): RawCsProvenance, fetchWithAuth(), doFetch(), parseRawErrorResponse(), postJsonEnvelope(), SubmitChangeRequestResponse, AddChangeRequestItemsDto, AddChangeSetMembersRequestDto (+14 more)

### Community 98 - "Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)"
Cohesion: 0.13
Nodes (14): VersionRowsPageResponse, Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`), 1. Phase 5 Deliverables Tree (Added & Updated Files), 2. Backend API, Worker & AC-24/AC-26 Summary, 3. Phase 5 Exit Criteria Verification (All 6 Gates + Hygiene Passed — Exit Code 0), 4. `graphify` Knowledge Graph Reference for Phases 6–8, Audit REST API & Idempotency Maintenance (`modules/audit` & `core/infrastructure/idempotency`), Phase 5 Handoff Report — Versioning & Audit Ready for Phase 6 Swarm (+6 more)

### Community 99 - "audit.controller.ts"
Cohesion: 0.52
Nodes (5): auditEventIdParamSchema, AuditQueryDto, auditQuerySchema, isoDatetimeSchema, parseAuditDateParam()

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

### Community 108 - "PipelineWorkerService"
Cohesion: 0.25
Nodes (10): buildExitCodeErrorSummary(), PipelineWorkerService, toPositiveNumber(), truncate(), 2. Additive Protected Core & Cross-Module Facade Amendments (Traceability Notes), Baseline Conflicts & Technical Amendments — v1.7 (Phase 7: Pipeline DAG, `EXEC_TEST` Preview, Draft/Publish & Lazy Lineage), INFO-29: Zero Changes to `runtime/python-sandbox/` (`dmgw-py-runtime:1.0.0`), TransformationOutputContract (+2 more)

### Community 110 - "contracts.spec.ts"
Cohesion: 0.07
Nodes (34): DraftOutputRowsPageResponse, INFO-27: Additive `@dmgw/shared` Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`), ARTIFACT_CLEANUP_SWEEP_JOB, CancelTransformationRunResponseDto, CreatePipelineRequestDto, CreateTransformationVersionRequestDto, CreateTransformerNodeRequestDto, CS_APPLY_JOB (+26 more)

### Community 111 - "layout.tsx"
Cohesion: 0.40
Nodes (4): metadata, RootLayout(), AppProviders(), WorkspaceProvider()

### Community 112 - "ExportController"
Cohesion: 0.09
Nodes (11): ExportController, CreateExportBodyInput, ListExportsQueryInput, 1. Phase 8 Deliverables Summary, 2. Final MVP Verification Gate Results (All Exit 0), 3. Knowledge Graph (`graphify`) Final Sync, 4. MVP Completion & Local Operations Quickstart, B. Backend API — Export & Delivery in `versioning` Module (`Wave 2A`) (+3 more)

### Community 114 - "permissions.ts"
Cohesion: 0.33
Nodes (4): DEFAULT_ROLE_DEFINITIONS, DefaultRoleDefinition, PERMISSION_CATALOG, PermissionCatalogItem

### Community 115 - "sandbox-build.mjs"
Cohesion: 0.33
Nodes (3): build, inspect, ROOT

### Community 118 - "PipelineService"
Cohesion: 0.13
Nodes (7): TransformationController, ListPipelinesQueryInput, ListTransformationVersionsQueryInput, PipelineService, PipelineDto, TransformationVersionDto, TransformationVersionSummaryDto

### Community 120 - "INFO-31: Additive Shared Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)"
Cohesion: 0.22
Nodes (15): createExportBodySchema, listExportsQuerySchema, CONFLICT-32: Delivery Metadata Contract (`SRS §12.2` / `AC-25` vs `deliveries` DDL & API Spec §3.5) + XLSX/CSV Metadata Embedding, INFO-31: Additive Shared Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`), A. Shared Contracts & Protected Core Amendments (`Wave 1`), CreateExportRequestDto, DeliveryArtifactDto, DeliveryDetailDto (+7 more)

### Community 124 - "ChangeRequestSourceType"
Cohesion: 0.50
Nodes (4): RawCrProvenance, DatasetVersionChangeRequestProvenanceDto, MissingEligibleChangeRequestDto, ChangeRequestSourceType

### Community 129 - "1. Baseline Conflicts & Contract Decisions Requiring Approval"
Cohesion: 0.33
Nodes (6): 1. Baseline Conflicts & Contract Decisions Requiring Approval, CONFLICT-28: Canonical Transformation Draft Lifecycle, Physical Schema & Endpoint Paths (Single Current Draft vs Status-Based Drafts), CONFLICT-29: Pipeline DAG `PUT /graph` & `PATCH /layout` Payload Contract, Edge Rules & `EXECUTE` Preconditions, CONFLICT-31: Execution History Flat List & Lazy Lineage Endpoints / Direction Support (`API Spec §3.5/4.5` vs Phase 7 Brief), SavePipelineGraphRequestDto, UpdatePipelineLayoutRequestDto

## Knowledge Gaps
- **5 isolated node(s):** `RFC-4180`, `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)`, `MVP In-Scope & Out-of-Scope Boundaries`, `3-Scope Permission Catalog (51 Permissions)`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 776 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **23 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `AppError` connect `AppError` to `database.service.ts`, `HTTP Pipeline & Idempotency`, `TransactionContext`, `Environment Config & Migrations`, `dataset.facade.ts`, `.getUsersByIds`, `.getUserById`, `.executeApply`, `execution-lineage.service.ts`, `WorkspaceService`, `Change Set Service & Locks`, `.recordEvent`, `IntakeFacade`, `domain-policy.guard.ts`, `pipeline.dto.ts`, `transformation-run.service.ts`, `transformation-draft.controller.ts`, `change-management-worker.service.ts`, `ConfigService`, `ReconciliationService`, `permission.guard.ts`, `versioning-query.helper.ts`, `DatabaseService`, `dataset.facade.ts`, `.queryVersionRows`, `change-request.service.ts`, `versioning-query.helper.spec.ts`, `audit.controller.ts`, `PipelineService`?**
  _High betweenness centrality (0.064) - this node is a cross-community bridge._
- **Are the 4 inferred relationships involving `TransactionContext` (e.g. with `Phase 5 Graphify & Baseline Audit Summary` and `CONFLICT-33: Export Idempotency, Lifecycle/Failure S3 Cleanup Reason, `APPROVER` Download Permission & Audit Actions`) actually correct?**
  _`TransactionContext` has 4 INFERRED edges - model-reasoned connections that need verification._
- **What connects `RFC-4180`, `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)` to the rest of the system?**
  _5 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `AppShell` be split into smaller, more focused modules?**
  _Cohesion score 0.08514013749338974 - nodes in this community are weakly interconnected._
- **Why does `RequestWithContext` connect `Change Requests REST Controller` to `HTTP Pipeline & Idempotency`, `Environment Config & Migrations`, `Datasets REST Controller`, `ConfigController`, `Data Intake REST Controller`, `Change Sets REST Controller`, `AppError`, `WorkspaceService`, `Change Set Service & Locks`, `reconciliation.controller.ts`, `PipelineController`, `domain-policy.guard.ts`, `Schemas & Validation Controller`, `pipeline.dto.ts`, `Organizations REST Controller`, `Auth REST Controller`, `Projects REST Controller`, `Data Sources REST Controller`, `transformation-draft.controller.ts`, `permission.guard.ts`, `pipeline.controller.ts`, `change-request.service.ts`, `audit.controller.ts`, `ExportController`, `UsersController`?**
  _High betweenness centrality (0.058) - this node is a cross-community bridge._
- **Should `Governance Rules & Conflicts` be split into smaller, more focused modules?**
  _Cohesion score 0.05348101265822785 - nodes in this community are weakly interconnected._
- **Why does `Baseline Conflicts & Human-in-the-Loop Escalation Log (Master Index)` connect `Governance Rules & Conflicts` to `Environment Config & Migrations`, `AuditController`, `DockerSandboxRunner`, `INCIDENTS.md`, `PipelineWorkerService`?**
  _High betweenness centrality (0.057) - this node is a cross-community bridge._