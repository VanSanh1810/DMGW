/**
 * Module ownership: dataset (6 tables)
 * Tables: datasets, data_sources, dataset_schema_versions, validation_rules,
 *         validation_rule_versions, schema_version_validation_rules
 * PROTECTED CORE FILE — Do not modify without Orchestrator/Human approval.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { bigintId, bigintIdentityPk } from './column-types';
import { users } from './iam.schema';
import { projects } from './workspace.schema';

export const datasets = pgTable(
  'datasets',
  {
    id: bigintIdentityPk('id').primaryKey(),
    projectId: bigintId('project_id')
      .notNull()
      .references(() => projects.id),
    code: varchar('code', { length: 64 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    domainType: varchar('domain_type', { length: 64 }).notNull(),
    description: text('description'),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    currentVersionId: bigintId('current_version_id'), // Deferred FK -> dataset_versions(id)
    activeSchemaVersionId: bigintId('active_schema_version_id'), // Deferred FK -> dataset_schema_versions(id)
    isBusinessKeyLocked: boolean('is_business_key_locked').notNull().default(false),
    pendingCommitId: uuid('pending_commit_id'),
    lockExpiresAt: timestamp('lock_expires_at', { withTimezone: true }),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_datasets_project_code_active')
      .on(table.projectId, table.code)
      .where(sql`${table.status} != 'ARCHIVED'`),
    index('idx_datasets_pending_lock')
      .on(table.lockExpiresAt)
      .where(sql`${table.pendingCommitId} IS NOT NULL`),
    check('chk_datasets_status', sql`${table.status} IN ('ACTIVE', 'ARCHIVED')`),
  ],
);

export const dataSources = pgTable(
  'data_sources',
  {
    id: bigintIdentityPk('id').primaryKey(),
    projectId: bigintId('project_id')
      .notNull()
      .references(() => projects.id),
    code: varchar('code', { length: 64 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    sourceType: varchar('source_type', { length: 50 }).notNull(),
    description: text('description'),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_data_sources_project_code_active')
      .on(table.projectId, table.code)
      .where(sql`${table.status} != 'ARCHIVED'`),
    check('chk_data_sources_status', sql`${table.status} IN ('ACTIVE', 'ARCHIVED')`),
  ],
);

export const datasetSchemaVersions = pgTable(
  'dataset_schema_versions',
  {
    id: bigintIdentityPk('id').primaryKey(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    versionNumber: integer('version_number').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
    fieldsDefinition: jsonb('fields_definition').notNull(),
    businessKeyColumns: jsonb('business_key_columns').$type<string[]>().notNull(),
    changeNote: text('change_note'),
    activatedBy: bigintId('activated_by').references(() => users.id),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_dataset_schema_versions_dataset_ver').on(table.datasetId, table.versionNumber),
    uniqueIndex('uq_dataset_schema_versions_active')
      .on(table.datasetId)
      .where(sql`${table.status} = 'ACTIVE'`),
    check(
      'chk_dataset_schema_versions_status',
      sql`${table.status} IN ('DRAFT', 'ACTIVE', 'ARCHIVED')`,
    ),
  ],
);

export const validationRules = pgTable(
  'validation_rules',
  {
    id: bigintIdentityPk('id').primaryKey(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    code: varchar('code', { length: 64 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    fieldName: varchar('field_name', { length: 128 }),
    ruleType: varchar('rule_type', { length: 32 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_validation_rules_dataset_code').on(table.datasetId, table.code),
    check(
      'chk_validation_rules_type',
      sql`${table.ruleType} IN ('REQUIRED', 'DATA_TYPE', 'UNIQUE', 'ENUM', 'REFERENCE', 'DATE_FORMAT', 'NUMERIC_RANGE', 'STRING_LENGTH', 'BUSINESS_KEY')`,
    ),
    check('chk_validation_rules_status', sql`${table.status} IN ('ACTIVE', 'ARCHIVED')`),
  ],
);

export const validationRuleVersions = pgTable(
  'validation_rule_versions',
  {
    id: bigintIdentityPk('id').primaryKey(),
    validationRuleId: bigintId('validation_rule_id')
      .notNull()
      .references(() => validationRules.id),
    versionNumber: integer('version_number').notNull(),
    severity: varchar('severity', { length: 20 }).notNull().default('ERROR'),
    ruleConfig: jsonb('rule_config').notNull(),
    errorMessageTemplate: text('error_message_template'),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_validation_rule_versions_rule_ver').on(table.validationRuleId, table.versionNumber),
    check('chk_validation_rule_versions_severity', sql`${table.severity} IN ('ERROR', 'WARNING')`),
  ],
);

export const schemaVersionValidationRules = pgTable(
  'schema_version_validation_rules',
  {
    schemaVersionId: bigintId('schema_version_id')
      .notNull()
      .references(() => datasetSchemaVersions.id),
    validationRuleVersionId: bigintId('validation_rule_version_id')
      .notNull()
      .references(() => validationRuleVersions.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.schemaVersionId, table.validationRuleVersionId] })],
);
