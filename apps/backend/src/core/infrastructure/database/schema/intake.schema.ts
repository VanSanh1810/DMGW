/**
 * Module ownership: intake (3 tables)
 * Tables: data_batches, data_batch_profiles, validation_runs
 * PROTECTED CORE FILE — Do not modify without Orchestrator/Human approval.
 */
import { sql } from 'drizzle-orm';
import {
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';
import { bigintId, bigintIdentityPk } from './column-types';
import { dataSources, datasets, datasetSchemaVersions } from './dataset.schema';
import { users } from './iam.schema';

export const dataBatches = pgTable(
  'data_batches',
  {
    id: bigintIdentityPk('id').primaryKey(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    dataSourceId: bigintId('data_source_id')
      .notNull()
      .references(() => dataSources.id),
    schemaVersionId: bigintId('schema_version_id')
      .notNull()
      .references(() => datasetSchemaVersions.id),
    importMode: varchar('import_mode', { length: 20 }).notNull(),
    originalFileName: varchar('original_file_name', { length: 512 }).notNull(),
    fileFormat: varchar('file_format', { length: 10 }).notNull(),
    fileSizeBytes: bigintId('file_size_bytes').notNull(),
    fileChecksum: char('file_checksum', { length: 64 }).notNull(),
    rawFileS3Key: varchar('raw_file_s3_key', { length: 1024 }).notNull(),
    sourceScope: jsonb('source_scope'),
    recordCount: integer('record_count'),
    status: varchar('status', { length: 20 }).notNull().default('UPLOADED'),
    uploadedBy: bigintId('uploaded_by')
      .notNull()
      .references(() => users.id),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_data_batches_dataset_uploaded').on(table.datasetId, table.uploadedAt),
    check('chk_data_batches_import_mode', sql`${table.importMode} IN ('FULL_IMPORT', 'DELTA_IMPORT')`),
    check('chk_data_batches_file_format', sql`${table.fileFormat} IN ('XLSX', 'CSV')`),
    check('chk_data_batches_file_size', sql`${table.fileSizeBytes} >= 0`),
    check(
      'chk_data_batches_record_count',
      sql`${table.recordCount} IS NULL OR ${table.recordCount} >= 0`,
    ),
    check(
      'chk_data_batches_status',
      sql`${table.status} IN ('UPLOADED', 'PROFILING', 'VALIDATING', 'VALID', 'INVALID', 'FAILED')`,
    ),
  ],
);

export const dataBatchProfiles = pgTable(
  'data_batch_profiles',
  {
    id: bigintIdentityPk('id').primaryKey(),
    dataBatchId: bigintId('data_batch_id')
      .notNull()
      .unique()
      .references(() => dataBatches.id),
    totalRecords: integer('total_records').notNull(),
    duplicateBkCount: integer('duplicate_bk_count').notNull().default(0),
    columnStats: jsonb('column_stats').notNull(),
    profiledAt: timestamp('profiled_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('chk_data_batch_profiles_total', sql`${table.totalRecords} >= 0`),
    check('chk_data_batch_profiles_dup', sql`${table.duplicateBkCount} >= 0`),
  ],
);

export const validationRuns = pgTable(
  'validation_runs',
  {
    id: bigintIdentityPk('id').primaryKey(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    schemaVersionId: bigintId('schema_version_id')
      .notNull()
      .references(() => datasetSchemaVersions.id),
    targetType: varchar('target_type', { length: 20 }).notNull(),
    dataBatchId: bigintId('data_batch_id').references(() => dataBatches.id),
    changeSetId: bigintId('change_set_id'), // Deferred FK -> change_sets(id)
    status: varchar('status', { length: 20 }).notNull().default('QUEUED'),
    errorCount: integer('error_count').notNull().default(0),
    errorSummary: jsonb('error_summary'),
    errorReportS3Key: varchar('error_report_s3_key', { length: 1024 }),
    executedAt: timestamp('executed_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_validation_runs_batch')
      .on(table.dataBatchId)
      .where(sql`${table.dataBatchId} IS NOT NULL`),
    index('idx_validation_runs_change_set')
      .on(table.changeSetId)
      .where(sql`${table.changeSetId} IS NOT NULL`),
    check('chk_validation_runs_target_type', sql`${table.targetType} IN ('DATA_BATCH', 'CHANGE_SET')`),
    check(
      'chk_validation_runs_status',
      sql`${table.status} IN ('QUEUED', 'RUNNING', 'PASSED', 'FAILED', 'SYSTEM_ERROR')`,
    ),
    check('chk_validation_runs_error_count', sql`${table.errorCount} >= 0`),
    check(
      'chk_validation_runs_target_fk',
      sql`(${table.targetType} = 'DATA_BATCH' AND ${table.dataBatchId} IS NOT NULL AND ${table.changeSetId} IS NULL) OR (${table.targetType} = 'CHANGE_SET' AND ${table.changeSetId} IS NOT NULL AND ${table.dataBatchId} IS NULL)`,
    ),
  ],
);
