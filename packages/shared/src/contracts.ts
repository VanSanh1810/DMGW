import {
  ApprovalDecision,
  ApprovalTargetType,
  AuditActorType,
  ChangeItemType,
  ChangeRequestSourceType,
  ChangeRequestStatus,
  ChangeSetMemberStatus,
  ChangeSetStatus,
  DataBatchStatus,
  DatasetStatus,
  DatasetVersionOperationType,
  DatasetVersionStatus,
  DataSourceStatus,
  DeleteCandidateDecision,
  DeliveryStatus,
  EntityStatus,
  ExportFormat,
  FileFormat,
  ImportMode,
  LogStreamType,
  MemberStatus,
  PipelineEdgeRole,
  PipelineNodeType,
  RbacScope,
  ReconciliationClassification,
  ReconciliationConflictStatus,
  ReconciliationStatus,
  RuntimeImageStatus,
  SchemaFieldDataType,
  SchemaVersionStatus,
  TransformationRunMode,
  TransformationRunStatus,
  UserStatus,
  ValidationRuleStatus,
  ValidationRuleType,
  ValidationRunStatus,
  ValidationSeverity,
  ValidationTargetType,
} from './enums';
import { ErrorCode } from './errors-and-config';
import { PermissionCode } from './permissions';

/** PostgreSQL BIGINT serialized as string to preserve precision beyond Number.MAX_SAFE_INTEGER */
export type BigIntId = string;

export interface OffsetPaginationQuery {
  page?: number;
  limit?: number;
}

export interface OffsetPaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface CursorPaginationQuery {
  cursor?: string | null;
  limit?: number;
}

export interface CursorPaginationMeta {
  nextCursor: string | null;
  hasMore: boolean;
}

export interface LogOffsetPaginationQuery {
  afterOffset?: number;
  limit?: number;
}

export interface LogOffsetPaginationResponse<TChunk = unknown> {
  chunks: TChunk[];
  nextOffset: number;
}

export interface ApiSuccessResponse<T, TMeta = Record<string, unknown>> {
  data: T;
  meta?: TMeta;
}

export interface ApiPaginatedResponse<T> {
  data: T[];
  meta: OffsetPaginationMeta;
}

export interface AsyncAcceptedPayload {
  jobId: string;
  resourceId: BigIntId;
  status: 'QUEUED' | 'APPLYING';
}

export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
  correlationId: string;
  timestamp: string;
}

export interface ApiErrorResponse {
  error: ApiErrorBody;
}

// --- IAM DTOs ---

export interface LoginRequestDto {
  email: string;
  password: string;
}

export interface AuthTokenResponseDto {
  accessToken: string;
  expiresInSeconds: number;
  user: UserSummaryDto;
}

export interface UserSummaryDto {
  id: BigIntId;
  email: string;
  fullName: string;
  status: UserStatus;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  systemRoles?: Array<{ id: BigIntId; code: string; name: string }>;
}

export interface RoleDto {
  id: BigIntId;
  code: string;
  name: string;
  scope: RbacScope;
  isSystemDefined: boolean;
  description: string | null;
  permissions: PermissionCode[];
}

export interface PermissionDto {
  id: BigIntId;
  code: PermissionCode;
  scope: RbacScope;
  resource: string;
  action: string;
  description: string | null;
}

export interface AuthMeOrganizationDto {
  id: BigIntId;
  code: string;
  name: string;
  status: EntityStatus;
  roles: Array<{ id: BigIntId; code: string; name: string }>;
  permissions: PermissionCode[];
}

export interface AuthMeProjectDto {
  id: BigIntId;
  organizationId: BigIntId;
  code: string;
  name: string;
  status: EntityStatus;
  roles: Array<{ id: BigIntId; code: string; name: string }>;
  permissions: PermissionCode[];
}

export interface AuthMeResponseDto {
  user: UserSummaryDto;
  systemRoles: Array<{ id: BigIntId; code: string; name: string }>;
  systemPermissions: PermissionCode[];
  organizations: AuthMeOrganizationDto[];
  projects: AuthMeProjectDto[];
}

export interface CreateUserRequestDto {
  email: string;
  fullName: string;
  password: string;
  systemRoleIds?: BigIntId[];
}

export interface UpdateUserRequestDto {
  fullName?: string;
  status?: UserStatus;
  systemRoleIds?: BigIntId[];
}

// --- Workspace DTOs ---

export interface OrganizationDto {
  id: BigIntId;
  code: string;
  name: string;
  status: EntityStatus;
  createdBy: BigIntId;
  createdAt: string;
  updatedAt: string;
}

export interface CreateOrganizationRequestDto {
  code: string;
  name: string;
}

export interface UpdateOrganizationRequestDto {
  name?: string;
  status?: EntityStatus;
}

export interface OrganizationMemberDto {
  id: BigIntId;
  organizationId: BigIntId;
  userId: BigIntId;
  email: string;
  fullName: string;
  status: MemberStatus;
  joinedAt: string;
  updatedAt: string;
  roles: Array<{ id: BigIntId; code: string; name: string }>;
}

export interface AddMemberRequestDto {
  userId: BigIntId;
  roleIds: BigIntId[];
}

export interface UpdateMemberRequestDto {
  status?: MemberStatus;
  roleIds?: BigIntId[];
}

export interface ProjectDto {
  id: BigIntId;
  organizationId: BigIntId;
  code: string;
  name: string;
  description: string | null;
  status: EntityStatus;
  createdBy: BigIntId;
  createdAt: string;
  updatedAt: string;
  datasetCount?: number;
  pipelineCount?: number;
}

export interface CreateProjectRequestDto {
  organizationId: BigIntId;
  code: string;
  name: string;
  description?: string | null;
}

export interface UpdateProjectRequestDto {
  name?: string;
  description?: string | null;
  status?: EntityStatus;
}

export interface ProjectMemberDto {
  id: BigIntId;
  projectId: BigIntId;
  userId: BigIntId;
  email: string;
  fullName: string;
  status: MemberStatus;
  joinedAt: string;
  updatedAt: string;
  roles: Array<{ id: BigIntId; code: string; name: string }>;
}

// --- Config & Runtime Image DTOs ---

export interface SystemConfigDto {
  id: BigIntId;
  configKey: string;
  configValue: unknown;
  maxCeilingValue: unknown | null;
  isOverridableByProject: boolean;
  description: string | null;
  updatedBy: BigIntId | null;
  updatedAt: string;
}

export interface PatchSystemConfigItemDto {
  configKey: string;
  configValue: unknown;
  maxCeilingValue?: unknown | null;
  isOverridableByProject?: boolean;
}

export interface PatchSystemConfigRequestDto {
  configs: PatchSystemConfigItemDto[];
}

export interface EffectiveProjectConfigDto {
  configKey: string;
  effectiveValue: unknown;
  systemDefaultValue: unknown;
  projectOverrideValue: unknown | null;
  maxCeilingValue: unknown | null;
  isOverridableByProject: boolean;
  description: string | null;
}

export interface PatchProjectConfigItemDto {
  configKey: string;
  configValue: unknown;
}

export interface PatchProjectConfigRequestDto {
  configs: PatchProjectConfigItemDto[];
}

export interface RuntimeImageDto {
  id: BigIntId;
  imageTag: string;
  pythonVersion: string;
  allowedPackages: Record<string, string>;
  status: RuntimeImageStatus;
  isDefault: boolean;
  createdBy: BigIntId | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRuntimeImageRequestDto {
  imageTag: string;
  pythonVersion: string;
  allowedPackages: Record<string, string>;
  isDefault?: boolean;
}

export interface UpdateRuntimeImageRequestDto {
  status?: RuntimeImageStatus;
  isDefault?: boolean;
}

// --- Dataset, Schema, Validation Rule & DataSource DTOs (Phase 1) ---

export interface DatasetVersionSummaryDto {
  id: BigIntId;
  versionNumber: number;
  status: DatasetVersionStatus;
  isOutdated: boolean;
  outdatedAt: string | null;
  operationType: DatasetVersionOperationType;
  recordCount: number;
  schemaVersionId: BigIntId;
  createdAt: string;
}

export interface SchemaFieldReferenceConstraintDto {
  targetDatasetId?: BigIntId;
  targetDatasetCode?: string;
  targetField: string;
}

/**
 * Canonical column definition for `dataset_schema_versions.fields_definition` (CONFLICT-06).
 *
 * - `required`: Whether the column MUST exist in the incoming file/schema.
 * - `nullable`: Whether cell values for that column are permitted to be `null` / empty.
 * - `businessKeyColumns` entries MUST have `required: true`, `nullable: false`, and `dataType !== 'JSON'`.
 */
export interface SchemaFieldDefinitionDto {
  name: string;
  dataType: SchemaFieldDataType;
  required: boolean;
  nullable: boolean;
  defaultValue?: string | number | boolean | null;
  description?: string | null;
  referenceConstraint?: SchemaFieldReferenceConstraintDto | null;
}

export interface ValidationRuleVersionDto {
  id: BigIntId;
  validationRuleId: BigIntId;
  versionNumber: number;
  severity: ValidationSeverity;
  ruleConfig: Record<string, unknown>;
  errorMessageTemplate: string | null;
  createdBy: BigIntId;
  createdAt: string;
}

export interface ValidationRuleDto {
  id: BigIntId;
  datasetId: BigIntId;
  code: string;
  name: string;
  fieldName: string | null;
  ruleType: ValidationRuleType;
  status: ValidationRuleStatus;
  isFieldNameLocked: boolean;
  createdBy: BigIntId;
  createdAt: string;
  updatedAt: string;
  latestVersion: ValidationRuleVersionDto | null;
  versions?: ValidationRuleVersionDto[];
}

export interface CreateValidationRuleRequestDto {
  code: string;
  name: string;
  fieldName?: string | null;
  ruleType: ValidationRuleType;
  severity?: ValidationSeverity;
  ruleConfig: Record<string, unknown>;
  errorMessageTemplate?: string | null;
}

export interface UpdateValidationRuleRequestDto {
  name?: string;
  fieldName?: string | null;
  status?: ValidationRuleStatus;
}

export interface CreateValidationRuleVersionRequestDto {
  severity?: ValidationSeverity;
  ruleConfig: Record<string, unknown>;
  errorMessageTemplate?: string | null;
}

export interface SchemaAttachedRuleVersionDto {
  validationRuleVersionId: BigIntId;
  validationRuleId: BigIntId;
  ruleCode: string;
  ruleName: string;
  fieldName: string | null;
  ruleType: ValidationRuleType;
  ruleStatus: ValidationRuleStatus;
  versionNumber: number;
  severity: ValidationSeverity;
  ruleConfig: Record<string, unknown>;
  errorMessageTemplate: string | null;
}

export interface DatasetSchemaVersionSummaryDto {
  id: BigIntId;
  datasetId: BigIntId;
  versionNumber: number;
  status: SchemaVersionStatus;
  businessKeyColumns: string[];
  fieldCount: number;
  ruleCount: number;
  changeNote: string | null;
  activatedBy: BigIntId | null;
  activatedAt: string | null;
  createdBy: BigIntId;
  createdAt: string;
}

export interface DatasetSchemaVersionDto {
  id: BigIntId;
  datasetId: BigIntId;
  versionNumber: number;
  status: SchemaVersionStatus;
  fieldsDefinition: SchemaFieldDefinitionDto[];
  businessKeyColumns: string[];
  validationRuleVersionIds: BigIntId[];
  validationRules: SchemaAttachedRuleVersionDto[];
  changeNote: string | null;
  activatedBy: BigIntId | null;
  activatedAt: string | null;
  createdBy: BigIntId;
  createdAt: string;
}

export interface CreateDatasetSchemaRequestDto {
  fieldsDefinition: SchemaFieldDefinitionDto[];
  businessKeyColumns: string[];
  validationRuleVersionIds?: BigIntId[];
  changeNote?: string | null;
}

export interface UpdateDatasetSchemaRequestDto {
  fieldsDefinition?: SchemaFieldDefinitionDto[];
  businessKeyColumns?: string[];
  validationRuleVersionIds?: BigIntId[];
  changeNote?: string | null;
}

export interface ActivateDatasetSchemaResponseDto {
  schemaVersion: DatasetSchemaVersionDto;
  previousActiveSchemaVersionId: BigIntId | null;
  unavailableChangeRequestCount: number;
  unavailableChangeSetCount: number;
}

export interface DatasetDto {
  id: BigIntId;
  projectId: BigIntId;
  code: string;
  name: string;
  domainType: string;
  description: string | null;
  status: DatasetStatus;
  currentVersionId: BigIntId | null;
  activeSchemaVersionId: BigIntId | null;
  isBusinessKeyLocked: boolean;
  hasPendingCommit: boolean;
  isOutdated: boolean;
  currentVersion: DatasetVersionSummaryDto | null;
  activeSchemaVersion: DatasetSchemaVersionSummaryDto | null;
  createdBy: BigIntId;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDatasetRequestDto {
  projectId: BigIntId;
  code: string;
  name: string;
  domainType: string;
  description?: string | null;
}

export interface UpdateDatasetRequestDto {
  name?: string;
  domainType?: string;
  description?: string | null;
  status?: DatasetStatus;
}

export interface DataSourceDto {
  id: BigIntId;
  projectId: BigIntId;
  code: string;
  name: string;
  sourceType: string;
  description: string | null;
  status: DataSourceStatus;
  createdBy: BigIntId;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDataSourceRequestDto {
  projectId: BigIntId;
  code: string;
  name: string;
  sourceType: string;
  description?: string | null;
}

export interface UpdateDataSourceRequestDto {
  name?: string;
  sourceType?: string;
  description?: string | null;
  status?: DataSourceStatus;
}

// --- Audit DTOs ---

export interface AuditEventDto {
  id: BigIntId;
  organizationId: BigIntId | null;
  projectId: BigIntId | null;
  actorType: AuditActorType;
  actorId: BigIntId | null;
  actorName?: string | null;
  actorEmail?: string | null;
  systemActorName: string | null;
  action: string;
  resourceType: string;
  resourceId: BigIntId | null;
  beforeValue: Record<string, unknown> | null;
  afterValue: Record<string, unknown> | null;
  reason: string | null;
  correlationId: string | null;
  createdAt: string;
}

export interface AuditEventListQueryDto extends OffsetPaginationQuery {
  projectId?: BigIntId;
  organizationId?: BigIntId;
  resourceType?: string;
  resourceId?: BigIntId;
  actorType?: AuditActorType;
  actorId?: BigIntId;
  systemActorName?: string;
  action?: string;
  correlationId?: string;
  from?: string;
  to?: string;
}

// --- Health DTO ---

export interface ServiceCheckStatusDto {
  status: 'up' | 'down';
  latencyMs: number;
  message?: string;
}

export interface HealthResponseDto {
  status: 'ok' | 'degraded';
  timestamp: string;
  services: {
    postgres: ServiceCheckStatusDto;
    redis: ServiceCheckStatusDto;
    minio: ServiceCheckStatusDto;
    duckdb: ServiceCheckStatusDto;
  };
}

// --- Phase 2: Data Intake & Validation DTOs ---

export const INTAKE_PROCESS_BATCH_JOB = 'intake-process-batch' as const;

export interface SourceScopeFilterConditionDto {
  field: string;
  op: 'EQ' | 'IN';
  value: string | number | boolean | Array<string | number | boolean>;
}

export type SourceScopeDto =
  | { mode: 'ENTIRE_DATASET' }
  | { mode: 'FILTER'; conditions: SourceScopeFilterConditionDto[] };

export interface ColumnProfileStatDto {
  columnName: string;
  declaredDataType: SchemaFieldDataType | null;
  inferredDataType: string;
  presentInFile: boolean;
  totalCount: number;
  nullCount: number;
  nonNullCount: number;
  distinctCount: number;
  minValue: string | number | null;
  maxValue: string | number | null;
  invalidFormatCount: number;
  sampleValues: string[];
}

export interface DataBatchProfileDto {
  id: BigIntId;
  dataBatchId: BigIntId;
  totalRecords: number;
  duplicateBkCount: number;
  columnStats: ColumnProfileStatDto[];
  profiledAt: string;
}

export interface ValidationRuleErrorSummaryDto {
  ruleCode: string;
  ruleVersion: number | null;
  ruleType: string;
  fieldName: string | null;
  severity: ValidationSeverity;
  count: number;
  sampleMessages: string[];
}

export interface ValidationErrorSummaryDto {
  totalErrors: number;
  totalWarnings: number;
  byRule: ValidationRuleErrorSummaryDto[];
}

export interface ValidationRunDto {
  id: BigIntId;
  datasetId: BigIntId;
  schemaVersionId: BigIntId;
  targetType: ValidationTargetType;
  dataBatchId: BigIntId | null;
  changeSetId: BigIntId | null;
  status: ValidationRunStatus;
  errorCount: number;
  errorSummary: ValidationErrorSummaryDto | null;
  hasErrorReport: boolean;
  executedAt: string;
  completedAt: string | null;
}

export interface DataBatchDto {
  id: BigIntId;
  datasetId: BigIntId;
  dataSourceId: BigIntId;
  dataSourceName?: string;
  schemaVersionId: BigIntId;
  schemaVersionNumber?: number;
  importMode: ImportMode;
  originalFileName: string;
  fileFormat: FileFormat;
  fileSizeBytes: BigIntId;
  fileChecksum: string;
  sourceScope: SourceScopeDto | null;
  recordCount: number | null;
  status: DataBatchStatus;
  uploadedBy: BigIntId;
  uploadedAt: string;
  updatedAt: string;
  latestValidationRun?: ValidationRunDto | null;
  profile?: DataBatchProfileDto | null;
}

export interface ImportAcceptedResponseDto {
  jobId: string;
  resourceId: BigIntId;
  status: 'QUEUED';
  batch: DataBatchDto;
}

export interface IntakeJobPayload {
  batchId: BigIntId;
  datasetId: BigIntId;
  projectId: BigIntId;
  organizationId: BigIntId;
  correlationId?: string | null;
}

// --- Phase 3: Reconciliation DTOs ---

export const RECONCILIATION_RUN_JOB = 'reconciliation-run' as const;

export interface ImportChangeRequestSummaryDto {
  id: BigIntId;
  status: ChangeRequestStatus;
  requesterId: BigIntId;
  requestReason: string;
  bulkDeleteCandidateAction: DeleteCandidateDecision | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReconciliationDto {
  id: BigIntId;
  datasetId: BigIntId;
  dataBatchId: BigIntId;
  baseDatasetVersionId: BigIntId | null;
  baseDatasetVersionNumber?: number | null;
  schemaVersionId: BigIntId;
  schemaVersionNumber?: number;
  importMode?: ImportMode;
  sourceScope?: SourceScopeDto | null;
  status: ReconciliationStatus;
  hasDiffParquet: boolean;
  insertCount: number;
  updateCount: number;
  unchangedCount: number;
  deleteCandidateCount: number;
  conflictCount: number;
  openConflictCount: number;
  totalConflictFieldCount: number;
  noChange: boolean;
  changeRequestId: BigIntId | null;
  changeRequest: ImportChangeRequestSummaryDto | null;
  startedAt: string | null;
  completedAt: string | null;
  createdBy: BigIntId;
  createdAt: string;
  updatedAt: string;
}

export interface ReconciliationAcceptedResponseDto {
  jobId: string;
  resourceId: BigIntId;
  status: 'QUEUED';
  reconciliation: ReconciliationDto;
}

export interface ReconciliationJobPayload {
  reconciliationId: BigIntId;
  batchId: BigIntId;
  datasetId: BigIntId;
  projectId: BigIntId;
  organizationId: BigIntId;
  actorId: BigIntId;
  correlationId?: string | null;
}

export interface ReconciliationDiffFieldDto {
  fieldName: string;
  currentValue: unknown;
  incomingValue: unknown;
  existingProposedValue: unknown;
  classification: ReconciliationClassification;
  conflictId: BigIntId | null;
  conflictStatus: ReconciliationConflictStatus | null;
  resolutionValue: unknown;
  resolutionReason: string | null;
}

export interface ReconciliationDiffItemDto {
  businessKeyHash: string;
  businessKeyDisplay: string;
  businessKeyValues: Record<string, unknown>;
  classification: ReconciliationClassification;
  changeSource: string;
  changedFields: string[];
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  fieldDiffs: ReconciliationDiffFieldDto[];
}

export interface ReconciliationItemsQueryFilterDto {
  field: 'classification' | 'businessKey' | 'businessKeyHash';
  op: 'EQ' | 'IN' | 'CONTAINS';
  value: string | string[];
}

export interface ReconciliationItemsQuerySortDto {
  field: 'businessKey' | 'classification';
  direction: 'ASC' | 'DESC';
}

export interface QueryReconciliationItemsRequestDto {
  page?: number;
  limit?: number;
  classifications?: ReconciliationClassification[];
  searchBusinessKey?: string;
  sort?: ReconciliationItemsQuerySortDto[];
  filters?: ReconciliationItemsQueryFilterDto[];
}

export interface QueryReconciliationItemsResponseDto {
  reconciliationId: BigIntId;
  schemaVersionId: BigIntId;
  businessKeyColumns: string[];
  columns: string[];
  items: ReconciliationDiffItemDto[];
}

export interface ReconciliationConflictPreviousStateDto {
  status: ReconciliationConflictStatus;
  resolutionValue: unknown;
  resolutionReason: string | null;
  resolvedBy: BigIntId | null;
  resolvedAt: string | null;
}

export interface ReconciliationConflictDto {
  id: BigIntId;
  reconciliationId: BigIntId;
  businessKeyHash: string;
  businessKeyValues: Record<string, unknown>;
  fieldName: string;
  currentValue: unknown;
  incomingValue: unknown;
  existingProposedValue: unknown;
  status: ReconciliationConflictStatus;
  resolutionValue: unknown;
  resolutionReason: string | null;
  previousState: ReconciliationConflictPreviousStateDto | null;
  resolvedBy: BigIntId | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface ResolveConflictItemDto {
  conflictId: BigIntId;
  resolutionValue: unknown;
  resolutionReason: string;
}

export interface ResolveConflictsRequestDto {
  resolutions: ResolveConflictItemDto[];
}

export interface ResolveConflictsResponseDto {
  reconciliationId: BigIntId;
  resolvedCount: number;
  openConflictCount: number;
  conflicts: ReconciliationConflictDto[];
}

// --- Phase 4: Change Management DTOs ---

export const CS_VALIDATE_JOB = 'change-set-validate' as const;
export const CR_APPLY_JOB = 'change-request-apply' as const;
export const CS_APPLY_JOB = 'change-set-apply' as const;
export const ZOMBIE_LOCK_RESCUE_JOB = 'zombie-lock-rescue' as const;
export const ARTIFACT_CLEANUP_SWEEP_JOB = 'artifact-cleanup-sweep' as const;

export interface CsValidateJobPayload {
  changeSetId: BigIntId;
  validationRunId: BigIntId;
  datasetId: BigIntId;
  projectId: BigIntId;
  organizationId: BigIntId;
  actorId: BigIntId;
  correlationId?: string | null;
}

export interface CrApplyJobPayload {
  changeRequestId: BigIntId;
  datasetId: BigIntId;
  projectId: BigIntId;
  organizationId: BigIntId;
  commitId: string;
  approverId: BigIntId;
  approvalReason?: string | null;
  correlationId?: string | null;
}

export interface CsApplyJobPayload {
  changeSetId: BigIntId;
  datasetId: BigIntId;
  projectId: BigIntId;
  organizationId: BigIntId;
  commitId: string;
  approverId: BigIntId;
  approvalReason?: string | null;
  correlationId?: string | null;
}

export interface ApprovalDto {
  id: BigIntId;
  targetType: ApprovalTargetType;
  changeRequestId: BigIntId | null;
  changeSetId: BigIntId | null;
  decision: ApprovalDecision;
  actorId: BigIntId;
  actorName?: string;
  actorEmail?: string;
  reason: string | null;
  decidedAt: string;
}

export interface UpsertManualCrItemDto {
  businessKeyValues: Record<string, unknown>;
  changeType: ChangeItemType;
  fieldName?: string | null;
  proposedValue?: unknown;
  oldValue?: unknown;
  source?: string;
  reason?: string | null;
}

export interface CreateChangeRequestDto {
  datasetId: BigIntId;
  requestReason: string;
  items?: UpsertManualCrItemDto[];
}

export interface UpdateChangeRequestDto {
  requestReason: string;
}

export interface AddChangeRequestItemsDto {
  items: UpsertManualCrItemDto[];
}

export interface ManualChangeRequestItemDto {
  id: BigIntId;
  changeRequestId: BigIntId;
  businessKeyHash: string;
  businessKeyValues: Record<string, unknown>;
  changeType: ChangeItemType;
  fieldName: string | null;
  oldValue: unknown;
  proposedValue: unknown;
  source: string;
  reason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CrDeleteDecisionDto {
  id: BigIntId;
  changeRequestId: BigIntId;
  businessKeyHash: string;
  businessKeyValues: Record<string, unknown>;
  decision: DeleteCandidateDecision;
  reason: string | null;
  decidedBy: BigIntId;
  decidedAt: string;
}

export type DecideDeleteCandidatesRequestDto =
  | {
      mode: 'BULK';
      decision: DeleteCandidateDecision;
      reason?: string | null;
      clearIndividualOverrides?: boolean;
    }
  | {
      mode: 'INDIVIDUAL';
      decisions: Array<{
        businessKeyValues: Record<string, unknown>;
        decision: DeleteCandidateDecision;
        reason?: string | null;
      }>;
    };

export interface ChangeRequestDto {
  id: BigIntId;
  datasetId: BigIntId;
  baseDatasetVersionId: BigIntId | null;
  baseDatasetVersionNumber?: number | null;
  schemaVersionId: BigIntId;
  schemaVersionNumber?: number;
  sourceType: ChangeRequestSourceType;
  sourceBatchId: BigIntId | null;
  reconciliationId: BigIntId | null;
  requesterId: BigIntId;
  requesterName?: string;
  requesterEmail?: string;
  requestReason: string;
  status: ChangeRequestStatus;
  bulkDeleteCandidateAction: DeleteCandidateDecision | null;
  appliedDatasetVersionId: BigIntId | null;
  appliedDatasetVersionNumber?: number | null;
  unavailableReason: string | null;
  unavailableAt: string | null;
  unavailableByVersionId: BigIntId | null;
  unavailableBySchemaVersionId: BigIntId | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  manualItemCount?: number;
  openConflictCount?: number;
  totalConflictFieldCount?: number;
  deleteCandidateCount?: number;
  decidedDeleteCandidateCount?: number;
  activeChangeSetId?: BigIntId | null;
  approvals?: ApprovalDto[];
  deleteDecisions?: CrDeleteDecisionDto[];
}

export interface SubmitChangeRequestMetaDto {
  groupingWarning?: {
    eligibleCount: number;
    eligibleChangeRequestIds: BigIntId[];
    message: string;
  } | null;
}

export interface RejectReasonRequestDto {
  reason: string;
}

export interface ApproveActionRequestDto {
  reason?: string | null;
}

export interface ChangeRequestApproveAcceptedDto {
  jobId: string;
  resourceId: BigIntId;
  status: 'APPLYING';
  commitId: string;
  changeRequest: ChangeRequestDto;
}

export interface QueryChangeRequestItemsRequestDto {
  page?: number;
  limit?: number;
  changeTypes?: Array<ChangeItemType | ReconciliationClassification>;
  searchBusinessKey?: string;
  includeUnchanged?: boolean;
  sort?: Array<{
    field: 'businessKey' | 'changeType' | 'createdAt';
    direction: 'ASC' | 'DESC';
  }>;
  filters?: Array<{
    field: 'changeType' | 'businessKey' | 'businessKeyHash' | 'fieldName';
    op: 'EQ' | 'IN' | 'CONTAINS';
    value: string | string[];
  }>;
}

export interface ChangeRequestItemViewDto {
  itemId: BigIntId | null;
  businessKeyHash: string;
  businessKeyDisplay: string;
  businessKeyValues: Record<string, unknown>;
  changeType: ChangeItemType | ReconciliationClassification;
  fieldName: string | null;
  oldValue: unknown;
  proposedValue: unknown;
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  changedFields: string[];
  fieldDiffs: ReconciliationDiffFieldDto[];
  source: string;
  reason: string | null;
  deleteDecision: DeleteCandidateDecision | null;
  deleteDecisionSource: 'BULK' | 'INDIVIDUAL' | null;
  deleteDecisionReason: string | null;
}

export interface QueryChangeRequestItemsResponseDto {
  changeRequestId: BigIntId;
  sourceType: ChangeRequestSourceType;
  schemaVersionId: BigIntId;
  businessKeyColumns: string[];
  columns: string[];
  bulkDeleteCandidateAction: DeleteCandidateDecision | null;
  items: ChangeRequestItemViewDto[];
}

export interface CreateChangeSetRequestDto {
  datasetId: BigIntId;
  baseDatasetVersionId?: BigIntId | null;
  changeRequestIds?: BigIntId[];
  bundleAllEligible?: boolean;
}

export interface AddChangeSetMembersRequestDto {
  changeRequestIds: BigIntId[];
}

export interface RejectChangeSetMemberRequestDto {
  changeRequestId: BigIntId;
  reason: string;
}

export interface ChangeSetMemberDto {
  id: BigIntId;
  changeSetId: BigIntId;
  changeRequestId: BigIntId;
  membershipStatus: ChangeSetMemberStatus;
  addedBy: BigIntId;
  addedByName?: string;
  addedAt: string;
  removedBy: BigIntId | null;
  removedAt: string | null;
  rejectedBy: BigIntId | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  changeRequest?: ChangeRequestDto;
}

export interface MissingEligibleChangeRequestDto {
  id: BigIntId;
  sourceType: ChangeRequestSourceType;
  requesterId: BigIntId;
  requesterName?: string;
  requestReason: string;
  submittedAt: string | null;
}

export interface ChangeSetDto {
  id: BigIntId;
  datasetId: BigIntId;
  baseDatasetVersionId: BigIntId | null;
  baseDatasetVersionNumber?: number | null;
  schemaVersionId: BigIntId;
  schemaVersionNumber?: number;
  status: ChangeSetStatus;
  latestValidationRunId: BigIntId | null;
  latestValidationRun?: ValidationRunDto | null;
  appliedDatasetVersionId: BigIntId | null;
  appliedDatasetVersionNumber?: number | null;
  unavailableReason: string | null;
  unavailableAt: string | null;
  unavailableByVersionId: BigIntId | null;
  unavailableBySchemaVersionId: BigIntId | null;
  createdBy: BigIntId;
  createdByName?: string;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  activeMemberCount: number;
  totalMemberCount: number;
  isComplete: boolean;
  missingSubmittedCount: number;
  missingSubmittedChangeRequests?: MissingEligibleChangeRequestDto[];
  members?: ChangeSetMemberDto[];
  approvals?: ApprovalDto[];
}

export interface ChangeSetValidateAcceptedDto {
  jobId: string;
  resourceId: BigIntId;
  status: 'QUEUED';
  validationRunId: BigIntId;
  changeSet: ChangeSetDto;
}

export interface ChangeSetApproveAcceptedDto {
  jobId: string;
  resourceId: BigIntId;
  status: 'APPLYING';
  commitId: string;
  changeSet: ChangeSetDto;
}

export interface DatasetVersionChangeSummaryDto {
  insertedCount: number;
  updatedCount: number;
  deletedCount: number;
  unchangedCount: number;
  totalRecordCount: number;
  changeRequestIds: BigIntId[];
}

// --- Phase 5: Versioning & Audit DTOs ---

export const IDEMPOTENCY_CLEANUP_JOB = 'idempotency-cleanup' as const;

export interface DatasetVersionDto {
  id: BigIntId;
  datasetId: BigIntId;
  versionNumber: number;
  parentVersionId: BigIntId | null;
  schemaVersionId: BigIntId;
  schemaVersionNumber?: number;
  operationType: DatasetVersionOperationType;
  sourceChangeRequestId: BigIntId | null;
  sourceChangeSetId: BigIntId | null;
  sourceExecutionId: BigIntId | null;
  transformationVersionId: BigIntId | null;
  contentHash: string;
  recordCount: number;
  status: DatasetVersionStatus;
  isOutdated: boolean;
  outdatedAt: string | null;
  changeSummary: DatasetVersionChangeSummaryDto | Record<string, unknown> | null;
  createdBy: BigIntId;
  createdByName?: string;
  createdByEmail?: string;
  createdAt: string;
}

export interface DatasetVersionChangeRequestProvenanceDto {
  id: BigIntId;
  sourceType: ChangeRequestSourceType;
  status: ChangeRequestStatus;
  requesterId: BigIntId;
  requesterName?: string;
  requesterEmail?: string;
  requestReason: string;
  sourceBatchId: BigIntId | null;
  reconciliationId: BigIntId | null;
  submittedAt: string | null;
  createdAt: string;
  itemsQueryEndpoint: string;
}

export interface DatasetVersionChangeSetProvenanceDto {
  id: BigIntId;
  status: ChangeSetStatus;
  createdBy: BigIntId;
  createdByName?: string;
  createdByEmail?: string;
  submittedAt: string | null;
  createdAt: string;
  appliedChangeRequests: DatasetVersionChangeRequestProvenanceDto[];
}

export interface DatasetVersionExecutionProvenanceDto {
  id: BigIntId;
  pipelineVersionId: BigIntId | null;
  transformerNodeId: BigIntId | null;
  transformationVersionId: BigIntId | null;
  executedBy: BigIntId | null;
  executedByName?: string;
  executedAt: string | null;
}

export interface DatasetVersionProvenanceDto {
  operationType: DatasetVersionOperationType;
  changeRequest: DatasetVersionChangeRequestProvenanceDto | null;
  changeSet: DatasetVersionChangeSetProvenanceDto | null;
  execution: DatasetVersionExecutionProvenanceDto | null;
}

export interface DatasetVersionDetailDto extends DatasetVersionDto {
  parentVersion: DatasetVersionSummaryDto | null;
  schemaVersion: DatasetSchemaVersionDto;
  provenance: DatasetVersionProvenanceDto;
}

export interface DatasetVersionChangesDto {
  versionId: BigIntId;
  datasetId: BigIntId;
  versionNumber: number;
  parentVersionId: BigIntId | null;
  parentVersion: DatasetVersionSummaryDto | null;
  schemaVersionId: BigIntId;
  schemaVersionNumber?: number;
  schemaChangedFromParent: boolean;
  operationType: DatasetVersionOperationType;
  changeSummary: DatasetVersionChangeSummaryDto | Record<string, unknown> | null;
  provenance: DatasetVersionProvenanceDto;
}

export type VersionRowFilterOp =
  | 'EQ'
  | 'NEQ'
  | 'IN'
  | 'CONTAINS'
  | 'GTE'
  | 'LTE'
  | 'IS_NULL'
  | 'IS_NOT_NULL';

export interface VersionRowFilterDto {
  field: string;
  op: VersionRowFilterOp;
  value?: string | number | boolean | Array<string | number | boolean> | null;
}

export interface VersionRowSortDto {
  field: string;
  direction: 'ASC' | 'DESC';
}

export interface QueryVersionRowsRequestDto {
  page?: number;
  limit?: number;
  columns?: string[];
  sort?: VersionRowSortDto[];
  filters?: VersionRowFilterDto[];
  search?: string;
}

export interface QueryVersionRowsResponseDto {
  versionId: BigIntId;
  datasetId: BigIntId;
  schemaVersionId: BigIntId;
  businessKeyColumns: string[];
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

// --- Phase 6: Transformation Sandbox & Pipeline DTOs ---

export const TRANSFORM_RUN_JOB = 'transformation-run' as const;
export const SANDBOX_REAPER_JOB = 'sandbox-reaper' as const;
export const WORKER_TEMP_SWEEP_JOB = 'worker-temp-sweep' as const;
export const DEFAULT_SANDBOX_IMAGE_TAG = 'dmgw-py-runtime:1.0.0' as const;
export const DEFAULT_SANDBOX_PYTHON_VERSION = '3.12' as const;
export const DEFAULT_SANDBOX_ALLOWED_PACKAGES = {
  pandas: '2.2.3',
  pyarrow: '18.1.0',
  numpy: '2.1.3',
} as const;

export interface TransformRunJobPayload {
  runId: BigIntId;
  pipelineId: BigIntId;
  pipelineVersionId: BigIntId;
  transformerNodeId: BigIntId;
  transformationVersionId: BigIntId;
  projectId: BigIntId;
  organizationId: BigIntId;
  triggeredBy: BigIntId;
  correlationId?: string | null;
}

export type TransformationDependencyManifest = Record<string, string>;

export interface TransformationInputContractEntryDto {
  datasetId: BigIntId;
  description?: string;
}

export interface TransformationOutputContractEntryDto {
  targetDatasetId: BigIntId;
  expectedSchemaVersionId?: BigIntId | null;
  description?: string;
}

export type TransformationInputContract = Record<string, TransformationInputContractEntryDto>;
export type TransformationOutputContract = Record<string, TransformationOutputContractEntryDto>;

export interface PipelineDto {
  id: BigIntId;
  projectId: BigIntId;
  code: string;
  name: string;
  description: string | null;
  status: EntityStatus;
  activeVersionId: BigIntId | null;
  activeVersionNumber?: number | null;
  transformerCount?: number;
  createdBy: BigIntId;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePipelineRequestDto {
  projectId: BigIntId;
  code: string;
  name: string;
  description?: string | null;
}

export interface UpdatePipelineRequestDto {
  name?: string;
  description?: string | null;
  status?: EntityStatus;
}

export interface TransformationVersionSummaryDto {
  id: BigIntId;
  transformationId: BigIntId;
  versionNumber: number;
  runtimeImageId: BigIntId;
  runtimeImageTag: string;
  status: EntityStatus;
  createdBy: BigIntId;
  createdAt: string;
}

export interface TransformationVersionDto extends TransformationVersionSummaryDto {
  sourceCode: string;
  dependencyManifest: TransformationDependencyManifest;
  inputContract: TransformationInputContract;
  outputContract: TransformationOutputContract;
  createdByName?: string;
  createdByEmail?: string;
}

export interface CreateTransformationVersionRequestDto {
  sourceCode: string;
  runtimeImageId: BigIntId;
  dependencyManifest: TransformationDependencyManifest;
  inputContract: TransformationInputContract;
  outputContract: TransformationOutputContract;
}

export interface TransformerNodeDto {
  id: BigIntId;
  pipelineId: BigIntId;
  nodeKey: string;
  nodeType: 'TRANSFORMER_NODE';
  name: string;
  posX: number;
  posY: number;
  status: EntityStatus;
  transformationId: BigIntId;
  latestVersionId: BigIntId | null;
  latestVersionNumber?: number | null;
  latestVersion?: TransformationVersionSummaryDto | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTransformerNodeRequestDto {
  nodeKey: string;
  name: string;
  posX?: number;
  posY?: number;
}

export interface ExecTestTransformationRequestDto {
  transformationVersionId?: BigIntId;
  inputVersions: Record<string, BigIntId>;
  parameters?: Record<string, unknown> | null;
}

export interface TransformationRunDto {
  id: BigIntId;
  pipelineVersionId: BigIntId;
  transformerNodeId: BigIntId;
  transformationVersionId: BigIntId;
  transformationVersionNumber?: number;
  runMode: TransformationRunMode;
  status: TransformationRunStatus;
  inputVersionsSnapshot: Record<string, BigIntId>;
  parameters: Record<string, unknown> | null;
  bullmqJobId: string | null;
  containerId: string | null;
  errorSummary: string | null;
  triggeredBy: BigIntId;
  triggeredByName?: string;
  queuedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface ExecTestAcceptedResponseDto {
  jobId: string;
  resourceId: BigIntId;
  status: 'QUEUED';
  run: TransformationRunDto;
}

export interface TransformationRunLogEntryDto {
  id: BigIntId;
  transformationRunId: BigIntId;
  seqOffset: number;
  streamType: LogStreamType;
  content: string;
  createdAt: string;
}

export interface TransformationRunLogsResponseDto {
  runId: BigIntId;
  status: TransformationRunStatus;
  afterOffset: number;
  nextOffset: number;
  hasMore: boolean;
  entries: TransformationRunLogEntryDto[];
}

export interface CancelTransformationRunResponseDto {
  run: TransformationRunDto;
}

// --- Phase 7: Pipeline DAG, EXEC_TEST Preview, Transformation Draft & Lazy Lineage DTOs ---

export const EXEC_TEST_REDIS_KEY_PREFIX = 'dmgw:exec-test:' as const;
export const EXEC_TEST_TTL_SEC = 1800 as const;
export const EXEC_TEST_MAX_PREVIEW_ROWS = 100 as const;
export const EXEC_TEST_MAX_JSON_BYTES = 524_288 as const;

export interface PipelineGraphNodeDto {
  id: BigIntId;
  nodeKey: string;
  nodeType: PipelineNodeType;
  name: string;
  posX: number;
  posY: number;
  status: EntityStatus;
  datasetId: BigIntId | null;
  datasetCode?: string | null;
  datasetName?: string | null;
  datasetCurrentVersionId?: BigIntId | null;
  datasetCurrentVersionNumber?: number | null;
  isOutdated?: boolean;
  transformationId?: BigIntId | null;
  transformationVersionId?: BigIntId | null;
  latestVersionId?: BigIntId | null;
  latestVersionNumber?: number | null;
  hasDraft?: boolean;
  configSnapshot?: Record<string, unknown> | null;
}

export interface PipelineGraphEdgeDto {
  id: BigIntId;
  sourceNodeId: BigIntId;
  sourceNodeKey: string;
  targetNodeId: BigIntId;
  targetNodeKey: string;
  edgeRole: PipelineEdgeRole;
  contractKey: string | null;
}

export interface PipelineVersionSummaryDto {
  id: BigIntId;
  pipelineId: BigIntId;
  versionNumber: number;
  status: EntityStatus;
  restoredFromVersionId: BigIntId | null;
  changeNote: string | null;
  nodeCount?: number;
  edgeCount?: number;
  createdBy: BigIntId;
  createdByName?: string;
  createdAt: string;
}

export interface PipelineGraphDto {
  pipelineId: BigIntId;
  version: PipelineVersionSummaryDto;
  maxDagNodes: number;
  nodes: PipelineGraphNodeDto[];
  edges: PipelineGraphEdgeDto[];
}

export interface SavePipelineGraphNodeInputDto {
  nodeKey: string;
  nodeType: PipelineNodeType;
  name: string;
  datasetId?: BigIntId | null;
  transformationVersionId?: BigIntId | null;
  posX?: number;
  posY?: number;
  configSnapshot?: Record<string, unknown> | null;
}

export interface SavePipelineGraphEdgeInputDto {
  sourceNodeKey: string;
  targetNodeKey: string;
  edgeRole?: PipelineEdgeRole;
  contractKey?: string | null;
}

export interface SavePipelineGraphRequestDto {
  nodes: SavePipelineGraphNodeInputDto[];
  edges: SavePipelineGraphEdgeInputDto[];
  changeNote?: string | null;
}

export interface UpdatePipelineLayoutPositionDto {
  nodeId?: BigIntId;
  nodeKey?: string;
  posX: number;
  posY: number;
}

export interface UpdatePipelineLayoutRequestDto {
  positions: UpdatePipelineLayoutPositionDto[];
}

export interface RestorePipelineVersionRequestDto {
  changeNote?: string | null;
}

export interface ExecTestOutputPreviewDto {
  outputName: string;
  targetDatasetId: BigIntId | null;
  rowCount: number;
  sampleRowCount: number;
  truncated: boolean;
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

export interface ExecTestResultDto {
  runId: BigIntId;
  transformationVersionId: BigIntId;
  generatedAt: string;
  expiresAt: string;
  outputs: Record<string, ExecTestOutputPreviewDto>;
}

export interface ExecuteTransformationRequestDto {
  transformationVersionId?: BigIntId;
  inputVersions: Record<string, BigIntId>;
  parameters?: Record<string, unknown> | null;
}

export interface ExecuteTransformationAcceptedResponseDto {
  jobId: string;
  resourceId: BigIntId;
  status: 'QUEUED';
  run: TransformationRunDto;
}

export interface TransformationDraftInputDto {
  id: BigIntId;
  inputName: string;
  datasetId: BigIntId;
  datasetCode?: string;
  datasetName?: string;
  datasetVersionId: BigIntId;
  datasetVersionNumber?: number;
  datasetVersionStatus?: DatasetVersionStatus;
}

export interface TransformationDraftOutputValidationSummaryDto {
  passed: boolean;
  errorCount: number;
  warningCount: number;
  errorSummary?: ValidationErrorSummaryDto | null;
}

export interface TransformationDraftOutputDto {
  id: BigIntId;
  outputName: string;
  targetDatasetId: BigIntId;
  targetDatasetCode?: string;
  targetDatasetName?: string;
  expectedBaseVersionId: BigIntId | null;
  expectedBaseVersionNumber?: number | null;
  currentTargetVersionId: BigIntId | null;
  currentTargetVersionNumber?: number | null;
  validatedSchemaVersionId: BigIntId;
  currentActiveSchemaVersionId: BigIntId | null;
  isTargetVersionChanged: boolean;
  isSchemaMismatched: boolean;
  artifactS3Key: string;
  contentHash: string;
  recordCount: number;
  validationSummary:
    | TransformationDraftOutputValidationSummaryDto
    | Record<string, unknown>
    | null;
}

export interface StaleTargetDatasetDto {
  outputName: string;
  targetDatasetId: BigIntId;
  targetDatasetCode?: string;
  targetDatasetName?: string;
  expectedBaseVersionId: BigIntId | null;
  currentVersionId: BigIntId | null;
}

export interface SchemaMismatchTargetDto {
  outputName: string;
  targetDatasetId: BigIntId;
  validatedSchemaVersionId: BigIntId;
  currentActiveSchemaVersionId: BigIntId | null;
}

export interface TransformationDraftDto {
  id: BigIntId;
  transformerNodeId: BigIntId;
  pipelineId: BigIntId;
  sourceRunId: BigIntId;
  pipelineVersionId: BigIntId;
  transformationVersionId: BigIntId;
  transformationVersionNumber?: number;
  runtimeImageTag: string;
  dependencyManifest: TransformationDependencyManifest;
  parameters: Record<string, unknown> | null;
  outputValidationResult: Record<string, unknown>;
  createdBy: BigIntId;
  createdByName?: string;
  createdAt: string;
  inputs: TransformationDraftInputDto[];
  outputs: TransformationDraftOutputDto[];
  staleTargetDatasets: StaleTargetDatasetDto[];
  schemaMismatchTargets: SchemaMismatchTargetDto[];
}

export interface PublishDraftRequestDto {
  acknowledgedTargetVersions?: Record<string, BigIntId | null>;
  expectedDraftId?: BigIntId;
}

export interface RejectDraftRequestDto {
  reason?: string | null;
  expectedDraftId?: BigIntId;
}

export interface PublishDraftOutputResultDto {
  outputName: string;
  datasetId: BigIntId;
  datasetVersionId: BigIntId;
  versionNumber: number;
  supersededVersionId: BigIntId | null;
  unavailableChangeRequestCount: number;
  unavailableChangeSetCount: number;
  outdatedDownstreamCount: number;
}

export interface PublishDraftResponseDto {
  execution: ExecutionDto;
  publishedOutputs: PublishDraftOutputResultDto[];
}

export interface RejectDraftResponseDto {
  deletedDraftId: BigIntId;
  transformerNodeId: BigIntId;
  queuedCleanupCount: number;
}

export interface QueryDraftOutputRowsResponseDto {
  draftId: BigIntId;
  outputName: string;
  targetDatasetId: BigIntId;
  schemaVersionId: BigIntId;
  businessKeyColumns: string[];
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

export interface ExecutionInputDto {
  id: BigIntId;
  inputName: string;
  datasetId: BigIntId;
  datasetCode?: string;
  datasetName?: string;
  datasetVersionId: BigIntId;
  datasetVersionNumber?: number;
  datasetVersionStatus?: DatasetVersionStatus;
  isOutdated?: boolean;
}

export interface ExecutionOutputDto {
  id: BigIntId;
  outputName: string;
  datasetId: BigIntId;
  datasetCode?: string;
  datasetName?: string;
  datasetVersionId: BigIntId;
  datasetVersionNumber?: number;
  datasetVersionStatus?: DatasetVersionStatus;
  isOutdated?: boolean;
  recordCount?: number;
}

export interface ExecutionDto {
  id: BigIntId;
  pipelineId?: BigIntId;
  pipelineCode?: string;
  pipelineName?: string;
  pipelineVersionId: BigIntId;
  pipelineVersionNumber?: number;
  transformerNodeId: BigIntId;
  transformerNodeKey?: string;
  transformerNodeName?: string;
  transformationVersionId: BigIntId;
  transformationVersionNumber?: number;
  sourceRunId: BigIntId | null;
  runtimeImageTag: string;
  dependencyManifest: TransformationDependencyManifest;
  parameters: Record<string, unknown> | null;
  publishedBy: BigIntId;
  publishedByName?: string;
  publishedByEmail?: string;
  publishedAt: string;
  inputs: ExecutionInputDto[];
  outputs: ExecutionOutputDto[];
}

export type LineageDirection = 'UPSTREAM' | 'DOWNSTREAM' | 'BOTH';

export type LineageOriginType = 'TRANSFORMATION' | 'IMPORT_CR' | 'MANUAL_CR' | 'CHANGE_SET';

export interface LineageExecutionSummaryDto {
  id: BigIntId;
  pipelineId?: BigIntId;
  pipelineVersionId: BigIntId;
  transformerNodeId: BigIntId;
  transformerNodeName?: string;
  transformationVersionId: BigIntId;
  transformationVersionNumber?: number;
  runtimeImageTag: string;
  publishedBy: BigIntId;
  publishedByName?: string;
  publishedAt: string;
}

export interface LineageNodeDto {
  datasetId: BigIntId;
  datasetCode?: string;
  datasetName?: string;
  datasetVersionId: BigIntId;
  versionNumber?: number;
  status?: DatasetVersionStatus;
  isOutdated?: boolean;
  outdatedAt?: string | null;
  inputName?: string | null;
  outputName?: string | null;
  originType: LineageOriginType;
  operationType?: DatasetVersionOperationType;
  parentVersionId?: BigIntId | null;
  sourceChangeRequestId?: BigIntId | null;
  sourceChangeSetId?: BigIntId | null;
  sourceExecutionId?: BigIntId | null;
  sourceBatchId?: BigIntId | null;
  hasMoreUpstream: boolean;
  hasMoreDownstream?: boolean;
  isDeduplicated: boolean;
}

export interface LineageDownstreamEdgeDto {
  execution: LineageExecutionSummaryDto;
  inputName: string;
  outputName: string;
  targetNode: LineageNodeDto;
}

export interface ExpandLineageRequestDto {
  datasetVersionId: BigIntId;
  direction?: LineageDirection;
  cursor?: string | null;
  limit?: number;
  visitedVersionIds?: BigIntId[];
  currentDepth?: number;
}

export interface LineageSourceProvenanceDto {
  operationType: DatasetVersionOperationType;
  parentVersionId: BigIntId | null;
  sourceChangeRequestId: BigIntId | null;
  sourceChangeSetId: BigIntId | null;
  sourceBatchId: BigIntId | null;
  originType: LineageOriginType;
}

export interface ExpandLineageResponseDto {
  datasetVersionId: BigIntId;
  direction: LineageDirection;
  currentDepth: number;
  maxDepth: number;
  maxExpandNodes: number;
  execution: LineageExecutionSummaryDto | null;
  sourceProvenance?: LineageSourceProvenanceDto | null;
  upstreamNodes: LineageNodeDto[];
  downstreamEdges: LineageDownstreamEdgeDto[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface InitialLineageResponseDto {
  root: LineageNodeDto;
  dataNode?: {
    id: BigIntId;
    pipelineId: BigIntId;
    nodeKey: string;
    name: string;
  } | null;
  initialExpansion: ExpandLineageResponseDto;
}

// --- Phase 8: Export Delivery & Retention Cleanup DTOs ---

export const EXPORT_DELIVERY_JOB = 'export-delivery' as const;
export const RETENTION_CLEANUP_JOB = 'retention-cleanup' as const;

export interface ExportDeliveryJobPayload {
  deliveryId: BigIntId;
  datasetId: BigIntId;
  datasetVersionId: BigIntId;
  projectId: BigIntId;
  organizationId: BigIntId;
  exportFormat: ExportFormat;
  exportedBy: BigIntId;
  correlationId?: string | null;
}

export interface CreateExportRequestDto {
  datasetVersionId: BigIntId;
  exportFormat: ExportFormat;
  reason?: string | null;
}

export interface DeliveryArtifactDto {
  id: BigIntId;
  deliveryId: BigIntId;
  fileName: string;
  fileSizeBytes: BigIntId;
  fileChecksum: string;
  recordCount: number;
  createdAt: string;
}

export interface DeliveryDto {
  id: BigIntId;
  datasetId: BigIntId;
  datasetCode?: string;
  datasetName?: string;
  datasetVersionId: BigIntId;
  versionNumber?: number;
  versionStatus?: DatasetVersionStatus;
  versionContentHash?: string;
  isOutdated?: boolean;
  schemaVersionId?: BigIntId;
  schemaVersionNumber?: number;
  exportFormat: ExportFormat;
  status: DeliveryStatus;
  bullmqJobId: string | null;
  errorSummary: string | null;
  exportedBy: BigIntId;
  exportedByName?: string;
  exportedByEmail?: string;
  exportedAt: string;
  completedAt: string | null;
  updatedAt: string;
  artifacts: DeliveryArtifactDto[];
}

export interface DeliveryDetailDto extends DeliveryDto {
  projectId?: BigIntId;
}

export interface ExportAcceptedResponseDto {
  jobId: string;
  resourceId: BigIntId;
  status: 'QUEUED';
  delivery: DeliveryDto;
}

export interface RetentionProjectResultDto {
  projectId: BigIntId;
  retentionDays: number;
  cutoffIso: string;
  deletedRunLogsCount: number;
  queuedErrorReportsCount: number;
  error?: string | null;
}

export interface RetentionCleanupSummaryDto {
  executedAt: string;
  processedProjectCount: number;
  failedProjectCount: number;
  totalDeletedRunLogs: number;
  totalQueuedErrorReports: number;
  projects: RetentionProjectResultDto[];
}
