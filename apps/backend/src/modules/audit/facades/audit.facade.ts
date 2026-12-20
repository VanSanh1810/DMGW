/**
 * Module ownership: audit (1 table: audit_events)
 * Append-only audit recording inside caller's TransactionContext + permission-checked query API.
 */
import { type AuditActorType, type AuditEventDto } from '@dmgw/shared';
import { Injectable } from '@nestjs/common';
import { type SQL, and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import { auditEvents } from '../../../core/infrastructure/database/schema/audit.schema';

export interface RecordAuditEventInput {
  organizationId?: string | null;
  projectId?: string | null;
  actorType: AuditActorType;
  actorId?: string | null;
  systemActorName?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  beforeValue?: Record<string, unknown> | null;
  afterValue?: Record<string, unknown> | null;
  reason?: string | null;
  correlationId?: string | null;
}

export interface QueryAuditEventsFilter {
  organizationId?: string;
  projectId?: string;
  resourceType?: string;
  resourceId?: string;
  actorType?: AuditActorType;
  actorId?: string;
  systemActorName?: string;
  action?: string;
  correlationId?: string;
  from?: Date;
  to?: Date;
  page: number;
  limit: number;
}

@Injectable()
export class AuditFacade {
  constructor(private readonly database: DatabaseService) {}

  async recordEvent(
    input: RecordAuditEventInput,
    tx?: TransactionContext,
  ): Promise<AuditEventDto> {
    const db = this.database.executor(tx);
    const inserted = await db
      .insert(auditEvents)
      .values({
        organizationId: input.organizationId ?? null,
        projectId: input.projectId ?? null,
        actorType: input.actorType,
        actorId: input.actorId ?? null,
        systemActorName: input.systemActorName ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        beforeValue: input.beforeValue ?? null,
        afterValue: input.afterValue ?? null,
        reason: input.reason ?? null,
        correlationId: input.correlationId ?? null,
      })
      .returning();

    return this.toDto(inserted[0]!);
  }

  async queryEvents(
    filter: QueryAuditEventsFilter,
    tx?: TransactionContext,
  ): Promise<{ items: AuditEventDto[]; total: number }> {
    const db = this.database.executor(tx);
    const conditions: SQL[] = [];

    if (filter.organizationId) {
      conditions.push(eq(auditEvents.organizationId, filter.organizationId));
    }
    if (filter.projectId) {
      conditions.push(eq(auditEvents.projectId, filter.projectId));
    }
    if (filter.resourceType) {
      conditions.push(eq(auditEvents.resourceType, filter.resourceType));
    }
    if (filter.resourceId) {
      conditions.push(eq(auditEvents.resourceId, filter.resourceId));
    }
    if (filter.actorType) {
      conditions.push(eq(auditEvents.actorType, filter.actorType));
    }
    if (filter.actorId) {
      conditions.push(eq(auditEvents.actorId, filter.actorId));
    }
    if (filter.systemActorName) {
      conditions.push(eq(auditEvents.systemActorName, filter.systemActorName));
    }
    if (filter.action) {
      conditions.push(eq(auditEvents.action, filter.action));
    }
    if (filter.correlationId) {
      conditions.push(eq(auditEvents.correlationId, filter.correlationId));
    }
    if (filter.from) {
      conditions.push(gte(auditEvents.createdAt, filter.from));
    }
    if (filter.to) {
      conditions.push(lte(auditEvents.createdAt, filter.to));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const offset = (filter.page - 1) * filter.limit;

    const [rows, countRows] = await Promise.all([
      db
        .select()
        .from(auditEvents)
        .where(whereClause)
        .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
        .limit(filter.limit)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(auditEvents)
        .where(whereClause),
    ]);

    return {
      items: rows.map((r) => this.toDto(r)),
      total: countRows[0]?.count ?? 0,
    };
  }

  async getEventById(
    eventId: string,
    tx?: TransactionContext,
  ): Promise<AuditEventDto | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.id, eventId))
      .limit(1);

    return rows[0] ? this.toDto(rows[0]) : null;
  }

  private toDto(row: typeof auditEvents.$inferSelect): AuditEventDto {
    return {
      id: row.id,
      organizationId: row.organizationId,
      projectId: row.projectId,
      actorType: row.actorType as AuditActorType,
      actorId: row.actorId,
      systemActorName: row.systemActorName,
      action: row.action,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      beforeValue: row.beforeValue,
      afterValue: row.afterValue,
      reason: row.reason,
      correlationId: row.correlationId,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
