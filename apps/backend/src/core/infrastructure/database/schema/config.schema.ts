/**
 * Module ownership: config (3 tables)
 * Tables: system_configs, project_configs, runtime_images
 * PROTECTED CORE FILE — Do not modify without Orchestrator/Human approval.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { bigintId, bigintIdentityPk } from './column-types';
import { users } from './iam.schema';
import { projects } from './workspace.schema';

export const systemConfigs = pgTable('system_configs', {
  id: bigintIdentityPk('id').primaryKey(),
  configKey: varchar('config_key', { length: 100 }).notNull().unique(),
  configValue: jsonb('config_value').notNull(),
  maxCeilingValue: jsonb('max_ceiling_value'),
  isOverridableByProject: boolean('is_overridable_by_project').notNull().default(false),
  description: text('description'),
  updatedBy: bigintId('updated_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const projectConfigs = pgTable(
  'project_configs',
  {
    id: bigintIdentityPk('id').primaryKey(),
    projectId: bigintId('project_id')
      .notNull()
      .references(() => projects.id),
    configKey: varchar('config_key', { length: 100 })
      .notNull()
      .references(() => systemConfigs.configKey),
    configValue: jsonb('config_value').notNull(),
    updatedBy: bigintId('updated_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('uq_project_configs_project_key').on(table.projectId, table.configKey)],
);

export const runtimeImages = pgTable(
  'runtime_images',
  {
    id: bigintIdentityPk('id').primaryKey(),
    imageTag: varchar('image_tag', { length: 128 }).notNull().unique(),
    pythonVersion: varchar('python_version', { length: 32 }).notNull(),
    allowedPackages: jsonb('allowed_packages').$type<Record<string, string>>().notNull(),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    isDefault: boolean('is_default').notNull().default(false),
    createdBy: bigintId('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_runtime_images_default')
      .on(table.isDefault)
      .where(sql`${table.isDefault} = TRUE`),
    check(
      'chk_runtime_images_status',
      sql`${table.status} IN ('ACTIVE', 'DEPRECATED', 'DISABLED')`,
    ),
  ],
);
