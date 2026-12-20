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
  DEFAULT_SYSTEM_CONFIGS,
  DataBatchStatus,
  DatasetVersionOperationType,
  DatasetVersionStatus,
  DeleteCandidateDecision,
  FileFormat,
  IDEMPOTENCY_CLEANUP_JOB,
  INTAKE_PROCESS_BATCH_JOB,
  type AuditEventDto,
  type AuditEventListQueryDto,
  type DatasetVersionChangesDto,
  type DatasetVersionDetailDto,
  type DatasetVersionDto,
  type QueryVersionRowsRequestDto,
  type QueryVersionRowsResponseDto,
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
});
