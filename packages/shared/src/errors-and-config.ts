export const ErrorCode = {
  // 400 Bad Request
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  INVALID_FILE_FORMAT: 'INVALID_FILE_FORMAT',
  FILE_SIZE_EXCEEDED: 'FILE_SIZE_EXCEEDED',
  DAG_CYCLE_DETECTED: 'DAG_CYCLE_DETECTED',
  DAG_NODE_LIMIT_EXCEEDED: 'DAG_NODE_LIMIT_EXCEEDED',
  CONFIG_EXCEEDS_CEILING: 'CONFIG_EXCEEDS_CEILING',

  // 401 Unauthorized
  UNAUTHORIZED: 'UNAUTHORIZED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  INVALID_REFRESH_TOKEN: 'INVALID_REFRESH_TOKEN',
  REFRESH_TOKEN_REUSE_DETECTED: 'REFRESH_TOKEN_REUSE_DETECTED',

  // 403 Forbidden
  FORBIDDEN: 'FORBIDDEN',
  SELF_APPROVAL_FORBIDDEN: 'SELF_APPROVAL_FORBIDDEN',
  USER_SUSPENDED: 'USER_SUSPENDED',

  // 404 Not Found
  RESOURCE_NOT_FOUND: 'RESOURCE_NOT_FOUND',

  // 409 Conflict
  DATASET_LOCKED: 'DATASET_LOCKED',
  IDEMPOTENCY_IN_PROGRESS: 'IDEMPOTENCY_IN_PROGRESS',
  IDEMPOTENCY_PAYLOAD_MISMATCH: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
  COMPLETENESS_CHECK_FAILED: 'COMPLETENESS_CHECK_FAILED',
  CONCURRENT_EXECUTION_EXISTS: 'CONCURRENT_EXECUTION_EXISTS',
  TARGET_VERSION_CHANGED: 'TARGET_VERSION_CHANGED',
  BUSINESS_KEY_LOCKED: 'BUSINESS_KEY_LOCKED',
  INVALID_STATE_TRANSITION: 'INVALID_STATE_TRANSITION',
  STALE_BASE_VERSION: 'STALE_BASE_VERSION',
  SCHEMA_MISMATCH: 'SCHEMA_MISMATCH',
  DUPLICATE_RESOURCE_CODE: 'DUPLICATE_RESOURCE_CODE',

  // 410 Gone
  EXEC_TEST_RESULT_EXPIRED: 'EXEC_TEST_RESULT_EXPIRED',

  // 422 Unprocessable Entity
  OPEN_CONFLICTS_EXIST: 'OPEN_CONFLICTS_EXIST',
  UNRESOLVED_DELETE_CANDIDATES: 'UNRESOLVED_DELETE_CANDIDATES',
  OUTPUT_CONTRACT_MISMATCH: 'OUTPUT_CONTRACT_MISMATCH',
  DISALLOWED_DEPENDENCY: 'DISALLOWED_DEPENDENCY',
  EMPTY_CHANGE_REQUEST: 'EMPTY_CHANGE_REQUEST',

  // 500 Internal Server Error
  INTERNAL_SERVER_ERROR: 'INTERNAL_SERVER_ERROR',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const SystemConfigKey = {
  UPLOAD_MAX_XLSX_SIZE_MB: 'upload.max_xlsx_size_mb',
  UPLOAD_MAX_CSV_SIZE_MB: 'upload.max_csv_size_mb',
  DATASET_MAX_RECORDS: 'dataset.max_records',
  SANDBOX_MAX_VCPU: 'sandbox.max_vcpu',
  SANDBOX_MAX_MEMORY_GB: 'sandbox.max_memory_gb',
  TRANSFORM_EXEC_TEST_TIMEOUT_SEC: 'transform.exec_test_timeout_sec',
  TRANSFORM_EXECUTE_TIMEOUT_SEC: 'transform.execute_timeout_sec',
  PIPELINE_MAX_DAG_NODES: 'pipeline.max_dag_nodes',
  LINEAGE_MAX_EXPAND_NODES: 'lineage.max_expand_nodes',
  LINEAGE_MAX_DEPTH: 'lineage.max_depth',
  PAGINATION_DEFAULT_LIMIT: 'pagination.default_limit',
  PAGINATION_MAX_LIMIT: 'pagination.max_limit',
  PAGINATION_DATA_DEFAULT_LIMIT: 'pagination.data_default_limit',
  PAGINATION_DATA_MAX_LIMIT: 'pagination.data_max_limit',
  RETENTION_DAYS: 'retention.days',
  IDEMPOTENCY_TTL_HOURS: 'idempotency.ttl_hours',
} as const;
export type SystemConfigKey = (typeof SystemConfigKey)[keyof typeof SystemConfigKey];

export interface DefaultSystemConfigDefinition {
  configKey: SystemConfigKey;
  configValue: number;
  maxCeilingValue: number | null;
  isOverridableByProject: boolean;
  description: string;
}

export const DEFAULT_SYSTEM_CONFIGS: readonly DefaultSystemConfigDefinition[] = [
  {
    configKey: SystemConfigKey.UPLOAD_MAX_XLSX_SIZE_MB,
    configValue: 50,
    maxCeilingValue: 50,
    isOverridableByProject: true,
    description: 'Maximum XLSX upload file size in MB',
  },
  {
    configKey: SystemConfigKey.UPLOAD_MAX_CSV_SIZE_MB,
    configValue: 100,
    maxCeilingValue: 100,
    isOverridableByProject: true,
    description: 'Maximum CSV upload file size in MB',
  },
  {
    configKey: SystemConfigKey.DATASET_MAX_RECORDS,
    configValue: 500000,
    maxCeilingValue: null,
    isOverridableByProject: false,
    description: 'Target maximum record scale per Dataset',
  },
  {
    configKey: SystemConfigKey.SANDBOX_MAX_VCPU,
    configValue: 2,
    maxCeilingValue: 2,
    isOverridableByProject: true,
    description: 'Maximum vCPU allocated per Python Sandbox execution',
  },
  {
    configKey: SystemConfigKey.SANDBOX_MAX_MEMORY_GB,
    configValue: 4,
    maxCeilingValue: 4,
    isOverridableByProject: true,
    description: 'Maximum RAM (GB) allocated per Python Sandbox execution',
  },
  {
    configKey: SystemConfigKey.TRANSFORM_EXEC_TEST_TIMEOUT_SEC,
    configValue: 60,
    maxCeilingValue: 60,
    isOverridableByProject: true,
    description: 'Timeout in seconds for EXEC_TEST transformation runs',
  },
  {
    configKey: SystemConfigKey.TRANSFORM_EXECUTE_TIMEOUT_SEC,
    configValue: 600,
    maxCeilingValue: 600,
    isOverridableByProject: true,
    description: 'Timeout in seconds for EXECUTE transformation runs (10 minutes)',
  },
  {
    configKey: SystemConfigKey.PIPELINE_MAX_DAG_NODES,
    configValue: 100,
    maxCeilingValue: 100,
    isOverridableByProject: true,
    description: 'Maximum number of nodes allowed per Pipeline DAG',
  },
  {
    configKey: SystemConfigKey.LINEAGE_MAX_EXPAND_NODES,
    configValue: 50,
    maxCeilingValue: null,
    isOverridableByProject: false,
    description: 'Maximum nodes returned per 1-hop Data Lineage expansion',
  },
  {
    configKey: SystemConfigKey.LINEAGE_MAX_DEPTH,
    configValue: 50,
    maxCeilingValue: null,
    isOverridableByProject: false,
    description: 'Maximum upstream traversal depth in Data Lineage Viewer',
  },
  {
    configKey: SystemConfigKey.PAGINATION_DEFAULT_LIMIT,
    configValue: 20,
    maxCeilingValue: null,
    isOverridableByProject: false,
    description: 'Default page size for admin/governance lists',
  },
  {
    configKey: SystemConfigKey.PAGINATION_MAX_LIMIT,
    configValue: 100,
    maxCeilingValue: null,
    isOverridableByProject: false,
    description: 'Maximum page size for admin/governance lists',
  },
  {
    configKey: SystemConfigKey.PAGINATION_DATA_DEFAULT_LIMIT,
    configValue: 50,
    maxCeilingValue: null,
    isOverridableByProject: false,
    description: 'Default page size for Parquet data and Diff viewers',
  },
  {
    configKey: SystemConfigKey.PAGINATION_DATA_MAX_LIMIT,
    configValue: 200,
    maxCeilingValue: null,
    isOverridableByProject: false,
    description: 'Maximum page size for Parquet data and Diff viewers',
  },
  {
    configKey: SystemConfigKey.RETENTION_DAYS,
    configValue: 90,
    maxCeilingValue: 90,
    isOverridableByProject: true,
    description: 'Retention period in days for technical logs and batch error reports',
  },
  {
    configKey: SystemConfigKey.IDEMPOTENCY_TTL_HOURS,
    configValue: 24,
    maxCeilingValue: null,
    isOverridableByProject: false,
    description: 'TTL in hours for idempotency_keys records',
  },
] as const;
