/**
 * Module ownership: change-management (6 tables — Database Design §2)
 * Owned tables:
 *   - change_requests
 *   - change_request_items
 *   - cr_delete_decisions
 *   - change_sets
 *   - change_set_members
 *   - approvals
 *
 * STRICT FACADE BOUNDARY: Other modules MUST NOT import tables from change-management.schema.ts directly.
 * All cross-module reads/writes go through ChangeManagementFacade with optional TransactionContext.
 */
import { AuditActorType, ChangeRequestStatus, ChangeSetStatus } from '@dmgw/shared';
import { Injectable } from '@nestjs/common';
import { and, eq, inArray, ne } from 'drizzle-orm';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  changeRequests,
  changeSets,
} from '../../../core/infrastructure/database/schema/change-management.schema';
import { AuditFacade } from '../../audit/facades/audit.facade';

const OPEN_CR_STATUSES = [
  ChangeRequestStatus.DRAFT,
  ChangeRequestStatus.SUBMITTED,
  ChangeRequestStatus.IN_CHANGE_SET,
] as const;

const OPEN_CS_STATUSES = [
  ChangeSetStatus.DRAFT,
  ChangeSetStatus.PENDING,
  ChangeSetStatus.VALIDATING,
  ChangeSetStatus.READY_FOR_APPROVAL,
] as const;

@Injectable()
export class ChangeManagementFacade {
  constructor(
    readonly database: DatabaseService,
    private readonly auditFacade: AuditFacade,
  ) {}

  async markOpenItemsUnavailableBySchemaChange(
    params: {
      datasetId: string;
      organizationId: string;
      projectId: string;
      newSchemaVersionId: string;
      actorId: string;
      correlationId?: string;
    },
    tx: TransactionContext,
  ): Promise<{ unavailableChangeRequestCount: number; unavailableChangeSetCount: number }> {
    const now = new Date();
    const reason = 'SCHEMA_VERSION_ACTIVATED';

    const openCrs = await tx.db
      .select({
        id: changeRequests.id,
        status: changeRequests.status,
        schemaVersionId: changeRequests.schemaVersionId,
      })
      .from(changeRequests)
      .where(
        and(
          eq(changeRequests.datasetId, params.datasetId),
          inArray(changeRequests.status, [...OPEN_CR_STATUSES]),
          ne(changeRequests.schemaVersionId, params.newSchemaVersionId),
        ),
      );

    if (openCrs.length > 0) {
      await tx.db
        .update(changeRequests)
        .set({
          status: ChangeRequestStatus.UNAVAILABLE,
          unavailableReason: reason,
          unavailableAt: now,
          unavailableBySchemaVersionId: params.newSchemaVersionId,
          updatedAt: now,
        })
        .where(
          and(
            inArray(
              changeRequests.id,
              openCrs.map((c) => c.id),
            ),
            inArray(changeRequests.status, [...OPEN_CR_STATUSES]),
          ),
        );

      for (const cr of openCrs) {
        await this.auditFacade.recordEvent(
          {
            organizationId: params.organizationId,
            projectId: params.projectId,
            actorType: AuditActorType.SYSTEM,
            actorId: null,
            systemActorName: 'SCHEMA_ACTIVATION',
            action: 'CR_MARKED_UNAVAILABLE',
            resourceType: 'change_request',
            resourceId: cr.id,
            beforeValue: { status: cr.status, schemaVersionId: cr.schemaVersionId },
            afterValue: {
              status: ChangeRequestStatus.UNAVAILABLE,
              unavailableReason: reason,
              unavailableBySchemaVersionId: params.newSchemaVersionId,
              triggeredByActorId: params.actorId,
            },
            correlationId: params.correlationId ?? null,
          },
          tx,
        );
      }
    }

    const openCss = await tx.db
      .select({
        id: changeSets.id,
        status: changeSets.status,
        schemaVersionId: changeSets.schemaVersionId,
      })
      .from(changeSets)
      .where(
        and(
          eq(changeSets.datasetId, params.datasetId),
          inArray(changeSets.status, [...OPEN_CS_STATUSES]),
          ne(changeSets.schemaVersionId, params.newSchemaVersionId),
        ),
      );

    if (openCss.length > 0) {
      await tx.db
        .update(changeSets)
        .set({
          status: ChangeSetStatus.UNAVAILABLE,
          unavailableReason: reason,
          unavailableAt: now,
          unavailableBySchemaVersionId: params.newSchemaVersionId,
          updatedAt: now,
        })
        .where(
          and(
            inArray(
              changeSets.id,
              openCss.map((c) => c.id),
            ),
            inArray(changeSets.status, [...OPEN_CS_STATUSES]),
          ),
        );

      for (const cs of openCss) {
        await this.auditFacade.recordEvent(
          {
            organizationId: params.organizationId,
            projectId: params.projectId,
            actorType: AuditActorType.SYSTEM,
            actorId: null,
            systemActorName: 'SCHEMA_ACTIVATION',
            action: 'CS_MARKED_UNAVAILABLE',
            resourceType: 'change_set',
            resourceId: cs.id,
            beforeValue: { status: cs.status, schemaVersionId: cs.schemaVersionId },
            afterValue: {
              status: ChangeSetStatus.UNAVAILABLE,
              unavailableReason: reason,
              unavailableBySchemaVersionId: params.newSchemaVersionId,
              triggeredByActorId: params.actorId,
            },
            correlationId: params.correlationId ?? null,
          },
          tx,
        );
      }
    }

    return {
      unavailableChangeRequestCount: openCrs.length,
      unavailableChangeSetCount: openCss.length,
    };
  }
}
