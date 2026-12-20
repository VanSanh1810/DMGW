/**
 * Module ownership: reconciliation (2 tables)
 * Tables: reconciliations, reconciliation_conflicts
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
  text,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/pg-core';
import { bigintId, bigintIdentityPk } from './column-types';
import { datasets, datasetSchemaVersions } from './dataset.schema';
import { users } from './iam.schema';
import { dataBatches } from './intake.schema';
import { datasetVersions } from './versioning.schema';

export const reconciliations = pgTable(
  'reconciliations',
  {
    id: bigintIdentityPk('id').primaryKey(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    dataBatchId: bigintId('data_batch_id')
      .notNull()
      .references(() => dataBatches.id),
    baseDatasetVersionId: bigintId('base_dataset_version_id').references(
      () => datasetVersions.id,
    ),
    schemaVersionId: bigintId('schema_version_id')
      .notNull()
      .references(() => datasetSchemaVersions.id),
    status: varchar('status', { length: 20 }).notNull().default('QUEUED'),
    diffParquetS3Key: varchar('diff_parquet_s3_key', { length: 1024 }),
    insertCount: integer('insert_count').notNull().default(0),
    updateCount: integer('update_count').notNull().default(0),
    unchangedCount: integer('unchanged_count').notNull().default(0),
    deleteCandidateCount: integer('delete_candidate_count').notNull().default(0),
    conflictCount: integer('conflict_count').notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_reconciliations_batch').on(table.dataBatchId),
    index('idx_reconciliations_dataset_base').on(table.datasetId, table.baseDatasetVersionId),
    check(
      'chk_reconciliations_status',
      sql`${table.status} IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'SYSTEM_ERROR')`,
    ),
  ],
);

export const reconciliationConflicts = pgTable(
  'reconciliation_conflicts',
  {
    id: bigintIdentityPk('id').primaryKey(),
    reconciliationId: bigintId('reconciliation_id')
      .notNull()
      .references(() => reconciliations.id),
    businessKeyHash: char('business_key_hash', { length: 64 }).notNull(),
    businessKeyValues: jsonb('business_key_values').notNull(),
    fieldName: varchar('field_name', { length: 128 }).notNull(),
    currentValue: jsonb('current_value'),
    incomingValue: jsonb('incoming_value'),
    existingProposedValue: jsonb('existing_proposed_value'),
    status: varchar('status', { length: 20 }).notNull().default('OPEN'),
    resolutionValue: jsonb('resolution_value'),
    resolutionReason: text('resolution_reason'),
    previousState: jsonb('previous_state'),
    resolvedBy: bigintId('resolved_by').references(() => users.id),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_reconciliation_conflicts_bk_field').on(
      table.reconciliationId,
      table.businessKeyHash,
      table.fieldName,
    ),
    index('idx_reconciliation_conflicts_open')
      .on(table.reconciliationId)
      .where(sql`${table.status} = 'OPEN'`),
    check('chk_reconciliation_conflicts_status', sql`${table.status} IN ('OPEN', 'RESOLVED')`),
    check(
      'chk_reconciliation_conflicts_resolved',
      sql`${table.status} = 'OPEN' OR (${table.resolutionReason} IS NOT NULL AND ${table.resolvedBy} IS NOT NULL AND ${table.resolvedAt} IS NOT NULL)`,
    ),
  ],
);
