import {
  ARTIFACT_CLEANUP_SWEEP_JOB,
  ApprovalDecision,
  ApprovalTargetType,
  CR_APPLY_JOB,
  CS_APPLY_JOB,
  CS_VALIDATE_JOB,
  ChangeItemType,
  ChangeRequestSourceType,
  ChangeRequestStatus,
  ChangeSetMemberStatus,
  ChangeSetStatus,
  DEFAULT_ROLE_DEFINITIONS,
  DEFAULT_SANDBOX_ALLOWED_PACKAGES,
  DEFAULT_SANDBOX_IMAGE_TAG,
  DEFAULT_SANDBOX_PYTHON_VERSION,
  DEFAULT_SYSTEM_CONFIGS,
  DataBatchStatus,
  DatasetVersionOperationType,
  DatasetVersionStatus,
  DeleteCandidateDecision,
  EntityStatus,
  FileFormat,
  IDEMPOTENCY_CLEANUP_JOB,
  INTAKE_PROCESS_BATCH_JOB,
  LogStreamType,
  SANDBOX_REAPER_JOB,
  TRANSFORM_RUN_JOB,
  TransformationRunMode,
  TransformationRunStatus,
  WORKER_TEMP_SWEEP_JOB,
  type AuditEventDto,
  type AuditEventListQueryDto,
  type CancelTransformationRunResponseDto,
  type CreatePipelineRequestDto,
  type CreateTransformationVersionRequestDto,
  type CreateTransformerNodeRequestDto,
  type DatasetVersionChangesDto,
  type DatasetVersionDetailDto,
  type DatasetVersionDto,
  type ExecTestAcceptedResponseDto,
  type ExecTestTransformationRequestDto,
  type PipelineDto,
  type QueryVersionRowsRequestDto,
  type QueryVersionRowsResponseDto,
  type TransformRunJobPayload,
  type TransformationRunDto,
  type TransformationRunLogEntryDto,
  type TransformationRunLogsResponseDto,
  type TransformationVersionDto,
  type TransformerNodeDto,
  type UpdatePipelineRequestDto,
  ImportMode,
  PERMISSION_CATALOG,
  Permission,
  RECONCILIATION_RUN_JOB,
  RbacScope,
  ReconciliationClassification,
  ReconciliationConflictStatus,
  ReconciliationStatus,
  RoleCode,
  SchemaFieldDataType,
  ValidationRuleType,
  ZOMBIE_LOCK_RESCUE_JOB,
} from './index';

describe('@dmgw/shared RBAC & Config baseline contracts', () => {
  it('defines exactly 52 permissions (7 SYSTEM, 4 ORG, 41 PROJECT) with unique codes', () => {
    expect(PERMISSION_CATALOG).toHaveLength(52);
    const uniqueCodes = new Set(PERMISSION_CATALOG.map((p) => p.code));
    expect(uniqueCodes.size).toBe(52);
    expect(PERMISSION_CATALOG.filter((p) => p.scope === RbacScope.SYSTEM)).toHaveLength(7);
    expect(PERMISSION_CATALOG.filter((p) => p.scope === RbacScope.ORGANIZATION)).toHaveLength(4);
    expect(PERMISSION_CATALOG.filter((p) => p.scope === RbacScope.PROJECT)).toHaveLength(41);
  });

  it('enforces SRS §3.2 separation between PROJECT_ADMIN and APPROVER', () => {
    const projectAdmin = DEFAULT_ROLE_DEFINITIONS.find((r) => r.code === RoleCode.PROJECT_ADMIN)!;
    const approver = DEFAULT_ROLE_DEFINITIONS.find((r) => r.code === RoleCode.APPROVER)!;

    expect(projectAdmin.permissions).not.toContain(Permission.CR_APPROVE);
    expect(projectAdmin.permissions).not.toContain(Permission.CS_APPROVE);
    expect(approver.permissions).toContain(Permission.CR_APPROVE);
    expect(approver.permissions).toContain(Permission.CS_APPROVE);
    expect(approver.permissions).toContain(Permission.INTAKE_READ);
    expect(approver.permissions).toContain(Permission.RECONCILIATION_READ);
  });

  it('defines all 16 default system_configs matching SRS §14.2 & HLD §5.3', () => {
    expect(DEFAULT_SYSTEM_CONFIGS).toHaveLength(16);
    for (const cfg of DEFAULT_SYSTEM_CONFIGS) {
      if (cfg.isOverridableByProject) {
        expect(cfg.maxCeilingValue).toBe(cfg.configValue);
      } else {
        expect(cfg.maxCeilingValue).toBeNull();
      }
    }
  });

  it('exports all 7 canonical SchemaFieldDataType values (CONFLICT-06)', () => {
    expect(Object.values(SchemaFieldDataType)).toEqual([
      'STRING',
      'INTEGER',
      'DECIMAL',
      'BOOLEAN',
      'DATE',
      'TIMESTAMP',
      'JSON',
    ]);
  });

  it('exports Phase 2 intake job constant, batch/import enums, and all 9 ValidationRuleType values', () => {
    expect(INTAKE_PROCESS_BATCH_JOB).toBe('intake-process-batch');
    expect(Object.values(DataBatchStatus)).toEqual([
      'UPLOADED',
      'PROFILING',
      'VALIDATING',
      'VALID',
      'INVALID',
      'FAILED',
    ]);
    expect(Object.values(ImportMode)).toEqual(['FULL_IMPORT', 'DELTA_IMPORT']);
    expect(Object.values(FileFormat)).toEqual(['XLSX', 'CSV']);
    expect(Object.values(ValidationRuleType)).toEqual([
      'REQUIRED',
      'DATA_TYPE',
      'UNIQUE',
      'ENUM',
      'REFERENCE',
      'DATE_FORMAT',
      'NUMERIC_RANGE',
      'STRING_LENGTH',
      'BUSINESS_KEY',
    ]);
  });

  it('exports Phase 3 reconciliation job constant and status/classification/conflict enums', () => {
    expect(RECONCILIATION_RUN_JOB).toBe('reconciliation-run');
    expect(Object.values(ReconciliationStatus)).toEqual([
      'QUEUED',
      'RUNNING',
      'COMPLETED',
      'FAILED',
      'SYSTEM_ERROR',
    ]);
    expect(Object.values(ReconciliationClassification)).toEqual([
      'INSERT',
      'UPDATE',
      'UNCHANGED',
      'DELETE_CANDIDATE',
      'CONFLICT',
      'INVALID',
    ]);
    expect(Object.values(ReconciliationConflictStatus)).toEqual(['OPEN', 'RESOLVED']);
  });

  it('exports Phase 4 change-management job constants and enums', () => {
    expect(CS_VALIDATE_JOB).toBe('change-set-validate');
    expect(CR_APPLY_JOB).toBe('change-request-apply');
    expect(CS_APPLY_JOB).toBe('change-set-apply');
    expect(ZOMBIE_LOCK_RESCUE_JOB).toBe('zombie-lock-rescue');
    expect(ARTIFACT_CLEANUP_SWEEP_JOB).toBe('artifact-cleanup-sweep');
    expect(Object.values(ChangeRequestSourceType)).toEqual(['IMPORT', 'MANUAL']);
    expect(Object.values(ChangeRequestStatus)).toEqual([
      'DRAFT',
      'SUBMITTED',
      'IN_CHANGE_SET',
      'APPLYING',
      'APPLIED',
      'REJECTED',
      'UNAVAILABLE',
      'CANCELLED',
    ]);
    expect(Object.values(ChangeItemType)).toEqual(['INSERT', 'UPDATE', 'DELETE']);
    expect(Object.values(DeleteCandidateDecision)).toEqual(['CONFIRM_DELETE', 'KEEP']);
    expect(Object.values(ChangeSetStatus)).toEqual([
      'DRAFT',
      'PENDING',
      'VALIDATING',
      'READY_FOR_APPROVAL',
      'APPLYING',
      'APPLIED',
      'REJECTED',
      'UNAVAILABLE',
    ]);
    expect(Object.values(ChangeSetMemberStatus)).toEqual(['ACTIVE', 'REMOVED', 'REJECTED']);
    expect(Object.values(ApprovalTargetType)).toEqual([
      'CHANGE_REQUEST',
      'CHANGE_SET',
      'CHANGE_SET_MEMBER',
    ]);
    expect(Object.values(ApprovalDecision)).toEqual(['APPROVED', 'REJECTED']);
  });

  it('exports Phase 5 versioning & audit job constants and DTO shapes', () => {
    expect(IDEMPOTENCY_CLEANUP_JOB).toBe('idempotency-cleanup');
    expect(Object.values(DatasetVersionOperationType)).toEqual([
      'CR_APPLY',
      'CS_APPLY',
      'TRANSFORMATION_PUBLISH',
    ]);
    expect(Object.values(DatasetVersionStatus)).toEqual([
      'DRAFT',
      'VALIDATING',
      'PUBLISHED',
      'SUPERSEDED',
    ]);

    const auditQuery: AuditEventListQueryDto = {
      projectId: '1',
      action: 'CR_APPROVED',
      page: 1,
      limit: 20,
    };
    const auditEvent: Partial<AuditEventDto> = {
      actorName: 'Admin',
      actorEmail: 'admin@dmgw.local',
    };
    const rowQuery: QueryVersionRowsRequestDto = {
      page: 1,
      limit: 50,
      filters: [{ field: 'status', op: 'EQ', value: 'ACTIVE' }],
      sort: [{ field: 'id', direction: 'ASC' }],
      search: 'acme',
    };
    const rowResp: QueryVersionRowsResponseDto = {
      versionId: '10',
      datasetId: '1',
      schemaVersionId: '2',
      businessKeyColumns: ['id'],
      columns: ['id', 'status'],
      rows: [{ id: '1', status: 'ACTIVE' }],
    };
    const version: DatasetVersionDto = {
      id: '10',
      datasetId: '1',
      versionNumber: 1,
      parentVersionId: null,
      schemaVersionId: '2',
      operationType: DatasetVersionOperationType.CR_APPLY,
      sourceChangeRequestId: '3',
      sourceChangeSetId: null,
      sourceExecutionId: null,
      transformationVersionId: null,
      contentHash: 'a'.repeat(64),
      recordCount: 1,
      status: DatasetVersionStatus.PUBLISHED,
      isOutdated: false,
      outdatedAt: null,
      changeSummary: null,
      createdBy: '1',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const changes: Pick<DatasetVersionChangesDto, 'versionId' | 'schemaChangedFromParent'> = {
      versionId: version.id,
      schemaChangedFromParent: false,
    };
    const detailCheck: Pick<DatasetVersionDetailDto, 'id' | 'parentVersion'> = {
      id: version.id,
      parentVersion: null,
    };

    expect(auditQuery.action).toBe('CR_APPROVED');
    expect(auditEvent.actorName).toBe('Admin');
    expect(rowQuery.filters?.[0]?.op).toBe('EQ');
    expect(rowResp.rows).toHaveLength(1);
    expect(changes.schemaChangedFromParent).toBe(false);
    expect(detailCheck.parentVersion).toBeNull();
  });

  it('exports Phase 6 sandbox job constants, runtime defaults, and transformation DTO shapes', () => {
    expect(TRANSFORM_RUN_JOB).toBe('transformation-run');
    expect(SANDBOX_REAPER_JOB).toBe('sandbox-reaper');
    expect(WORKER_TEMP_SWEEP_JOB).toBe('worker-temp-sweep');
    expect(DEFAULT_SANDBOX_IMAGE_TAG).toBe('dmgw-py-runtime:1.0.0');
    expect(DEFAULT_SANDBOX_PYTHON_VERSION).toBe('3.12');
    expect(DEFAULT_SANDBOX_ALLOWED_PACKAGES).toEqual({
      pandas: '2.2.3',
      pyarrow: '18.1.0',
      numpy: '2.1.3',
    });
    expect(TransformationRunStatus.SUCCESS).toBe('SUCCESS');

    const payload: TransformRunJobPayload = {
      runId: '100',
      pipelineId: '1',
      pipelineVersionId: '2',
      transformerNodeId: '3',
      transformationVersionId: '4',
      projectId: '5',
      organizationId: '6',
      triggeredBy: '7',
      correlationId: 'corr-1',
    };
    const createPipeline: CreatePipelineRequestDto = {
      projectId: '5',
      code: 'ETL_1',
      name: 'ETL Pipeline',
    };
    const updatePipeline: UpdatePipelineRequestDto = { name: 'ETL v2' };
    const pipeline: PipelineDto = {
      id: '1',
      projectId: '5',
      code: 'ETL_1',
      name: 'ETL Pipeline',
      description: null,
      status: EntityStatus.ACTIVE,
      activeVersionId: '2',
      createdBy: '7',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const createNode: CreateTransformerNodeRequestDto = { nodeKey: 'clean_1', name: 'Clean' };
    const node: TransformerNodeDto = {
      id: '3',
      pipelineId: '1',
      nodeKey: 'clean_1',
      nodeType: 'TRANSFORMER_NODE',
      name: 'Clean',
      posX: 0,
      posY: 0,
      status: EntityStatus.ACTIVE,
      transformationId: '9',
      latestVersionId: '4',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const createVer: CreateTransformationVersionRequestDto = {
      sourceCode: 'def transform(inputs, params): return {}',
      runtimeImageId: '1',
      dependencyManifest: { pandas: '2.2.3' },
      inputContract: { raw: { datasetId: '10' } },
      outputContract: { clean: { targetDatasetId: '11' } },
    };
    const ver: TransformationVersionDto = {
      id: '4',
      transformationId: '9',
      versionNumber: 1,
      runtimeImageId: '1',
      runtimeImageTag: DEFAULT_SANDBOX_IMAGE_TAG,
      status: EntityStatus.ACTIVE,
      sourceCode: createVer.sourceCode,
      dependencyManifest: createVer.dependencyManifest,
      inputContract: createVer.inputContract,
      outputContract: createVer.outputContract,
      createdBy: '7',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const execReq: ExecTestTransformationRequestDto = {
      transformationVersionId: '4',
      inputVersions: { raw: '100' },
      parameters: { limit: 10 },
    };
    const run: TransformationRunDto = {
      id: '100',
      pipelineVersionId: '2',
      transformerNodeId: '3',
      transformationVersionId: '4',
      runMode: TransformationRunMode.EXEC_TEST,
      status: TransformationRunStatus.QUEUED,
      inputVersionsSnapshot: { raw: '100' },
      parameters: { limit: 10 },
      bullmqJobId: 'job-1',
      containerId: null,
      errorSummary: null,
      triggeredBy: '7',
      queuedAt: '2026-01-01T00:00:00.000Z',
      startedAt: null,
      completedAt: null,
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const accepted: ExecTestAcceptedResponseDto = {
      jobId: 'job-1',
      resourceId: run.id,
      status: 'QUEUED',
      run,
    };
    const logEntry: TransformationRunLogEntryDto = {
      id: '1',
      transformationRunId: run.id,
      seqOffset: 1,
      streamType: LogStreamType.STDOUT,
      content: 'ok\n',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const logsResp: TransformationRunLogsResponseDto = {
      runId: run.id,
      status: TransformationRunStatus.RUNNING,
      afterOffset: 0,
      nextOffset: 1,
      hasMore: false,
      entries: [logEntry],
    };
    const cancelResp: CancelTransformationRunResponseDto = { run };

    expect(payload.runId).toBe('100');
    expect(createPipeline.code).toBe('ETL_1');
    expect(updatePipeline.name).toBe('ETL v2');
    expect(pipeline.id).toBe('1');
    expect(createNode.nodeKey).toBe('clean_1');
    expect(node.nodeType).toBe('TRANSFORMER_NODE');
    expect(ver.runtimeImageTag).toBe(DEFAULT_SANDBOX_IMAGE_TAG);
    expect(execReq.inputVersions.raw).toBe('100');
    expect(accepted.status).toBe('QUEUED');
    expect(logsResp.entries).toHaveLength(1);
    expect(cancelResp.run.id).toBe('100');
  });
});
