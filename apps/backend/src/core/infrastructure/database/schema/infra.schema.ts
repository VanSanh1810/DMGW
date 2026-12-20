/**
 * Module ownership: core/infrastructure (2 tables)
 * Tables: idempotency_keys, pending_artifact_cleanups
 * PROTECTED CORE FILE — Do not modify without Orchestrator/Human approval.
 */
import { sql } from 'drizzle-orm';
import {
  char,
  check,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/pg-core';
import { bigintId, bigintIdentityPk } from './column-types';
import { users } from './iam.schema';

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: bigintIdentityPk('id').primaryKey(),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    actorId: bigintId('actor_id')
      .notNull()
      .references(() => users.id),
    method: varchar('method', { length: 10 }).notNull(),
    endpoint: varchar('endpoint', { length: 255 }).notNull(),
    requestHash: char('request_hash', { length: 64 }).notNull(),
    status: varchar('status', { length: 20 }).notNull(),
    responseStatus: smallint('response_status'),
    responseBody: jsonb('response_body'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_idempotency_key_scope').on(
      table.idempotencyKey,
      table.actorId,
      table.method,
      table.endpoint,
    ),
    index('idx_idempotency_keys_expires_at').on(table.expiresAt),
    check('chk_idempotency_keys_status', sql`${table.status} IN ('IN_PROGRESS', 'COMPLETED')`),
  ],
);

export const pendingArtifactCleanups = pgTable(
  'pending_artifact_cleanups',
  {
    id: bigintIdentityPk('id').primaryKey(),
    bucket: varchar('bucket', { length: 128 }).notNull(),
    s3Key: varchar('s3_key', { length: 1024 }).notNull(),
    reasonType: varchar('reason_type', { length: 50 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('PENDING'),
    retryCount: smallint('retry_count').notNull().default(0),
    maxRetries: smallint('max_retries').notNull().default(5),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }).notNull().defaultNow(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    cleanedAt: timestamp('cleaned_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_pending_cleanups_due')
      .on(table.nextRetryAt)
      .where(sql`${table.status} = 'PENDING'`),
    check(
      'chk_pending_cleanups_reason',
      sql`${table.reasonType} IN ('DRAFT_REPLACED', 'DRAFT_REJECTED', 'APPLY_FAILED', 'RETENTION_EXPIRED', 'EXEC_TEST_TEMP')`,
    ),
    check(
      'chk_pending_cleanups_status',
      sql`${table.status} IN ('PENDING', 'CLEANED', 'DEAD_LETTER')`,
    ),
  ],
);
