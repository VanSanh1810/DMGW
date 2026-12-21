# Graph Report - DMGW  (2026-12-21)

## Corpus Check
- 266 files · ~255,788 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 29 file(s) not represented in the graph (top: (none) 29)

## Summary
- 3003 nodes · 10379 edges · 113 communities (95 shown, 18 thin omitted)
- Extraction: 91% EXTRACTED · 9% INFERRED · 0% AMBIGUOUS · INFERRED: 947 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `90286dbf`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- src/index.ts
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
- dev.mjs
- Root Workspace Tooling Manifest
- drizzle-orm
- Web App Package Manifest
- DatasetsService
- worker.module.ts
- Datasets REST Controller
- AppError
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
- backend/package.json
- IntakeFacade
- domain-policy.guard.ts
- Schemas & Validation Controller
- pipeline.dto.ts
- contracts.spec.ts
- Organizations REST Controller
- transformation-run.service.ts
- change-request.service.ts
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
- AppShell
- Batch Detail UI Page
- ReconciliationService
- Backend TS Decorator Options
- [reconciliationId]/page.tsx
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
- Conflict Resolution Card UI
- postgres
- Postgres Compose Environment
- sandbox-reaper.service.spec.ts
- PNPM Workspace Config
- Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)
- sandbox-reaper.service.ts
- .createVersion
- audit-history-view.tsx
- imports/page.tsx
- pipeline.controller.ts
- [versionId]/page.tsx
- config.service.ts
- lineage/[versionId]/page.tsx
- INFO-24: Security Scope Union & Controller-Free Worker Wiring
- ReconciliationModule
- backend/package.json
- database.service.ts
- change-management-api.ts
- DuckDbModule
- RedisModule
- S3Module
- docker-socket-proxy
- ts-jest@^29.2.5
- schemas/page.tsx
- HttpExceptionFilter
- transform.interceptor.ts
- @types/node@^22.14.0
- CorrelationIdMiddleware
- DatabaseModule
- QueueProducerModule
- INFO-27: Additive `@dmgw/shared` Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)
- seed.ts
- drizzle-kit
- ioredis

## God Nodes (most connected - your core abstractions)
1. `AppError` - 172 edges
2. `TransactionContext` - 126 edges
3. `RequirePermission()` - 124 edges
4. `@nestjs/common` - 114 edges
5. `RequestWithContext` - 95 edges
6. `DatabaseService` - 94 edges
7. `DatasetFacade` - 78 edges
8. `AppShell()` - 67 edges
9. `getEnv()` - 65 edges
10. `useAuth()` - 63 edges

## Surprising Connections (you probably didn't know these)
- `CONFLICT-31: Execution History Flat List & Lazy Lineage Endpoints / Direction Support (`API Spec §3.5/4.5` vs Phase 7 Brief)` --references--> `ConfigFacade`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.7_phase7.md → apps/backend/src/modules/config/facades/config.facade.ts
- `3. Phase 5 Exit Criteria Verification (All 6 Gates + Hygiene Passed — Exit Code 0)` --references--> `WorkerAppModule`  [INFERRED]
  docs/governance/PHASE_5_HANDOFF.md → apps/backend/src/worker.module.ts
- `3. Phase 6 Exit Criteria Verification (All Gates + Hygiene Passed — Exit Code 0)` --references--> `WorkerAppModule`  [INFERRED]
  docs/governance/PHASE_6_HANDOFF.md → apps/backend/src/worker.module.ts
- `Versioning REST API (`modules/versioning` — 4 Immutable Read-Only Endpoints per API Spec §3.3)` --references--> `DuckDbHttpfsService`  [INFERRED]
  docs/governance/PHASE_5_HANDOFF.md → apps/backend/src/core/infrastructure/duckdb/duckdb.module.ts
- `CONFLICT-26: Windows Native Worker <-> Docker Desktop (`docker-socket-proxy`) Bind Mount Path Architecture` --references--> `toDockerBindPath()`  [INFERRED]
  docs/governance/conflicts/CONFLICTS_v1.6_phase6.md → apps/backend/src/core/infrastructure/sandbox/sandbox-path.helper.ts

## Import Cycles
- 2-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`
- 2-file cycle: `apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/reconciliation/reconciliation.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/change-management/change-management.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/change-management/change-management.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/versioning/versioning.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts`
- 2-file cycle: `apps/backend/src/modules/iam/iam.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/iam/iam.module.ts`
- 2-file cycle: `apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts -> apps/backend/src/core/infrastructure/s3/s3.module.ts -> apps/backend/src/core/infrastructure/s3/artifact-cleanup.service.ts`
- 2-file cycle: `apps/web/src/providers/app-providers.tsx -> apps/web/src/providers/workspace-context.tsx -> apps/web/src/providers/app-providers.tsx`
- 3-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/pipeline/pipeline.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
- 3-file cycle: `apps/backend/src/modules/audit/audit.module.ts -> apps/backend/src/modules/workspace/workspace.module.ts -> apps/backend/src/modules/dataset/dataset.module.ts -> apps/backend/src/modules/audit/audit.module.ts`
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

## Communities (113 total, 18 thin omitted)

### Community 0 - "src/index.ts"
Cohesion: 0.14
Nodes (22): AdminSystemConfigPage(), formatVal(), parseTypedVal(), AdminRuntimeImagesPage(), AdminUsersPage(), OrganizationDashboardPage(), SOURCE_TYPE_PRESETS, DOMAIN_TYPE_PRESETS (+14 more)

### Community 1 - "Governance Rules & Conflicts"
Cohesion: 0.05
Nodes (30): DMGW Architecture Rules & Swarm Governance, Baseline Conflicts Archive v1.0 (Phase 0), Baseline Conflicts Archive v1.1 (Phase 1), Baseline Conflicts Archive v1.2 (Phase 2), Baseline Conflicts Archive v1.3 (Phase 3), Baseline Conflicts Archive v1.4 (Phase 4), Baseline Conflicts & Human-in-the-Loop Escalation Log (Master Index), Baseline 53-Table PostgreSQL & Drizzle Schema (+22 more)

### Community 2 - "DatabaseService"
Cohesion: 0.05
Nodes (22): DatabaseService, auditEvents, QueueProducerService, ArtifactCleanupService, auditEventIdParamSchema, AuditQueryDto, auditQuerySchema, isoDatetimeSchema (+14 more)

### Community 3 - "Architecture & SRS Baseline"
Cohesion: 0.08
Nodes (39): core/infrastructure Shared Platform Layer, DMGW Dev Infrastructure & Verification Gates, AGENTS.md — DMGW Multi-Agent Swarm Operating Guide, audit Domain Module (AuditFacade), change-management Domain Module (ChangeManagementFacade), config Domain Module (ConfigFacade), dataset Domain Module (DatasetFacade), iam Domain Module (IamFacade) (+31 more)

### Community 4 - "HTTP Pipeline & Idempotency"
Cohesion: 0.09
Nodes (35): AuthenticatedActor, ZodValidationPipe, Idempotent(), RequireDomainPolicy(), approveActionBodySchema, rejectReasonBodySchema, createRuntimeImageSchema, patchProjectConfigSchema (+27 more)

### Community 5 - "TransactionContext"
Cohesion: 0.06
Nodes (7): TransactionContext, reconciliationConflicts, reconciliations, PipelineFacade, ReconciliationFacade, 5. Readiness & Boundaries for Phase 6 (Transformation Foundation), ImportChangeRequestSummaryDto

### Community 6 - "contracts.ts"
Cohesion: 0.03
Nodes (78): ApiPaginatedResponse, ARTIFACT_CLEANUP_SWEEP_JOB, AsyncAcceptedPayload, AuditEventListQueryDto, BigIntId, CancelTransformationRunResponseDto, CreateDatasetRequestDto, CreateDatasetSchemaRequestDto (+70 more)

### Community 7 - "API, DB & State Specs"
Cohesion: 0.09
Nodes (30): API Group 1: Authentication & Permission Catalog (6 Endpoints), API Group 2B: Dataset, DataSource, Validation Rules, Schema & DatasetVersion (18 Endpoints), Standard Error Envelope & Error Codes (API-1C), API Group 3: Data Intake, Reconciliation, Change Request & Change Set (33 Endpoints), 3-Scope Permission Catalog (51 Permissions), API Group 4: Pipeline DAG, Transformation, Runs/Draft, Lineage, Audit & Export (32 Endpoints), DMGW REST API Specification v1.0, API Group 2A: Users, Organizations, Projects, Config & Runtime Images (24 Endpoints) (+22 more)

### Community 8 - "api-client.ts"
Cohesion: 0.08
Nodes (38): metadata, RootLayout(), LoginPage(), ApiClientError, apiRequest(), ApiRequestOptions, apiRequestWithMeta(), dmgwApi (+30 more)

### Community 9 - "DatasetVersionStatus"
Cohesion: 0.20
Nodes (12): DatasetVersionChangesDto, DatasetVersionDetailDto, DatasetVersionDto, DatasetVersionProvenanceDto, DatasetVersionSummaryDto, ExecutionInputDto, ExecutionOutputDto, LineageNodeDto (+4 more)

### Community 10 - "Environment Config & Migrations"
Cohesion: 0.10
Nodes (29): AppModule, AppEnv, booleanFromEnv, envSchema, getEnv(), loadEnv(), runMigrations(), seedDatabase() (+21 more)

### Community 11 - "dev.mjs"
Cohesion: 0.05
Nodes (44): BOOTSTRAP_ADMIN_CREDENTIALS, loginAsBootstrapAdmin(), loginViaUi(), redisGet(), startWorkerProcess(), waitForRedisHeartbeat(), devDependencies, @dmgw/shared@workspace:* (+36 more)

### Community 12 - "Root Workspace Tooling Manifest"
Cohesion: 0.05
Nodes (45): devDependencies, cross-env@^7.0.3, eslint@^9.24.0, eslint-config-prettier@^10.1.2, @eslint/js@^9.24.0, globals@^16.0.0, prettier@^3.5.3, rimraf@^6.0.1 (+37 more)

### Community 13 - "drizzle-orm"
Cohesion: 0.06
Nodes (46): bigintId, bigintIdentityPk, datasets, datasetSchemaVersions, dataSources, permissions, refreshTokens, rolePermissions (+38 more)

### Community 14 - "Web App Package Manifest"
Cohesion: 0.06
Nodes (40): dependencies, @dmgw/shared@workspace:*, next@^15.3.2, react@^19.1.0, react-dom@^19.1.0, @tanstack/react-query@^5.74.0, zod@^3.24.2, devDependencies (+32 more)

### Community 15 - "DatasetsService"
Cohesion: 0.17
Nodes (3): DatasetsService, VersioningService, DatasetDto

### Community 16 - "worker.module.ts"
Cohesion: 0.06
Nodes (18): JsonLoggerService, DuckDbEphemeralFactory, buildBullMqConnectionOptions(), bootstrap(), bootstrap(), IntakeWorkerService, SandboxReaperService, ReconciliationWorkerService (+10 more)

### Community 17 - "Datasets REST Controller"
Cohesion: 0.12
Nodes (4): DatasetsController, createDatasetSchema, listDatasetsQuerySchema, updateDatasetSchema

### Community 18 - "AppError"
Cohesion: 0.08
Nodes (12): AppError, PipelineGraphService, PipelineService, assertDependencyManifestAllowed(), assertExplicitInputVersionsMatchContract(), assertValidContracts(), TransformationRunService, AddMemberRequestDto (+4 more)

### Community 19 - "Change Requests REST Controller"
Cohesion: 0.12
Nodes (12): ChangeRequestsController, addChangeRequestItemsBodySchema, addChangeSetMembersBodySchema, bigintId, createChangeRequestBodySchema, createChangeSetBodySchema, decideDeleteCandidatesBodySchema, listChangeRequestsQuerySchema (+4 more)

### Community 21 - ".executeApply"
Cohesion: 0.11
Nodes (11): escapeSqlLiteral(), ChangeManagementWorkerService, parseJsonValue(), summarizeValidationFindings(), buildExitCodeErrorSummary(), PipelineWorkerService, toPositiveNumber(), truncate() (+3 more)

### Community 22 - "change-merge-engine.ts"
Cohesion: 0.12
Nodes (32): canonicalizeJson(), hashRequestPayload(), buildNormalizedFullRecord(), compareCrOrder(), CrRecordMutation, extractImportCrMutations(), extractManualCrMutations(), loadRowsIntoValidationTable() (+24 more)

### Community 23 - "Data Intake REST Controller"
Cohesion: 0.09
Nodes (8): IntakeController, bigintId, dataBatchStatusEnum, importModeEnum, listImportsQuerySchema, scalarValue, sourceScopeSchema, uploadImportBodySchema

### Community 24 - "execution-lineage.service.ts"
Cohesion: 0.07
Nodes (11): executions, ExecutionLineageController, ExpandLineageBodyInput, ListExecutionsQueryInput, ListTransformerExecutionsQueryInput, assertLineageExpandGuards(), decodeLineageCursor(), encodeLineageCursor() (+3 more)

### Community 25 - "Change Sets REST Controller"
Cohesion: 0.19
Nodes (3): RequestWithContext, ChangeSetsController, listChangeSetsQuerySchema

### Community 26 - "app.module.ts"
Cohesion: 0.25
Nodes (12): IDEMPOTENCY_TTL_RESOLVER, AuditModule, ChangeManagementModule, ConfigModule, DatasetModule, IamModule, IntakeModule, PipelineModule (+4 more)

### Community 27 - "ChangeRequestService"
Cohesion: 0.12
Nodes (16): changeRequests, ChangeRequestService, escapeLikePattern(), formatSqlTypedLiteral(), isPlainObject(), itemCompositeKey(), parseJsonSafe(), quoteSqlIdent() (+8 more)

### Community 28 - "WorkspaceService"
Cohesion: 0.12
Nodes (7): WorkspaceService, WorkspaceContextValue, AuditEventDto, CreateOrganizationRequestDto, CreateProjectRequestDto, OrganizationDto, ProjectDto

### Community 29 - "Change Set Service & Locks"
Cohesion: 0.22
Nodes (5): RawCsProvenance, ChangeSetService, ChangeSetDto, DatasetVersionChangeSetProvenanceDto, ChangeSetStatus

### Community 30 - "environment"
Cohesion: 0.08
Nodes (24): environment, AUTH, BUILD, COMMIT, CONFIGS, CONTAINERS, DISTRIBUTION, EVENTS (+16 more)

### Community 31 - "reconciliation.controller.ts"
Cohesion: 0.15
Nodes (6): ReconciliationController, bigintId, listConflictsQuerySchema, listReconciliationsQuerySchema, queryReconciliationItemsBodySchema, resolveConflictsBodySchema

### Community 33 - ".recordEvent"
Cohesion: 0.11
Nodes (7): SchemasService, AuthService, hashToken(), parseExpiresInSeconds(), DatasetSchemaVersionDto, ValidationRuleDto, ValidationRuleVersionDto

### Community 34 - "Shared Package Manifest"
Cohesion: 0.10
Nodes (23): devDependencies, jest@^29.7.0, rimraf@^6.0.1, ts-jest@^29.2.5, @types/jest@^29.5.14, typescript@^5.8.2, exports, jest (+15 more)

### Community 35 - "backend/package.json"
Cohesion: 0.11
Nodes (19): devDependencies, jest@^29.7.0, @nestjs/testing@^12.0.0, rimraf@^6.0.1, supertest@^7.1.0, tsx@^4.19.3, @types/jest@^29.5.14, @types/multer@^2.3.0 (+11 more)

### Community 36 - "IntakeFacade"
Cohesion: 0.14
Nodes (4): IntakeService, DataBatchDto, DataBatchProfileDto, ValidationRunDto

### Community 37 - "domain-policy.guard.ts"
Cohesion: 0.20
Nodes (8): AntiSelfApprovalPolicy, DomainPolicy, DomainPolicyContext, DomainPolicyGuard, DraftPublishPolicy, DomainPolicyName, DomainPolicyRequirement, REQUIRE_DOMAIN_POLICY_KEY

### Community 38 - "Schemas & Validation Controller"
Cohesion: 0.11
Nodes (15): SchemasController, bigintId, codeString, createDatasetSchemaSchema, createValidationRuleSchema, createValidationRuleVersionSchema, dataSourceStatusEnum, entityStatusEnum (+7 more)

### Community 39 - "pipeline.dto.ts"
Cohesion: 0.14
Nodes (4): TransformationRunController, ExecTestTransformationBodyInput, GetTransformationRunLogsQueryInput, ListTransformationRunsQueryInput

### Community 40 - "contracts.spec.ts"
Cohesion: 0.05
Nodes (3): DraftOutputRowsPageResponse, idempotencyHeader(), UpdatePipelineLayoutResponseDto

### Community 42 - "transformation-run.service.ts"
Cohesion: 0.06
Nodes (24): executionInputs, executionOutputs, pipelineNodes, pipelines, pipelineVersionEdges, pipelineVersionNodes, pipelineVersions, transformationDraftInputs (+16 more)

### Community 43 - "change-request.service.ts"
Cohesion: 0.07
Nodes (58): approvals, changeRequestItems, changeSetMembers, changeSets, crDeleteDecisions, UploadStreamResult, OPEN_CR_STATUSES, OPEN_CS_STATUSES (+50 more)

### Community 44 - "Auth REST Controller"
Cohesion: 0.11
Nodes (4): HealthController, Public(), AuthController, HealthResponseDto

### Community 46 - "[nodeId]/page.tsx"
Cohesion: 0.15
Nodes (9): DatasetVersionsPage(), formatDateTime(), InputRow, isNonTerminalRunStatus(), NON_TERMINAL_RUN_STATUSES, OutputRow, runStatusBadgeClass(), TransformationWorkbenchPage() (+1 more)

### Community 47 - "Data Sources REST Controller"
Cohesion: 0.12
Nodes (4): DataSourcesController, createDataSourceSchema, listDataSourcesQuerySchema, updateDataSourceSchema

### Community 48 - ".publishDraft"
Cohesion: 0.15
Nodes (5): TransformationDraftController, PublishDraftBodyInput, QueryDraftOutputRowsBodyInput, RejectDraftBodyInput, TransformationDraftService

### Community 49 - "runner.py"
Cohesion: 0.14
Nodes (8): build_safe_builtins(), restricted_import(), safe_getattr(), check_ast(), flush_and_exit(), ImportGuardError, main(), OutputContractError

### Community 50 - "enums.ts"
Cohesion: 0.07
Nodes (28): DatasetSchemaVersionSummaryDto, DataSourceDto, PipelineGraphEdgeDto, PipelineGraphNodeDto, SavePipelineGraphEdgeInputDto, SavePipelineGraphNodeInputDto, TransformationRunDto, TransformationRunLogEntryDto (+20 more)

### Community 51 - "backend/package.json"
Cohesion: 0.09
Nodes (22): dependencies, @aws-sdk/client-s3@^3.900.0, bcryptjs@^3.0.2, bullmq@^5.50.0, cookie-parser@^1.4.7, drizzle-orm@^0.45.0, @duckdb/node-api@1.4.5-r.1, exceljs@^4.4.0 (+14 more)

### Community 52 - "pipeline-dag-lineage.int-spec.ts"
Cohesion: 0.07
Nodes (7): DuckDbHttpfsService, RedisService, S3Service, BROKEN_NULL_AMOUNT_CODE, TestUser, VALID_FAN_OUT_CODE, CONFLICT-30: `EXEC_TEST` Redis Preview Contract (`API-4C`), `EXECUTE` Output Validation & Canonical Parquet Materialization

### Community 53 - "Backend NPM Scripts"
Cohesion: 0.15
Nodes (13): scripts, build, clean, db:migrate, db:seed, dev:api, dev:worker, lint (+5 more)

### Community 54 - "pipeline-output-materializer.helper.ts"
Cohesion: 0.24
Nodes (10): buildVarcharCastExpr(), computeFileSha256(), extractExecTestPreview(), loadParquetIntoRawBatchTable(), materializeCanonicalParquet(), normalizeJsonValue(), quoteIdent(), quoteLiteral() (+2 more)

### Community 55 - "intake-validator.ts"
Cohesion: 0.15
Nodes (26): dataBatchProfiles, EphemeralDuckDbContext, cellValueToString(), convertXlsxToNormalizedCsv(), CorruptFileError, csvEscape(), loadBatchFileIntoDuckDb(), prepareCsvFile() (+18 more)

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

### Community 62 - "AppShell"
Cohesion: 0.11
Nodes (35): ProjectsListPage(), ProjectAuditPage(), ProjectDataSourcesPage(), CHANGE_TYPE_FILTERS, ChangeRequestDetailPage(), coerceFieldValue(), crStatusBadgeClass(), formatValue() (+27 more)

### Community 63 - "Batch Detail UI Page"
Cohesion: 0.36
Nodes (8): batchBadgeClass(), BatchDetailPage(), formatBytes(), formatSourceScope(), NON_TERMINAL_STATUSES, RECONCILIATION_IN_FLIGHT, reconciliationBadgeClass(), runBadgeClass()

### Community 64 - "ReconciliationService"
Cohesion: 0.17
Nodes (8): escapeLikePattern(), parseJsonSafe(), quoteSqlLiteral(), ReconciliationService, ConflictCardProps, QueryReconciliationItemsRequestDto, ReconciliationConflictDto, ReconciliationDto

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
Nodes (9): PermissionGuard, ResolvedResourceScope, ResourceScopeRegistry, ResourceScopeResolverFn, PermissionRequirement, REQUIRE_PERMISSION_KEY, ResourceScopeType, SecurityModule (+1 more)

### Community 71 - "next"
Cohesion: 0.20
Nodes (11): nextConfig, ExecutionsListContent(), formatDateTime(), ProjectExecutionsPage(), formatCellValue(), formatDateTime(), parseChangedTargetsFromError(), parseValidationSummary() (+3 more)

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
Cohesion: 0.17
Nodes (20): buildFilterPredicate(), buildParquetSourceSql(), BuildVersionRowsQueryParams, buildVersionRowsQuerySql(), BuiltVersionRowsSql, escapeLikePattern(), formatTypedSqlLiteral(), isValidCalendarDate() (+12 more)

### Community 78 - "Conflict Resolution Card UI"
Cohesion: 0.46
Nodes (6): ConflictCard(), applyQuickPick(), formatBusinessKey(), formatDisplayValue(), formatInputValue(), ReconciliationConflictsPage()

### Community 79 - "postgres"
Cohesion: 0.17
Nodes (11): container_name, image, ports, restart, volumes, services, postgres, volumes (+3 more)

### Community 80 - "Postgres Compose Environment"
Cohesion: 0.53
Nodes (6): POSTGRES_DB, POSTGRES_PASSWORD, POSTGRES_USER, TZ, environment, environment

### Community 81 - "sandbox-reaper.service.spec.ts"
Cohesion: 0.09
Nodes (13): resetEnvCache(), DemuxedDockerLogEntry, resolveSandboxWorkRoot(), toDockerBindPath(), MockRunRow, WorkerTempSweeperService, 1. Phase 6 Deliverables Tree (Added & Updated Files), 2. Backend API, Sandbox Isolation & Worker Summary (+5 more)

### Community 82 - "PNPM Workspace Config"
Cohesion: 0.33
Nodes (5): allowBuilds, esbuild, msgpackr-extract, @scarf/scarf, packages

### Community 83 - "Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`)"
Cohesion: 0.09
Nodes (17): IdempotencyModule, AuditController, Additive Protected Core & Facade Amendments (`INFO-19` .. `INFO-21`), Baseline Conflicts & Protected Core Amendments — v1.5 (Phase 5), CONFLICT-21: `GET /api/v1/versions/:versionId/changes` — Metadata & Provenance Summary vs Synchronous Parquet-to-Parquet Diff, CONFLICT-22: Audit Query Parameters, Single-Event Detail Endpoint & Scope-Aware UI Routes, CONFLICT-23: `AC-26` Dynamic `idempotency.ttl_hours` DI Fix & `IDEMPOTENCY_CLEANUP_JOB` Placement (Phase 5 vs Phase 8), Conflicts & Decisions Requiring Human Approval (+9 more)

### Community 84 - "sandbox-reaper.service.ts"
Cohesion: 0.10
Nodes (16): DockerCreateContainerPayload, DockerHttpResponse, DockerSandboxRunner, enqueue(), flushLines(), demuxDockerLogStream(), ManagedSandboxContainerInfo, SANDBOX_RUNNER_PORT (+8 more)

### Community 85 - ".createVersion"
Cohesion: 0.14
Nodes (3): TransformationController, CreateTransformationVersionBodyInput, ListTransformationVersionsQueryInput

### Community 86 - "audit-history-view.tsx"
Cohesion: 0.19
Nodes (11): AdminAuditPage(), AuditHistoryInner(), handleApply(), pushFilters(), AuditHistoryView(), AuditHistoryViewProps, FilterState, formatDateTime() (+3 more)

### Community 87 - "imports/page.tsx"
Cohesion: 0.32
Nodes (7): DatasetImportsPage(), FilterRowDraft, formatBytes(), NON_TERMINAL_STATUSES, ScopeModeOption, statusBadgeClass(), datasetApi

### Community 88 - "pipeline.controller.ts"
Cohesion: 0.09
Nodes (30): bigintId, expandLineageBodySchema, GetPipelineGraphQueryInput, getPipelineGraphQuerySchema, listExecutionsQuerySchema, ListPipelineVersionsQueryInput, listPipelineVersionsQuerySchema, listTransformerExecutionsQuerySchema (+22 more)

### Community 89 - "[versionId]/page.tsx"
Cohesion: 0.18
Nodes (8): coerceScalar(), DatasetVersionDetailPage(), buildDraftFilter(), handleAddFilter(), FILTER_OPS, formatCellValue(), formatDateTime(), summaryNumber()

### Community 90 - "config.service.ts"
Cohesion: 0.16
Nodes (12): projectConfigs, runtimeImages, systemConfigs, ConfigService, CreateRuntimeImageRequestDto, EffectiveProjectConfigDto, PatchProjectConfigItemDto, PatchSystemConfigItemDto (+4 more)

### Community 91 - "lineage/[versionId]/page.tsx"
Cohesion: 0.43
Nodes (7): DatasetVersionLineagePage(), ExecutionPill(), LineageViewerContent(), handleExpand(), renderNodeBranch(), toggleCollapse(), OriginStopPill()

### Community 92 - "INFO-24: Security Scope Union & Controller-Free Worker Wiring"
Cohesion: 0.29
Nodes (6): SandboxModule, Baseline Conflicts & Protected Core Amendments — v1.6 (Phase 6), INFO-22: Infrastructure & Env Config Additions, INFO-23: Sandbox Infrastructure Implementation & Default Runtime Image Seed, INFO-24: Security Scope Union & Controller-Free Worker Wiring, Protected Core File Amendments (APPROVED — 2026-12-20)

### Community 94 - "backend/package.json"
Cohesion: 0.14
Nodes (13): @dmgw/shared@workspace:*, dotenv@^16.4.7, multer@^2.5.0, @types/cookie-parser@^1.4.8, @types/express@^5.0.1, @dmgw/shared, dotenv, name (+5 more)

### Community 95 - "database.service.ts"
Cohesion: 0.07
Nodes (17): DATABASE_URL_OVERRIDE, DbExecutor, DrizzleDb, TransactionClient, schemaVersionValidationRules, validationRules, validationRuleVersions, BeginIdempotencyResult (+9 more)

### Community 96 - "change-management-api.ts"
Cohesion: 0.11
Nodes (19): fetchWithAuth(), doFetch(), parseRawErrorResponse(), postJsonEnvelope(), SubmitChangeRequestResponse, AddChangeRequestItemsDto, AddChangeSetMembersRequestDto, ApproveActionRequestDto (+11 more)

### Community 100 - "docker-socket-proxy"
Cohesion: 0.33
Nodes (6): container_name, image, ports, restart, volumes, docker-socket-proxy

### Community 102 - "schemas/page.tsx"
Cohesion: 0.22
Nodes (8): DATA_TYPES, DatasetSchemasPage(), EditableFieldRow, emptyFieldRow(), parseRuleConfigJson(), RULE_TYPES, SEVERITIES, ActivateDatasetSchemaResponseDto

### Community 110 - "INFO-27: Additive `@dmgw/shared` Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`)"
Cohesion: 0.10
Nodes (19): 1. Baseline Conflicts & Contract Decisions Requiring Approval, 2. Additive Protected Core & Cross-Module Facade Amendments (Traceability Notes), Baseline Conflicts & Technical Amendments — v1.7 (Phase 7: Pipeline DAG, `EXEC_TEST` Preview, Draft/Publish & Lazy Lineage), CONFLICT-28: Canonical Transformation Draft Lifecycle, Physical Schema & Endpoint Paths (Single Current Draft vs Status-Based Drafts), CONFLICT-29: Pipeline DAG `PUT /graph` & `PATCH /layout` Payload Contract, Edge Rules & `EXECUTE` Preconditions, CONFLICT-31: Execution History Flat List & Lazy Lineage Endpoints / Direction Support (`API Spec §3.5/4.5` vs Phase 7 Brief), INFO-27: Additive `@dmgw/shared` Contracts (`packages/shared/src/contracts.ts` & `contracts.spec.ts`), INFO-29: Zero Changes to `runtime/python-sandbox/` (`dmgw-py-runtime:1.0.0`) (+11 more)

### Community 114 - "seed.ts"
Cohesion: 0.12
Nodes (14): SeedOptions, AuthMeOrganizationDto, AuthMeProjectDto, DEFAULT_SANDBOX_ALLOWED_PACKAGES, DEFAULT_SANDBOX_PYTHON_VERSION, PermissionDto, RoleDto, DEFAULT_SYSTEM_CONFIGS (+6 more)

## Knowledge Gaps
- **4 isolated node(s):** `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)`, `MVP In-Scope & Out-of-Scope Boundaries`, `3-Scope Permission Catalog (51 Permissions)`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 812 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **18 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `AppError` connect `AppError` to `DatabaseService`, `HTTP Pipeline & Idempotency`, `TransactionContext`, `Environment Config & Migrations`, `drizzle-orm`, `DatasetsService`, `worker.module.ts`, `execution-lineage.service.ts`, `ChangeRequestService`, `WorkspaceService`, `Change Set Service & Locks`, `.recordEvent`, `IntakeFacade`, `domain-policy.guard.ts`, `pipeline.dto.ts`, `transformation-run.service.ts`, `change-request.service.ts`, `.publishDraft`, `pipeline-dag-lineage.int-spec.ts`, `intake-validator.ts`, `ReconciliationService`, `permission.guard.ts`, `versioning-query.helper.ts`, `config.service.ts`, `database.service.ts`?**
  _High betweenness centrality (0.069) - this node is a cross-community bridge._
- **What connects `SandboxRunnerPort Boundary (Deferred to Phase 6)`, `Monorepo Workspace Structure (HLD-2A)`, `MVP In-Scope & Out-of-Scope Boundaries` to the rest of the system?**
  _4 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `src/index.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.1414141414141414 - nodes in this community are weakly interconnected._
- **Why does `RequirePermission()` connect `PipelineController` to `HTTP Pipeline & Idempotency`, `drizzle-orm`, `Datasets REST Controller`, `Change Requests REST Controller`, `ConfigController`, `Data Intake REST Controller`, `execution-lineage.service.ts`, `Change Sets REST Controller`, `reconciliation.controller.ts`, `Schemas & Validation Controller`, `pipeline.dto.ts`, `Organizations REST Controller`, `Projects REST Controller`, `Data Sources REST Controller`, `.publishDraft`, `versioning.controller.ts`, `.createVersion`, `pipeline.controller.ts`?**
  _High betweenness centrality (0.056) - this node is a cross-community bridge._
- **Should `Governance Rules & Conflicts` be split into smaller, more focused modules?**
  _Cohesion score 0.05387861084063616 - nodes in this community are weakly interconnected._
- **Why does `RequestWithContext` connect `Change Sets REST Controller` to `DatabaseService`, `HTTP Pipeline & Idempotency`, `drizzle-orm`, `worker.module.ts`, `Datasets REST Controller`, `Change Requests REST Controller`, `ConfigController`, `Data Intake REST Controller`, `ChangeRequestService`, `WorkspaceService`, `Change Set Service & Locks`, `reconciliation.controller.ts`, `PipelineController`, `domain-policy.guard.ts`, `Schemas & Validation Controller`, `pipeline.dto.ts`, `Organizations REST Controller`, `change-request.service.ts`, `Auth REST Controller`, `Projects REST Controller`, `Data Sources REST Controller`, `.publishDraft`, `permission.guard.ts`, `.createVersion`, `pipeline.controller.ts`, `database.service.ts`?**
  _High betweenness centrality (0.046) - this node is a cross-community bridge._
- **Should `DatabaseService` be split into smaller, more focused modules?**
  _Cohesion score 0.0474129045557617 - nodes in this community are weakly interconnected._