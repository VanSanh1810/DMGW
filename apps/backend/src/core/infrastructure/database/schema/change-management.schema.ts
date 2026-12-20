/**
 * Module ownership: change-management (6 tables)
 * Tables: change_requests, change_request_items, cr_delete_decisions,
 *         change_sets, change_set_members, approvals
 * PROTECTED CORE FILE — Do not modify without Orchestrator/Human approval.
 */
import { sql } from 'drizzle-orm';
import {
  char,
  check,
  index,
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
import { dataBatches, validationRuns } from './intake.schema';
import { reconciliations } from './reconciliation.schema';
import { datasetVersions } from './versioning.schema';

export const changeRequests = pgTable(
  'change_requests',
  {
    id: bigintIdentityPk('id').primaryKey(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    baseDatasetVersionId: bigintId('base_dataset_version_id').references(
      () => datasetVersions.id,
    ),
    schemaVersionId: bigintId('schema_version_id')
      .notNull()
      .references(() => datasetSchemaVersions.id),
    sourceType: varchar('source_type', { length: 20 }).notNull(),
    sourceBatchId: bigintId('source_batch_id').references(() => dataBatches.id),
    reconciliationId: bigintId('reconciliation_id').references(
      () => reconciliations.id,
    ),
    requesterId: bigintId('requester_id')
      .notNull()
      .references(() => users.id),
    requestReason: text('request_reason').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
    bulkDeleteCandidateAction: varchar('bulk_delete_candidate_action', { length: 20 }),
    appliedDatasetVersionId: bigintId('applied_dataset_version_id').references(
      () => datasetVersions.id,
    ),
    unavailableReason: varchar('unavailable_reason', { length: 50 }),
    unavailableAt: timestamp('unavailable_at', { withTimezone: true }),
    unavailableByVersionId: bigintId('unavailable_by_version_id').references(
      () => datasetVersions.id,
    ),
    unavailableBySchemaVersionId: bigintId('unavailable_by_schema_version_id').references(() => datasetSchemaVersions.id),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_change_requests_reconciliation')
      .on(table.reconciliationId)
      .where(sql`${table.reconciliationId} IS NOT NULL`),
    index('idx_cr_completeness').on(table.datasetId, table.baseDatasetVersionId, table.status),
    index('idx_cr_open_for_unavailable')
      .on(table.datasetId)
      .where(sql`${table.status} IN ('DRAFT', 'SUBMITTED', 'IN_CHANGE_SET')`),
    check('chk_cr_source_type', sql`${table.sourceType} IN ('IMPORT', 'MANUAL')`),
    check(
      'chk_cr_status',
      sql`${table.status} IN ('DRAFT', 'SUBMITTED', 'IN_CHANGE_SET', 'APPLYING', 'APPLIED', 'REJECTED', 'UNAVAILABLE', 'CANCELLED')`,
    ),
    check(
      'chk_cr_bulk_delete_action',
      sql`${table.bulkDeleteCandidateAction} IS NULL OR ${table.bulkDeleteCandidateAction} IN ('CONFIRM_DELETE', 'KEEP')`,
    ),
    check(
      'chk_cr_source_links',
      sql`(${table.sourceType} = 'IMPORT' AND ${table.sourceBatchId} IS NOT NULL AND ${table.reconciliationId} IS NOT NULL) OR (${table.sourceType} = 'MANUAL' AND ${table.sourceBatchId} IS NULL AND ${table.reconciliationId} IS NULL)`,
    ),
  ],
);

export const changeRequestItems = pgTable(
  'change_request_items',
  {
    id: bigintIdentityPk('id').primaryKey(),
    changeRequestId: bigintId('change_request_id')
      .notNull()
      .references(() => changeRequests.id),
    businessKeyHash: char('business_key_hash', { length: 64 }).notNull(),
    businessKeyValues: jsonb('business_key_values').notNull(),
    changeType: varchar('change_type', { length: 20 }).notNull(),
    fieldName: varchar('field_name', { length: 128 }),
    oldValue: jsonb('old_value'),
    proposedValue: jsonb('proposed_value'),
    source: varchar('source', { length: 50 }).notNull(),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_cr_items_bk_field').on(
      table.changeRequestId,
      table.businessKeyHash,
      sql`COALESCE(${table.fieldName}, '')`,
    ),
    check('chk_cr_items_change_type', sql`${table.changeType} IN ('INSERT', 'UPDATE', 'DELETE')`),
    check(
      'chk_cr_items_field_granularity',
      sql`(${table.changeType} = 'UPDATE' AND ${table.fieldName} IS NOT NULL) OR (${table.changeType} IN ('INSERT', 'DELETE') AND ${table.fieldName} IS NULL)`,
    ),
  ],
);

export const crDeleteDecisions = pgTable(
  'cr_delete_decisions',
  {
    id: bigintIdentityPk('id').primaryKey(),
    changeRequestId: bigintId('change_request_id')
      .notNull()
      .references(() => changeRequests.id),
    businessKeyHash: char('business_key_hash', { length: 64 }).notNull(),
    businessKeyValues: jsonb('business_key_values').notNull(),
    decision: varchar('decision', { length: 20 }).notNull(),
    reason: text('reason'),
    decidedBy: bigintId('decided_by')
      .notNull()
      .references(() => users.id),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_cr_delete_decisions_cr_bk').on(table.changeRequestId, table.businessKeyHash),
    check('chk_cr_delete_decisions_decision', sql`${table.decision} IN ('CONFIRM_DELETE', 'KEEP')`),
  ],
);

export const changeSets = pgTable(
  'change_sets',
  {
    id: bigintIdentityPk('id').primaryKey(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    baseDatasetVersionId: bigintId('base_dataset_version_id').references(
      () => datasetVersions.id,
    ),
    schemaVersionId: bigintId('schema_version_id')
      .notNull()
      .references(() => datasetSchemaVersions.id),
    status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
    latestValidationRunId: bigintId('latest_validation_run_id').references(
      () => validationRuns.id,
    ),
    appliedDatasetVersionId: bigintId('applied_dataset_version_id').references(
      () => datasetVersions.id,
    ),
    unavailableReason: varchar('unavailable_reason', { length: 50 }),
    unavailableAt: timestamp('unavailable_at', { withTimezone: true }),
    unavailableByVersionId: bigintId('unavailable_by_version_id').references(
      () => datasetVersions.id,
    ),
    unavailableBySchemaVersionId: bigintId('unavailable_by_schema_version_id').references(() => datasetSchemaVersions.id),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_cs_dataset_base_status').on(table.datasetId, table.baseDatasetVersionId, table.status),
    index('idx_cs_open_for_unavailable')
      .on(table.datasetId)
      .where(sql`${table.status} IN ('DRAFT', 'PENDING', 'VALIDATING', 'READY_FOR_APPROVAL')`),
    check(
      'chk_cs_status',
      sql`${table.status} IN ('DRAFT', 'PENDING', 'VALIDATING', 'READY_FOR_APPROVAL', 'APPLYING', 'APPLIED', 'REJECTED', 'UNAVAILABLE')`,
    ),
  ],
);

export const changeSetMembers = pgTable(
  'change_set_members',
  {
    id: bigintIdentityPk('id').primaryKey(),
    changeSetId: bigintId('change_set_id')
      .notNull()
      .references(() => changeSets.id),
    changeRequestId: bigintId('change_request_id')
      .notNull()
      .references(() => changeRequests.id),
    membershipStatus: varchar('membership_status', { length: 20 }).notNull().default('ACTIVE'),
    addedBy: bigintId('added_by')
      .notNull()
      .references(() => users.id),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
    removedBy: bigintId('removed_by').references(() => users.id),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    rejectedBy: bigintId('rejected_by').references(() => users.id),
    rejectedAt: timestamp('rejected_at', { withTimezone: true }),
    rejectionReason: text('rejection_reason'),
  },
  (table) => [
    uniqueIndex('uq_change_set_members_active_cr')
      .on(table.changeRequestId)
      .where(sql`${table.membershipStatus} = 'ACTIVE'`),
    index('idx_change_set_members_cs_status').on(table.changeSetId, table.membershipStatus),
    check(
      'chk_cs_members_status',
      sql`${table.membershipStatus} IN ('ACTIVE', 'REMOVED', 'REJECTED')`,
    ),
    check(
      'chk_cs_members_rejected_fields',
      sql`${table.membershipStatus} != 'REJECTED' OR (${table.rejectionReason} IS NOT NULL AND ${table.rejectedBy} IS NOT NULL AND ${table.rejectedAt} IS NOT NULL)`,
    ),
  ],
);

export const approvals = pgTable(
  'approvals',
  {
    id: bigintIdentityPk('id').primaryKey(),
    targetType: varchar('target_type', { length: 30 }).notNull(),
    changeRequestId: bigintId('change_request_id').references(
      () => changeRequests.id,
    ),
    changeSetId: bigintId('change_set_id').references(() => changeSets.id),
    decision: varchar('decision', { length: 20 }).notNull(),
    actorId: bigintId('actor_id')
      .notNull()
      .references(() => users.id),
    reason: text('reason'),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_approvals_cr')
      .on(table.changeRequestId)
      .where(sql`${table.changeRequestId} IS NOT NULL`),
    index('idx_approvals_cs')
      .on(table.changeSetId)
      .where(sql`${table.changeSetId} IS NOT NULL`),
    check(
      'chk_approvals_target_type',
      sql`${table.targetType} IN ('CHANGE_REQUEST', 'CHANGE_SET', 'CHANGE_SET_MEMBER')`,
    ),
    check('chk_approvals_decision', sql`${table.decision} IN ('APPROVED', 'REJECTED')`),
    check(
      'chk_approvals_reject_reason',
      sql`${table.decision} = 'APPROVED' OR ${table.reason} IS NOT NULL`,
    ),
    check(
      'chk_approvals_target_fk',
      sql`(${table.targetType} = 'CHANGE_REQUEST' AND ${table.changeRequestId} IS NOT NULL AND ${table.changeSetId} IS NULL) OR (${table.targetType} = 'CHANGE_SET' AND ${table.changeSetId} IS NOT NULL AND ${table.changeRequestId} IS NULL) OR (${table.targetType} = 'CHANGE_SET_MEMBER' AND ${table.changeSetId} IS NOT NULL AND ${table.changeRequestId} IS NOT NULL)`,
    ),
  ],
);
