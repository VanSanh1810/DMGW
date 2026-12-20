/**
 * Module ownership: workspace (6 tables)
 * Tables: organizations, organization_members, organization_member_roles,
 *         projects, project_members, project_member_roles
 * PROTECTED CORE FILE — Do not modify without Orchestrator/Human approval.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { bigintId, bigintIdentityPk } from './column-types';
import { roles, users } from './iam.schema';

export const organizations = pgTable(
  'organizations',
  {
    id: bigintIdentityPk('id').primaryKey(),
    code: varchar('code', { length: 64 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_organizations_code_active')
      .on(table.code)
      .where(sql`${table.status} != 'ARCHIVED'`),
    check('chk_organizations_status', sql`${table.status} IN ('ACTIVE', 'ARCHIVED')`),
  ],
);

export const organizationMembers = pgTable(
  'organization_members',
  {
    id: bigintIdentityPk('id').primaryKey(),
    organizationId: bigintId('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: bigintId('user_id')
      .notNull()
      .references(() => users.id),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_organization_members_org_user').on(table.organizationId, table.userId),
    index('idx_org_members_user_status').on(table.userId, table.status),
    check('chk_org_members_status', sql`${table.status} IN ('ACTIVE', 'INACTIVE')`),
  ],
);

export const organizationMemberRoles = pgTable(
  'organization_member_roles',
  {
    organizationMemberId: bigintId('organization_member_id')
      .notNull()
      .references(() => organizationMembers.id),
    roleId: bigintId('role_id')
      .notNull()
      .references(() => roles.id),
    assignedBy: bigintId('assigned_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.organizationMemberId, table.roleId] })],
);

export const projects = pgTable(
  'projects',
  {
    id: bigintIdentityPk('id').primaryKey(),
    organizationId: bigintId('organization_id')
      .notNull()
      .references(() => organizations.id),
    code: varchar('code', { length: 64 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_projects_org_code_active')
      .on(table.organizationId, table.code)
      .where(sql`${table.status} != 'ARCHIVED'`),
    check('chk_projects_status', sql`${table.status} IN ('ACTIVE', 'ARCHIVED')`),
  ],
);

export const projectMembers = pgTable(
  'project_members',
  {
    id: bigintIdentityPk('id').primaryKey(),
    projectId: bigintId('project_id')
      .notNull()
      .references(() => projects.id),
    userId: bigintId('user_id')
      .notNull()
      .references(() => users.id),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_project_members_project_user').on(table.projectId, table.userId),
    index('idx_project_members_active_lookup')
      .on(table.userId, table.projectId)
      .where(sql`${table.status} = 'ACTIVE'`),
    check('chk_project_members_status', sql`${table.status} IN ('ACTIVE', 'INACTIVE')`),
  ],
);

export const projectMemberRoles = pgTable(
  'project_member_roles',
  {
    projectMemberId: bigintId('project_member_id')
      .notNull()
      .references(() => projectMembers.id),
    roleId: bigintId('role_id')
      .notNull()
      .references(() => roles.id),
    assignedBy: bigintId('assigned_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.projectMemberId, table.roleId] })],
);
