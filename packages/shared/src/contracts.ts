import {
  AuditActorType,
  DataBatchStatus,
  DatasetStatus,
  DatasetVersionOperationType,
  DatasetVersionStatus,
  DataSourceStatus,
  EntityStatus,
  FileFormat,
  ImportMode,
  MemberStatus,
  RbacScope,
  RuntimeImageStatus,
  SchemaFieldDataType,
  SchemaVersionStatus,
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
