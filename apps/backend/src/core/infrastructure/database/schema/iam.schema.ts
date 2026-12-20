/**
 * Module ownership: iam (6 tables)
 * Tables: users, refresh_tokens, roles, permissions, role_permissions, user_system_roles
 * PROTECTED CORE FILE — Do not modify without Orchestrator/Human approval.
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { bigintId, bigintIdentityPk } from './column-types';

export const users = pgTable(
  'users',
  {
    id: bigintIdentityPk('id').primaryKey(),
    email: varchar('email', { length: 255 }).notNull(),
    passwordHash: varchar('password_hash', { length: 255 }).notNull(),
    fullName: varchar('full_name', { length: 255 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_users_email_lower').on(sql`LOWER(${table.email})`),
    check('chk_users_status', sql`${table.status} IN ('ACTIVE', 'SUSPENDED', 'INACTIVE')`),
  ],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: bigintIdentityPk('id').primaryKey(),
    userId: bigintId('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
    tokenFamilyId: uuid('token_family_id').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    replacedByTokenId: bigintId('replaced_by_token_id').references(
      (): AnyPgColumn => refreshTokens.id,
    ),
    userAgent: text('user_agent'),
    ipAddress: varchar('ip_address', { length: 45 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_refresh_tokens_user_revoked').on(table.userId, table.revokedAt),
    index('idx_refresh_tokens_family').on(table.tokenFamilyId),
    index('idx_refresh_tokens_expires_at').on(table.expiresAt),
  ],
);

export const roles = pgTable(
  'roles',
  {
    id: bigintIdentityPk('id').primaryKey(),
    code: varchar('code', { length: 64 }).notNull().unique(),
    name: varchar('name', { length: 128 }).notNull(),
    scope: varchar('scope', { length: 20 }).notNull(),
    isSystemDefined: boolean('is_system_defined').notNull().default(true),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('chk_roles_scope', sql`${table.scope} IN ('SYSTEM', 'ORGANIZATION', 'PROJECT')`),
  ],
);

export const permissions = pgTable(
  'permissions',
  {
    id: bigintIdentityPk('id').primaryKey(),
    code: varchar('code', { length: 100 }).notNull().unique(),
    scope: varchar('scope', { length: 20 }).notNull(),
    resource: varchar('resource', { length: 50 }).notNull(),
    action: varchar('action', { length: 50 }).notNull(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('chk_permissions_scope', sql`${table.scope} IN ('SYSTEM', 'ORGANIZATION', 'PROJECT')`),
  ],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: bigintId('role_id')
      .notNull()
      .references(() => roles.id),
    permissionId: bigintId('permission_id')
      .notNull()
      .references(() => permissions.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.roleId, table.permissionId] })],
);

export const userSystemRoles = pgTable(
  'user_system_roles',
  {
    userId: bigintId('user_id')
      .notNull()
      .references(() => users.id),
    roleId: bigintId('role_id')
      .notNull()
      .references(() => roles.id),
    assignedBy: bigintId('assigned_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.roleId] })],
);
