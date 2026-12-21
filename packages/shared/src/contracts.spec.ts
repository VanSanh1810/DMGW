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
  DeliveryStatus,
  EXEC_TEST_MAX_JSON_BYTES,
  EXEC_TEST_MAX_PREVIEW_ROWS,
  EXEC_TEST_REDIS_KEY_PREFIX,
  EXEC_TEST_TTL_SEC,
  EXPORT_DELIVERY_JOB,
  EntityStatus,
  ExportFormat,
  FileFormat,
  IDEMPOTENCY_CLEANUP_JOB,
  INTAKE_PROCESS_BATCH_JOB,
  LogStreamType,
  PipelineEdgeRole,
  PipelineNodeType,
  RETENTION_CLEANUP_JOB,
  SANDBOX_REAPER_JOB,
  TRANSFORM_RUN_JOB,
  TransformationRunMode,
  TransformationRunStatus,
  WORKER_TEMP_SWEEP_JOB,
  type AuditEventDto,
  type AuditEventListQueryDto,
  type CancelTransformationRunResponseDto,
  type CreateExportRequestDto,
  type CreatePipelineRequestDto,
  type CreateTransformationVersionRequestDto,
  type CreateTransformerNodeRequestDto,
  type DatasetVersionChangesDto,
  type DatasetVersionDetailDto,
  type DatasetVersionDto,
  type DeliveryArtifactDto,
  type DeliveryDetailDto,
  type DeliveryDto,
  type ExecTestAcceptedResponseDto,
  type ExecTestResultDto,
  type ExecTestTransformationRequestDto,
  type ExecuteTransformationAcceptedResponseDto,
  type ExecuteTransformationRequestDto,
  type ExecutionDto,
  type ExpandLineageRequestDto,
  type ExpandLineageResponseDto,
  type ExportAcceptedResponseDto,
  type ExportDeliveryJobPayload,
  type InitialLineageResponseDto,
  type PipelineDto,
  type PipelineGraphDto,
  type PublishDraftRequestDto,
  type PublishDraftResponseDto,
  type QueryDraftOutputRowsResponseDto,
  type QueryVersionRowsRequestDto,
  type QueryVersionRowsResponseDto,
  type RejectDraftRequestDto,
  type RejectDraftResponseDto,
  type RestorePipelineVersionRequestDto,
  type RetentionCleanupSummaryDto,
  type RetentionProjectResultDto,
  type SavePipelineGraphRequestDto,
  type TransformRunJobPayload,
  type TransformationDraftDto,
  type TransformationRunDto,
  type TransformationRunLogEntryDto,
  type TransformationRunLogsResponseDto,
  type TransformationVersionDto,
  type TransformerNodeDto,
  type UpdatePipelineLayoutRequestDto,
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

  it('exports Phase 7 EXEC_TEST constants, DAG, Draft, Execution, and Lineage DTO shapes', () => {
    expect(EXEC_TEST_REDIS_KEY_PREFIX).toBe('dmgw:exec-test:');
    expect(EXEC_TEST_TTL_SEC).toBe(1800);
    expect(EXEC_TEST_MAX_PREVIEW_ROWS).toBe(100);
    expect(EXEC_TEST_MAX_JSON_BYTES).toBe(524_288);

    const graph: PipelineGraphDto = {
      pipelineId: '1',
      version: {
        id: '2',
        pipelineId: '1',
        versionNumber: 1,
        status: EntityStatus.ACTIVE,
        restoredFromVersionId: null,
        changeNote: 'init',
        createdBy: '7',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      maxDagNodes: 100,
      nodes: [
        {
          id: '10',
          nodeKey: 'src_1',
          nodeType: PipelineNodeType.DATA_NODE,
          name: 'Source',
          posX: 0,
          posY: 0,
          status: EntityStatus.ACTIVE,
          datasetId: '20',
        },
      ],
      edges: [
        {
          id: '30',
          sourceNodeId: '10',
          sourceNodeKey: 'src_1',
          targetNodeId: '11',
          targetNodeKey: 'tx_1',
          edgeRole: PipelineEdgeRole.INPUT,
          contractKey: 'raw',
        },
      ],
    };
    const saveReq: SavePipelineGraphRequestDto = {
      nodes: [{ nodeKey: 'src_1', nodeType: PipelineNodeType.DATA_NODE, name: 'Source', datasetId: '20' }],
      edges: [{ sourceNodeKey: 'src_1', targetNodeKey: 'tx_1', edgeRole: PipelineEdgeRole.INPUT }],
    };
    const layoutReq: UpdatePipelineLayoutRequestDto = {
      positions: [{ nodeKey: 'src_1', posX: 10, posY: 20 }],
    };
    const restoreReq: RestorePipelineVersionRequestDto = { changeNote: 'rollback' };
    const execTestRes: ExecTestResultDto = {
      runId: '100',
      transformationVersionId: '4',
      generatedAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2026-01-01T00:30:00.000Z',
      outputs: {
        clean: {
          outputName: 'clean',
          targetDatasetId: '21',
          rowCount: 1,
          sampleRowCount: 1,
          truncated: false,
          columns: ['id'],
          rows: [{ id: 1 }],
        },
      },
    };
    const executeReq: ExecuteTransformationRequestDto = { inputVersions: { raw: '50' } };
    const executeAccepted: Pick<ExecuteTransformationAcceptedResponseDto, 'status' | 'jobId'> = {
      jobId: 'job-2',
      status: 'QUEUED',
    };
    const draft: TransformationDraftDto = {
      id: '200',
      transformerNodeId: '11',
      pipelineId: '1',
      sourceRunId: '100',
      pipelineVersionId: '2',
      transformationVersionId: '4',
      runtimeImageTag: DEFAULT_SANDBOX_IMAGE_TAG,
      dependencyManifest: { pandas: '2.2.3' },
      parameters: null,
      outputValidationResult: { passed: true },
      createdBy: '7',
      createdAt: '2026-01-01T00:00:00.000Z',
      inputs: [{ id: '201', inputName: 'raw', datasetId: '20', datasetVersionId: '50' }],
      outputs: [
        {
          id: '202',
          outputName: 'clean',
          targetDatasetId: '21',
          expectedBaseVersionId: null,
          currentTargetVersionId: null,
          validatedSchemaVersionId: '30',
          currentActiveSchemaVersionId: '30',
          isTargetVersionChanged: false,
          isSchemaMismatched: false,
          artifactS3Key: 'projects/1/datasets/21/drafts/100/clean.parquet',
          contentHash: 'a'.repeat(64),
          recordCount: 1,
          validationSummary: { passed: true, errorCount: 0, warningCount: 0 },
        },
      ],
      staleTargetDatasets: [],
      schemaMismatchTargets: [],
    };
    const pubReq: PublishDraftRequestDto = { expectedDraftId: draft.id };
    const rejReq: RejectDraftRequestDto = { reason: 'bad output', expectedDraftId: draft.id };
    const rejResp: RejectDraftResponseDto = {
      deletedDraftId: draft.id,
      transformerNodeId: '11',
      queuedCleanupCount: 1,
    };
    const draftRows: QueryDraftOutputRowsResponseDto = {
      draftId: draft.id,
      outputName: 'clean',
      targetDatasetId: '21',
      schemaVersionId: '30',
      businessKeyColumns: ['id'],
      columns: ['id'],
      rows: [{ id: 1 }],
    };
    const execution: ExecutionDto = {
      id: '300',
      pipelineVersionId: '2',
      transformerNodeId: '11',
      transformationVersionId: '4',
      sourceRunId: '100',
      runtimeImageTag: DEFAULT_SANDBOX_IMAGE_TAG,
      dependencyManifest: { pandas: '2.2.3' },
      parameters: null,
      publishedBy: '7',
      publishedAt: '2026-01-01T00:00:00.000Z',
      inputs: [{ id: '301', inputName: 'raw', datasetId: '20', datasetVersionId: '50' }],
      outputs: [{ id: '302', outputName: 'clean', datasetId: '21', datasetVersionId: '51' }],
    };
    const pubResp: PublishDraftResponseDto = {
      execution,
      publishedOutputs: [
        {
          outputName: 'clean',
          datasetId: '21',
          datasetVersionId: '51',
          versionNumber: 1,
          supersededVersionId: null,
          unavailableChangeRequestCount: 0,
          unavailableChangeSetCount: 0,
          outdatedDownstreamCount: 0,
        },
      ],
    };
    const expandReq: ExpandLineageRequestDto = { datasetVersionId: '51', direction: 'UPSTREAM' };
    const expandResp: ExpandLineageResponseDto = {
      datasetVersionId: '51',
      direction: 'UPSTREAM',
      currentDepth: 0,
      maxDepth: 50,
      maxExpandNodes: 50,
      execution: null,
      upstreamNodes: [],
      downstreamEdges: [],
      nextCursor: null,
      hasMore: false,
    };
    const initLineage: InitialLineageResponseDto = {
      root: {
        datasetId: '21',
        datasetVersionId: '51',
        originType: 'TRANSFORMATION',
        hasMoreUpstream: false,
        isDeduplicated: false,
      },
      initialExpansion: expandResp,
    };

    expect(graph.nodes).toHaveLength(1);
    expect(saveReq.edges).toHaveLength(1);
    expect(layoutReq.positions).toHaveLength(1);
    expect(restoreReq.changeNote).toBe('rollback');
    expect(execTestRes.outputs.clean?.rowCount).toBe(1);
    expect(executeReq.inputVersions.raw).toBe('50');
    expect(executeAccepted.status).toBe('QUEUED');
    expect(pubReq.expectedDraftId).toBe('200');
    expect(rejReq.reason).toBe('bad output');
    expect(rejResp.queuedCleanupCount).toBe(1);
    expect(draftRows.rows).toHaveLength(1);
    expect(pubResp.publishedOutputs).toHaveLength(1);
    expect(expandReq.direction).toBe('UPSTREAM');
    expect(initLineage.root.originType).toBe('TRANSFORMATION');
  });

  it('exports Phase 8 export delivery & retention cleanup job constants, enums, and DTO shapes', () => {
    expect(EXPORT_DELIVERY_JOB).toBe('export-delivery');
    expect(RETENTION_CLEANUP_JOB).toBe('retention-cleanup');
    expect(Object.values(DeliveryStatus)).toEqual(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED']);
    expect(Object.values(ExportFormat)).toEqual(['XLSX', 'CSV']);

    const jobPayload: ExportDeliveryJobPayload = {
      deliveryId: '400',
      datasetId: '21',
      datasetVersionId: '51',
      projectId: '5',
      organizationId: '6',
      exportFormat: ExportFormat.CSV,
      exportedBy: '7',
      correlationId: 'corr-export-1',
    };
    const createExport: CreateExportRequestDto = {
      datasetVersionId: '51',
      exportFormat: ExportFormat.XLSX,
      reason: 'Quarterly handoff',
    };
    const artifact: DeliveryArtifactDto = {
      id: '401',
      deliveryId: '400',
      fileName: 'customers_v1.csv',
      fileSizeBytes: '1024',
      fileChecksum: 'b'.repeat(64),
      recordCount: 10,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const delivery: DeliveryDto = {
      id: '400',
      datasetId: '21',
      datasetCode: 'CUSTOMERS',
      datasetName: 'Customers',
      datasetVersionId: '51',
      versionNumber: 1,
      versionStatus: DatasetVersionStatus.PUBLISHED,
      versionContentHash: 'a'.repeat(64),
      isOutdated: false,
      schemaVersionId: '30',
      schemaVersionNumber: 1,
      exportFormat: ExportFormat.CSV,
      status: DeliveryStatus.COMPLETED,
      bullmqJobId: 'job-export-1',
      errorSummary: null,
      exportedBy: '7',
      exportedByName: 'Admin',
      exportedByEmail: 'admin@dmgw.local',
      exportedAt: '2026-01-01T00:00:00.000Z',
      completedAt: '2026-01-01T00:01:00.000Z',
      updatedAt: '2026-01-01T00:01:00.000Z',
      artifacts: [artifact],
    };
    const detail: DeliveryDetailDto = {
      ...delivery,
      projectId: '5',
    };
    const accepted: ExportAcceptedResponseDto = {
      jobId: 'job-export-1',
      resourceId: delivery.id,
      status: 'QUEUED',
      delivery: { ...delivery, status: DeliveryStatus.QUEUED, completedAt: null, artifacts: [] },
    };
    const projectResult: RetentionProjectResultDto = {
      projectId: '5',
      retentionDays: 30,
      cutoffIso: '2025-12-02T00:00:00.000Z',
      deletedRunLogsCount: 12,
      queuedErrorReportsCount: 3,
      error: null,
    };
    const cleanupSummary: RetentionCleanupSummaryDto = {
      executedAt: '2026-01-01T00:00:00.000Z',
      processedProjectCount: 1,
      failedProjectCount: 0,
      totalDeletedRunLogs: 12,
      totalQueuedErrorReports: 3,
      projects: [projectResult],
    };

    expect(jobPayload.exportFormat).toBe('CSV');
    expect(createExport.exportFormat).toBe('XLSX');
    expect(artifact.recordCount).toBe(10);
    expect(detail.projectId).toBe('5');
    expect(accepted.status).toBe('QUEUED');
    expect(cleanupSummary.totalDeletedRunLogs).toBe(12);
    expect(cleanupSummary.totalQueuedErrorReports).toBe(3);
  });
});
