/**
 * Module ownership: audit (1 table + append-only PostgreSQL trigger)
 * Tables: audit_events
 * PROTECTED CORE FILE — Do not modify without Orchestrator/Human approval.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { bigintId, bigintIdentityPk } from './column-types';
import { users } from './iam.schema';
import { organizations, projects } from './workspace.schema';

export const auditEvents = pgTable(
  'audit_events',
  {
    id: bigintIdentityPk('id').primaryKey(),
    organizationId: bigintId('organization_id').references(
      () => organizations.id,
    ),
    projectId: bigintId('project_id').references(() => projects.id),
    actorType: varchar('actor_type', { length: 20 }).notNull(),
    actorId: bigintId('actor_id').references(() => users.id),
    systemActorName: varchar('system_actor_name', { length: 64 }),
    action: varchar('action', { length: 100 }).notNull(),
    resourceType: varchar('resource_type', { length: 64 }).notNull(),
    resourceId: bigintId('resource_id'),
    beforeValue: jsonb('before_value').$type<Record<string, unknown> | null>(),
    afterValue: jsonb('after_value').$type<Record<string, unknown> | null>(),
    reason: text('reason'),
    correlationId: uuid('correlation_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_audit_events_project')
      .on(table.projectId, table.createdAt)
      .where(sql`${table.projectId} IS NOT NULL`),
    index('idx_audit_events_org')
      .on(table.organizationId, table.createdAt)
      .where(sql`${table.organizationId} IS NOT NULL`),
    index('idx_audit_events_resource').on(table.resourceType, table.resourceId, table.createdAt),
    index('idx_audit_events_correlation')
      .on(table.correlationId)
      .where(sql`${table.correlationId} IS NOT NULL`),
    check('chk_audit_events_actor_type', sql`${table.actorType} IN ('USER', 'SYSTEM')`),
    check(
      'chk_audit_events_actor_consistency',
      sql`(${table.actorType} = 'USER' AND ${table.actorId} IS NOT NULL AND ${table.systemActorName} IS NULL) OR (${table.actorType} = 'SYSTEM' AND ${table.actorId} IS NULL AND ${table.systemActorName} IS NOT NULL)`,
    ),
  ],
);
