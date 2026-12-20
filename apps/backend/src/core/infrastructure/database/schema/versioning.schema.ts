/**
 * Module ownership: versioning (3 tables)
 * Tables: dataset_versions, deliveries, delivery_artifacts
 * PROTECTED CORE FILE — Do not modify without Orchestrator/Human approval.
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { bigintId, bigintIdentityPk } from './column-types';
import { datasets, datasetSchemaVersions } from './dataset.schema';
import { users } from './iam.schema';

export const datasetVersions = pgTable(
  'dataset_versions',
  {
    id: bigintIdentityPk('id').primaryKey(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    versionNumber: integer('version_number').notNull(),
    parentVersionId: bigintId('parent_version_id').references(
      (): AnyPgColumn => datasetVersions.id,
    ),
    schemaVersionId: bigintId('schema_version_id')
      .notNull()
      .references(() => datasetSchemaVersions.id),
    operationType: varchar('operation_type', { length: 30 }).notNull(),
    sourceChangeRequestId: bigintId('source_change_request_id'), // Deferred FK -> change_requests(id)
    sourceChangeSetId: bigintId('source_change_set_id'), // Deferred FK -> change_sets(id)
    sourceExecutionId: bigintId('source_execution_id'), // Deferred FK -> executions(id)
    transformationVersionId: bigintId('transformation_version_id'), // Deferred FK -> transformation_versions(id)
    s3Key: varchar('s3_key', { length: 1024 }).notNull(),
    contentHash: char('content_hash', { length: 64 }).notNull(),
    recordCount: integer('record_count').notNull(),
    status: varchar('status', { length: 20 }).notNull(),
    isOutdated: boolean('is_outdated').notNull().default(false),
    outdatedAt: timestamp('outdated_at', { withTimezone: true }),
    changeSummary: jsonb('change_summary'),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_dataset_versions_dataset_ver').on(table.datasetId, table.versionNumber),
    uniqueIndex('uq_dataset_versions_published')
      .on(table.datasetId)
      .where(sql`${table.status} = 'PUBLISHED'`),
    index('idx_dataset_versions_history').on(table.datasetId, table.versionNumber),
    index('idx_dataset_versions_outdated')
      .on(table.datasetId)
      .where(sql`${table.isOutdated} = TRUE`),
    check(
      'chk_dataset_versions_op_type',
      sql`${table.operationType} IN ('CR_APPLY', 'CS_APPLY', 'TRANSFORMATION_PUBLISH')`,
    ),
    check('chk_dataset_versions_record_count', sql`${table.recordCount} >= 0`),
    check(
      'chk_dataset_versions_status',
      sql`${table.status} IN ('DRAFT', 'VALIDATING', 'PUBLISHED', 'SUPERSEDED')`,
    ),
    check(
      'chk_dataset_versions_provenance',
      sql`(${table.operationType} = 'CR_APPLY' AND ${table.sourceChangeRequestId} IS NOT NULL AND ${table.sourceChangeSetId} IS NULL AND ${table.sourceExecutionId} IS NULL) OR (${table.operationType} = 'CS_APPLY' AND ${table.sourceChangeSetId} IS NOT NULL AND ${table.sourceChangeRequestId} IS NULL AND ${table.sourceExecutionId} IS NULL) OR (${table.operationType} = 'TRANSFORMATION_PUBLISH' AND ${table.sourceExecutionId} IS NOT NULL AND ${table.sourceChangeRequestId} IS NULL AND ${table.sourceChangeSetId} IS NULL)`,
    ),
  ],
);

export const deliveries = pgTable(
  'deliveries',
  {
    id: bigintIdentityPk('id').primaryKey(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    datasetVersionId: bigintId('dataset_version_id')
      .notNull()
      .references(() => datasetVersions.id),
    exportFormat: varchar('export_format', { length: 10 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('QUEUED'),
    bullmqJobId: varchar('bullmq_job_id', { length: 128 }),
    errorSummary: text('error_summary'),
    exportedBy: bigintId('exported_by')
      .notNull()
      .references(() => users.id),
    exportedAt: timestamp('exported_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_deliveries_dataset_exported').on(table.datasetId, table.exportedAt),
    index('idx_deliveries_version').on(table.datasetVersionId),
    check('chk_deliveries_export_format', sql`${table.exportFormat} IN ('XLSX', 'CSV')`),
    check(
      'chk_deliveries_status',
      sql`${table.status} IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED')`,
    ),
  ],
);

export const deliveryArtifacts = pgTable(
  'delivery_artifacts',
  {
    id: bigintIdentityPk('id').primaryKey(),
    deliveryId: bigintId('delivery_id')
      .notNull()
      .references(() => deliveries.id),
    fileName: varchar('file_name', { length: 512 }).notNull(),
    s3Key: varchar('s3_key', { length: 1024 }).notNull(),
    fileSizeBytes: bigintId('file_size_bytes').notNull(),
    fileChecksum: char('file_checksum', { length: 64 }).notNull(),
    recordCount: integer('record_count').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_delivery_artifacts_delivery').on(table.deliveryId),
    check('chk_delivery_artifacts_size', sql`${table.fileSizeBytes} >= 0`),
    check('chk_delivery_artifacts_records', sql`${table.recordCount} >= 0`),
  ],
);
