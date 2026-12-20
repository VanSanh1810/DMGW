export const UserStatus = {
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED',
  INACTIVE: 'INACTIVE',
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

export const RbacScope = {
  SYSTEM: 'SYSTEM',
  ORGANIZATION: 'ORGANIZATION',
  PROJECT: 'PROJECT',
} as const;
export type RbacScope = (typeof RbacScope)[keyof typeof RbacScope];

export const EntityStatus = {
  ACTIVE: 'ACTIVE',
  ARCHIVED: 'ARCHIVED',
} as const;
export type EntityStatus = (typeof EntityStatus)[keyof typeof EntityStatus];

export const OrganizationStatus = EntityStatus;
export type OrganizationStatus = EntityStatus;

export const ProjectStatus = EntityStatus;
export type ProjectStatus = EntityStatus;

export const DatasetStatus = EntityStatus;
export type DatasetStatus = EntityStatus;

export const DataSourceStatus = EntityStatus;
export type DataSourceStatus = EntityStatus;

export const ValidationRuleStatus = EntityStatus;
export type ValidationRuleStatus = EntityStatus;

export const PipelineStatus = EntityStatus;
export type PipelineStatus = EntityStatus;

export const PipelineVersionStatus = EntityStatus;
export type PipelineVersionStatus = EntityStatus;

export const PipelineNodeStatus = EntityStatus;
export type PipelineNodeStatus = EntityStatus;

export const TransformationVersionStatus = EntityStatus;
export type TransformationVersionStatus = EntityStatus;

export const MemberStatus = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
} as const;
export type MemberStatus = (typeof MemberStatus)[keyof typeof MemberStatus];

export const RuntimeImageStatus = {
  ACTIVE: 'ACTIVE',
  DEPRECATED: 'DEPRECATED',
  DISABLED: 'DISABLED',
} as const;
export type RuntimeImageStatus = (typeof RuntimeImageStatus)[keyof typeof RuntimeImageStatus];

export const IdempotencyStatus = {
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
} as const;
export type IdempotencyStatus = (typeof IdempotencyStatus)[keyof typeof IdempotencyStatus];

export const ArtifactCleanupReason = {
  DRAFT_REPLACED: 'DRAFT_REPLACED',
  DRAFT_REJECTED: 'DRAFT_REJECTED',
  APPLY_FAILED: 'APPLY_FAILED',
  RETENTION_EXPIRED: 'RETENTION_EXPIRED',
  EXEC_TEST_TEMP: 'EXEC_TEST_TEMP',
} as const;
export type ArtifactCleanupReason =
  (typeof ArtifactCleanupReason)[keyof typeof ArtifactCleanupReason];

export const ArtifactCleanupStatus = {
  PENDING: 'PENDING',
  CLEANED: 'CLEANED',
  DEAD_LETTER: 'DEAD_LETTER',
} as const;
export type ArtifactCleanupStatus =
  (typeof ArtifactCleanupStatus)[keyof typeof ArtifactCleanupStatus];

export const SchemaVersionStatus = {
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  ARCHIVED: 'ARCHIVED',
} as const;
export type SchemaVersionStatus = (typeof SchemaVersionStatus)[keyof typeof SchemaVersionStatus];

export const SchemaFieldDataType = {
  STRING: 'STRING',
  INTEGER: 'INTEGER',
  DECIMAL: 'DECIMAL',
  BOOLEAN: 'BOOLEAN',
  DATE: 'DATE',
  TIMESTAMP: 'TIMESTAMP',
  JSON: 'JSON',
} as const;
export type SchemaFieldDataType =
  (typeof SchemaFieldDataType)[keyof typeof SchemaFieldDataType];

export const ValidationRuleType = {
  REQUIRED: 'REQUIRED',
  DATA_TYPE: 'DATA_TYPE',
  UNIQUE: 'UNIQUE',
  ENUM: 'ENUM',
  REFERENCE: 'REFERENCE',
  DATE_FORMAT: 'DATE_FORMAT',
  NUMERIC_RANGE: 'NUMERIC_RANGE',
  STRING_LENGTH: 'STRING_LENGTH',
  BUSINESS_KEY: 'BUSINESS_KEY',
} as const;
export type ValidationRuleType = (typeof ValidationRuleType)[keyof typeof ValidationRuleType];

export const ValidationSeverity = {
  ERROR: 'ERROR',
  WARNING: 'WARNING',
} as const;
export type ValidationSeverity = (typeof ValidationSeverity)[keyof typeof ValidationSeverity];

export const ImportMode = {
  FULL_IMPORT: 'FULL_IMPORT',
  DELTA_IMPORT: 'DELTA_IMPORT',
} as const;
export type ImportMode = (typeof ImportMode)[keyof typeof ImportMode];

export const FileFormat = {
  XLSX: 'XLSX',
  CSV: 'CSV',
} as const;
export type FileFormat = (typeof FileFormat)[keyof typeof FileFormat];

export const ExportFormat = FileFormat;
export type ExportFormat = FileFormat;

export const DataBatchStatus = {
  UPLOADED: 'UPLOADED',
  PROFILING: 'PROFILING',
  VALIDATING: 'VALIDATING',
  VALID: 'VALID',
  INVALID: 'INVALID',
  FAILED: 'FAILED',
} as const;
export type DataBatchStatus = (typeof DataBatchStatus)[keyof typeof DataBatchStatus];

export const ValidationTargetType = {
  DATA_BATCH: 'DATA_BATCH',
  CHANGE_SET: 'CHANGE_SET',
} as const;
export type ValidationTargetType =
  (typeof ValidationTargetType)[keyof typeof ValidationTargetType];

export const ValidationRunStatus = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  PASSED: 'PASSED',
  FAILED: 'FAILED',
  SYSTEM_ERROR: 'SYSTEM_ERROR',
} as const;
export type ValidationRunStatus = (typeof ValidationRunStatus)[keyof typeof ValidationRunStatus];

export const DatasetVersionOperationType = {
  CR_APPLY: 'CR_APPLY',
  CS_APPLY: 'CS_APPLY',
  TRANSFORMATION_PUBLISH: 'TRANSFORMATION_PUBLISH',
} as const;
export type DatasetVersionOperationType =
  (typeof DatasetVersionOperationType)[keyof typeof DatasetVersionOperationType];

export const DatasetVersionStatus = {
  DRAFT: 'DRAFT',
  VALIDATING: 'VALIDATING',
  PUBLISHED: 'PUBLISHED',
  SUPERSEDED: 'SUPERSEDED',
} as const;
export type DatasetVersionStatus =
  (typeof DatasetVersionStatus)[keyof typeof DatasetVersionStatus];

export const ReconciliationStatus = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  SYSTEM_ERROR: 'SYSTEM_ERROR',
} as const;
export type ReconciliationStatus =
  (typeof ReconciliationStatus)[keyof typeof ReconciliationStatus];

export const ReconciliationConflictStatus = {
  OPEN: 'OPEN',
  RESOLVED: 'RESOLVED',
} as const;
export type ReconciliationConflictStatus =
  (typeof ReconciliationConflictStatus)[keyof typeof ReconciliationConflictStatus];

export const ReconciliationClassification = {
  INSERT: 'INSERT',
  UPDATE: 'UPDATE',
  UNCHANGED: 'UNCHANGED',
  DELETE_CANDIDATE: 'DELETE_CANDIDATE',
  CONFLICT: 'CONFLICT',
  INVALID: 'INVALID',
} as const;
export type ReconciliationClassification =
  (typeof ReconciliationClassification)[keyof typeof ReconciliationClassification];

export const ChangeRequestSourceType = {
  IMPORT: 'IMPORT',
  MANUAL: 'MANUAL',
} as const;
export type ChangeRequestSourceType =
  (typeof ChangeRequestSourceType)[keyof typeof ChangeRequestSourceType];

export const ChangeRequestStatus = {
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  IN_CHANGE_SET: 'IN_CHANGE_SET',
  APPLYING: 'APPLYING',
  APPLIED: 'APPLIED',
  REJECTED: 'REJECTED',
  UNAVAILABLE: 'UNAVAILABLE',
  CANCELLED: 'CANCELLED',
} as const;
export type ChangeRequestStatus = (typeof ChangeRequestStatus)[keyof typeof ChangeRequestStatus];

export const DeleteCandidateDecision = {
  CONFIRM_DELETE: 'CONFIRM_DELETE',
  KEEP: 'KEEP',
} as const;
export type DeleteCandidateDecision =
  (typeof DeleteCandidateDecision)[keyof typeof DeleteCandidateDecision];

export const ChangeItemType = {
  INSERT: 'INSERT',
  UPDATE: 'UPDATE',
  DELETE: 'DELETE',
} as const;
export type ChangeItemType = (typeof ChangeItemType)[keyof typeof ChangeItemType];

export const ChangeSetStatus = {
  DRAFT: 'DRAFT',
  PENDING: 'PENDING',
  VALIDATING: 'VALIDATING',
  READY_FOR_APPROVAL: 'READY_FOR_APPROVAL',
  APPLYING: 'APPLYING',
  APPLIED: 'APPLIED',
  REJECTED: 'REJECTED',
  UNAVAILABLE: 'UNAVAILABLE',
} as const;
export type ChangeSetStatus = (typeof ChangeSetStatus)[keyof typeof ChangeSetStatus];

export const ChangeSetMemberStatus = {
  ACTIVE: 'ACTIVE',
  REMOVED: 'REMOVED',
  REJECTED: 'REJECTED',
} as const;
export type ChangeSetMemberStatus =
  (typeof ChangeSetMemberStatus)[keyof typeof ChangeSetMemberStatus];

export const ApprovalTargetType = {
  CHANGE_REQUEST: 'CHANGE_REQUEST',
  CHANGE_SET: 'CHANGE_SET',
  CHANGE_SET_MEMBER: 'CHANGE_SET_MEMBER',
} as const;
export type ApprovalTargetType = (typeof ApprovalTargetType)[keyof typeof ApprovalTargetType];

export const ApprovalDecision = {
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const;
export type ApprovalDecision = (typeof ApprovalDecision)[keyof typeof ApprovalDecision];

export const PipelineNodeType = {
  DATA_NODE: 'DATA_NODE',
  TRANSFORMER_NODE: 'TRANSFORMER_NODE',
} as const;
export type PipelineNodeType = (typeof PipelineNodeType)[keyof typeof PipelineNodeType];

export const PipelineEdgeRole = {
  INPUT: 'INPUT',
  OUTPUT: 'OUTPUT',
} as const;
export type PipelineEdgeRole = (typeof PipelineEdgeRole)[keyof typeof PipelineEdgeRole];

export const TransformationRunMode = {
  EXEC_TEST: 'EXEC_TEST',
  EXECUTE: 'EXECUTE',
} as const;
export type TransformationRunMode =
  (typeof TransformationRunMode)[keyof typeof TransformationRunMode];

export const TransformationRunStatus = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  CANCELLING: 'CANCELLING',
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
  TIMEOUT: 'TIMEOUT',
  CANCELLED: 'CANCELLED',
  SYSTEM_ERROR: 'SYSTEM_ERROR',
} as const;
export type TransformationRunStatus =
  (typeof TransformationRunStatus)[keyof typeof TransformationRunStatus];

export const LogStreamType = {
  STDOUT: 'STDOUT',
  STDERR: 'STDERR',
} as const;
export type LogStreamType = (typeof LogStreamType)[keyof typeof LogStreamType];

export const AuditActorType = {
  USER: 'USER',
  SYSTEM: 'SYSTEM',
} as const;
export type AuditActorType = (typeof AuditActorType)[keyof typeof AuditActorType];

export const DeliveryStatus = {
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const;
export type DeliveryStatus = (typeof DeliveryStatus)[keyof typeof DeliveryStatus];

export const QueueName = {
  DATA_HEAVY: 'data-heavy',
  TRANSFORM_EXEC: 'transform-exec',
  MAINTENANCE: 'maintenance',
} as const;
export type QueueName = (typeof QueueName)[keyof typeof QueueName];
