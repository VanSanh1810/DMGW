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
import {
  AuditActorType,
  type ChangeItemType,
  ChangeRequestSourceType,
  ChangeRequestStatus,
  ChangeSetMemberStatus,
  ChangeSetStatus,
  type DeleteCandidateDecision,
  ErrorCode,
  type ImportChangeRequestSummaryDto,
} from '@dmgw/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, notInArray, or } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  changeRequestItems,
  changeRequests,
  changeSetMembers,
  changeSets,
  crDeleteDecisions,
} from '../../../core/infrastructure/database/schema/change-management.schema';
import { AuditFacade } from '../../audit/facades/audit.facade';

export interface RawCrProvenance {
  id: string;
  sourceType: ChangeRequestSourceType;
  status: ChangeRequestStatus;
  requesterId: string;
  requestReason: string;
  sourceBatchId: string | null;
  reconciliationId: string | null;
  submittedAt: string | null;
  createdAt: string;
}

export interface RawCsProvenance {
  id: string;
  status: ChangeSetStatus;
  createdBy: string;
  submittedAt: string | null;
  createdAt: string;
  appliedChangeRequests: RawCrProvenance[];
}

export type OpenCompetingProposal =
  | {
      changeRequestId: string;
      sourceType: 'MANUAL';
      reconciliationId: null;
      items: Array<{
        businessKeyHash: string;
        businessKeyValues: Record<string, unknown>;
        changeType: ChangeItemType;
        fieldName: string | null;
        oldValue: unknown;
        proposedValue: unknown;
      }>;
    }
  | {
      changeRequestId: string;
      sourceType: 'IMPORT';
      reconciliationId: string;
      bulkDeleteCandidateAction: DeleteCandidateDecision | null;
      deleteDecisions: Array<{
        businessKeyHash: string;
        decision: DeleteCandidateDecision;
      }>;
    };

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

  async getDatasetIdForChangeRequest(
    crId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ datasetId: changeRequests.datasetId })
      .from(changeRequests)
      .where(eq(changeRequests.id, crId))
      .limit(1);
    return rows[0]?.datasetId ?? null;
  }

  async getDatasetIdForChangeSet(
    csId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ datasetId: changeSets.datasetId })
      .from(changeSets)
      .where(eq(changeSets.id, csId))
      .limit(1);
    return rows[0]?.datasetId ?? null;
  }

  async markOpenItemsUnavailableByVersionChange(
    params: {
      datasetId: string;
      organizationId: string | null;
      projectId: string;
      newVersionId: string;
      excludeChangeRequestIds?: string[];
      excludeChangeSetId?: string | null;
      actorId: string;
      systemActorName: string;
      correlationId?: string | null;
    },
    tx: TransactionContext,
  ): Promise<{ unavailableChangeRequestCount: number; unavailableChangeSetCount: number }> {
    const now = new Date();
    const reason = 'NEW_DATASET_VERSION_PUBLISHED';

    const crConditions = [
      eq(changeRequests.datasetId, params.datasetId),
      inArray(changeRequests.status, [...OPEN_CR_STATUSES]),
    ];
    if (params.excludeChangeRequestIds && params.excludeChangeRequestIds.length > 0) {
      crConditions.push(notInArray(changeRequests.id, params.excludeChangeRequestIds));
    }

    const openCrs = await tx.db
      .select({
        id: changeRequests.id,
        status: changeRequests.status,
        baseDatasetVersionId: changeRequests.baseDatasetVersionId,
      })
      .from(changeRequests)
      .where(and(...crConditions));

    if (openCrs.length > 0) {
      await tx.db
        .update(changeRequests)
        .set({
          status: ChangeRequestStatus.UNAVAILABLE,
          unavailableReason: reason,
          unavailableAt: now,
          unavailableByVersionId: params.newVersionId,
          unavailableBySchemaVersionId: null,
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
            systemActorName: params.systemActorName,
            action: 'CR_MARKED_UNAVAILABLE',
            resourceType: 'change_request',
            resourceId: cr.id,
            beforeValue: { status: cr.status, baseDatasetVersionId: cr.baseDatasetVersionId },
            afterValue: {
              status: ChangeRequestStatus.UNAVAILABLE,
              unavailableReason: reason,
              unavailableByVersionId: params.newVersionId,
              triggeredByActorId: params.actorId,
            },
            correlationId: params.correlationId ?? null,
          },
          tx,
        );
      }
    }

    const csConditions = [
      eq(changeSets.datasetId, params.datasetId),
      inArray(changeSets.status, [...OPEN_CS_STATUSES]),
    ];
    if (params.excludeChangeSetId) {
      csConditions.push(ne(changeSets.id, params.excludeChangeSetId));
    }

    const openCss = await tx.db
      .select({
        id: changeSets.id,
        status: changeSets.status,
        baseDatasetVersionId: changeSets.baseDatasetVersionId,
      })
      .from(changeSets)
      .where(and(...csConditions));

    if (openCss.length > 0) {
      await tx.db
        .update(changeSets)
        .set({
          status: ChangeSetStatus.UNAVAILABLE,
          unavailableReason: reason,
          unavailableAt: now,
          unavailableByVersionId: params.newVersionId,
          unavailableBySchemaVersionId: null,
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
            systemActorName: params.systemActorName,
            action: 'CS_MARKED_UNAVAILABLE',
            resourceType: 'change_set',
            resourceId: cs.id,
            beforeValue: { status: cs.status, baseDatasetVersionId: cs.baseDatasetVersionId },
            afterValue: {
              status: ChangeSetStatus.UNAVAILABLE,
              unavailableReason: reason,
              unavailableByVersionId: params.newVersionId,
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

  async createImportChangeRequest(
    params: {
      datasetId: string;
      organizationId: string | null;
      projectId: string;
      baseDatasetVersionId: string | null;
      schemaVersionId: string;
      sourceBatchId: string;
      reconciliationId: string;
      requesterId: string;
      requestReason: string;
      correlationId?: string | null;
    },
    tx: TransactionContext,
  ): Promise<ImportChangeRequestSummaryDto> {
    const existing = await this.getChangeRequestByReconciliationId(params.reconciliationId, tx);
    if (existing) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'An import change request already exists for this reconciliation.',
      );
    }

    let inserted: typeof changeRequests.$inferSelect | undefined;
    try {
      const rows = await tx.db
        .insert(changeRequests)
        .values({
          datasetId: params.datasetId,
          baseDatasetVersionId: params.baseDatasetVersionId,
          schemaVersionId: params.schemaVersionId,
          sourceType: ChangeRequestSourceType.IMPORT,
          sourceBatchId: params.sourceBatchId,
          reconciliationId: params.reconciliationId,
          requesterId: params.requesterId,
          requestReason: params.requestReason,
          status: ChangeRequestStatus.DRAFT,
        })
        .returning();
      inserted = rows[0];
    } catch (err) {
      const pgCode =
        (err as { code?: string; cause?: { code?: string } })?.code ??
        (err as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === '23505') {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'An import change request already exists for this reconciliation.',
        );
      }
      throw err;
    }

    if (!inserted) {
      throw new AppError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_SERVER_ERROR,
        'Failed to create import change request.',
      );
    }

    await this.auditFacade.recordEvent(
      {
        organizationId: params.organizationId,
        projectId: params.projectId,
        actorType: AuditActorType.SYSTEM,
        actorId: null,
        systemActorName: 'RECONCILIATION_WORKER',
        action: 'CR_CREATED',
        resourceType: 'change_request',
        resourceId: inserted.id,
        afterValue: {
          sourceType: ChangeRequestSourceType.IMPORT,
          datasetId: params.datasetId,
          baseDatasetVersionId: params.baseDatasetVersionId,
          schemaVersionId: params.schemaVersionId,
          sourceBatchId: params.sourceBatchId,
          reconciliationId: params.reconciliationId,
          requesterId: params.requesterId,
          status: ChangeRequestStatus.DRAFT,
        },
        correlationId: params.correlationId ?? null,
      },
      tx,
    );

    return this.toImportCrSummaryDto(inserted);
  }

  async getChangeRequestByReconciliationId(
    reconciliationId: string,
    tx?: TransactionContext,
  ): Promise<ImportChangeRequestSummaryDto | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(changeRequests)
      .where(eq(changeRequests.reconciliationId, reconciliationId))
      .limit(1);
    const row = rows[0];
    return row ? this.toImportCrSummaryDto(row) : null;
  }

  async getChangeRequestsByReconciliationIds(
    reconciliationIds: string[],
    tx?: TransactionContext,
  ): Promise<Map<string, ImportChangeRequestSummaryDto>> {
    const result = new Map<string, ImportChangeRequestSummaryDto>();
    if (reconciliationIds.length === 0) return result;

    const uniqueIds = Array.from(new Set(reconciliationIds));
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(changeRequests)
      .where(inArray(changeRequests.reconciliationId, uniqueIds));

    for (const row of rows) {
      if (row.reconciliationId) {
        result.set(row.reconciliationId, this.toImportCrSummaryDto(row));
      }
    }

    return result;
  }

  async hasOpenImportCrForReconciliationIds(
    reconciliationIds: string[],
    tx?: TransactionContext,
  ): Promise<boolean> {
    if (reconciliationIds.length === 0) return false;

    const uniqueIds = Array.from(new Set(reconciliationIds));
    const db = this.database.executor(tx);
    const rows = await db
      .select({ id: changeRequests.id })
      .from(changeRequests)
      .where(
        and(
          inArray(changeRequests.reconciliationId, uniqueIds),
          inArray(changeRequests.status, [...OPEN_CR_STATUSES]),
        ),
      )
      .limit(1);

    return rows.length > 0;
  }

  async getOpenCompetingProposalsForDatasetBase(
    params: {
      datasetId: string;
      baseDatasetVersionId: string | null;
      excludeReconciliationId?: string;
    },
    tx?: TransactionContext,
  ): Promise<OpenCompetingProposal[]> {
    const db = this.database.executor(tx);
    const conditions = [
      eq(changeRequests.datasetId, params.datasetId),
      params.baseDatasetVersionId === null
        ? isNull(changeRequests.baseDatasetVersionId)
        : eq(changeRequests.baseDatasetVersionId, params.baseDatasetVersionId),
      inArray(changeRequests.status, [...OPEN_CR_STATUSES]),
    ];

    if (params.excludeReconciliationId !== undefined) {
      conditions.push(
        or(
          isNull(changeRequests.reconciliationId),
          ne(changeRequests.reconciliationId, params.excludeReconciliationId),
        )!,
      );
    }

    const openCrs = await db
      .select({
        id: changeRequests.id,
        sourceType: changeRequests.sourceType,
        reconciliationId: changeRequests.reconciliationId,
        bulkDeleteCandidateAction: changeRequests.bulkDeleteCandidateAction,
      })
      .from(changeRequests)
      .where(and(...conditions));

    if (openCrs.length === 0) return [];

    const manualCrIds = openCrs
      .filter((cr) => cr.sourceType === ChangeRequestSourceType.MANUAL)
      .map((cr) => cr.id);
    const importCrIds = openCrs
      .filter((cr) => cr.sourceType === ChangeRequestSourceType.IMPORT)
      .map((cr) => cr.id);

    const [manualItems, deleteDecisions] = await Promise.all([
      manualCrIds.length > 0
        ? db
            .select({
              changeRequestId: changeRequestItems.changeRequestId,
              businessKeyHash: changeRequestItems.businessKeyHash,
              businessKeyValues: changeRequestItems.businessKeyValues,
              changeType: changeRequestItems.changeType,
              fieldName: changeRequestItems.fieldName,
              oldValue: changeRequestItems.oldValue,
              proposedValue: changeRequestItems.proposedValue,
            })
            .from(changeRequestItems)
            .where(inArray(changeRequestItems.changeRequestId, manualCrIds))
        : Promise.resolve([]),
      importCrIds.length > 0
        ? db
            .select({
              changeRequestId: crDeleteDecisions.changeRequestId,
              businessKeyHash: crDeleteDecisions.businessKeyHash,
              decision: crDeleteDecisions.decision,
            })
            .from(crDeleteDecisions)
            .where(inArray(crDeleteDecisions.changeRequestId, importCrIds))
        : Promise.resolve([]),
    ]);

    const itemsByCrId = new Map<
      string,
      Array<{
        businessKeyHash: string;
        businessKeyValues: Record<string, unknown>;
        changeType: ChangeItemType;
        fieldName: string | null;
        oldValue: unknown;
        proposedValue: unknown;
      }>
    >();
    for (const item of manualItems) {
      const list = itemsByCrId.get(item.changeRequestId) ?? [];
      list.push({
        businessKeyHash: item.businessKeyHash,
        businessKeyValues: item.businessKeyValues as Record<string, unknown>,
        changeType: item.changeType as ChangeItemType,
        fieldName: item.fieldName,
        oldValue: item.oldValue,
        proposedValue: item.proposedValue,
      });
      itemsByCrId.set(item.changeRequestId, list);
    }

    const decisionsByCrId = new Map<
      string,
      Array<{
        businessKeyHash: string;
        decision: DeleteCandidateDecision;
      }>
    >();
    for (const dec of deleteDecisions) {
      const list = decisionsByCrId.get(dec.changeRequestId) ?? [];
      list.push({
        businessKeyHash: dec.businessKeyHash,
        decision: dec.decision as DeleteCandidateDecision,
      });
      decisionsByCrId.set(dec.changeRequestId, list);
    }

    const proposals: OpenCompetingProposal[] = [];
    for (const cr of openCrs) {
      if (cr.sourceType === ChangeRequestSourceType.MANUAL) {
        proposals.push({
          changeRequestId: cr.id,
          sourceType: 'MANUAL',
          reconciliationId: null,
          items: itemsByCrId.get(cr.id) ?? [],
        });
      } else if (cr.sourceType === ChangeRequestSourceType.IMPORT && cr.reconciliationId) {
        proposals.push({
          changeRequestId: cr.id,
          sourceType: 'IMPORT',
          reconciliationId: cr.reconciliationId,
          bulkDeleteCandidateAction:
            (cr.bulkDeleteCandidateAction as DeleteCandidateDecision | null) ?? null,
          deleteDecisions: decisionsByCrId.get(cr.id) ?? [],
        });
      }
    }

    return proposals;
  }

  async getChangeRequestProvenanceByIds(
    crIds: string[],
    tx?: TransactionContext,
  ): Promise<Map<string, RawCrProvenance>> {
    const result = new Map<string, RawCrProvenance>();
    if (crIds.length === 0) return result;

    const uniqueIds = Array.from(new Set(crIds));
    const db = this.database.executor(tx);
    const rows = await db
      .select({
        id: changeRequests.id,
        sourceType: changeRequests.sourceType,
        status: changeRequests.status,
        requesterId: changeRequests.requesterId,
        requestReason: changeRequests.requestReason,
        sourceBatchId: changeRequests.sourceBatchId,
        reconciliationId: changeRequests.reconciliationId,
        submittedAt: changeRequests.submittedAt,
        createdAt: changeRequests.createdAt,
      })
      .from(changeRequests)
      .where(inArray(changeRequests.id, uniqueIds));

    for (const row of rows) {
      result.set(row.id, {
        id: row.id,
        sourceType: row.sourceType as ChangeRequestSourceType,
        status: row.status as ChangeRequestStatus,
        requesterId: row.requesterId,
        requestReason: row.requestReason,
        sourceBatchId: row.sourceBatchId,
        reconciliationId: row.reconciliationId,
        submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      });
    }

    return result;
  }

  async getChangeSetProvenanceById(
    csId: string,
    tx?: TransactionContext,
  ): Promise<RawCsProvenance | null> {
    const db = this.database.executor(tx);
    const csRows = await db
      .select({
        id: changeSets.id,
        status: changeSets.status,
        createdBy: changeSets.createdBy,
        submittedAt: changeSets.submittedAt,
        createdAt: changeSets.createdAt,
      })
      .from(changeSets)
      .where(eq(changeSets.id, csId))
      .limit(1);

    const cs = csRows[0];
    if (!cs) return null;

    const memberRows = await db
      .select({
        id: changeRequests.id,
        sourceType: changeRequests.sourceType,
        status: changeRequests.status,
        requesterId: changeRequests.requesterId,
        requestReason: changeRequests.requestReason,
        sourceBatchId: changeRequests.sourceBatchId,
        reconciliationId: changeRequests.reconciliationId,
        submittedAt: changeRequests.submittedAt,
        createdAt: changeRequests.createdAt,
      })
      .from(changeSetMembers)
      .innerJoin(changeRequests, eq(changeSetMembers.changeRequestId, changeRequests.id))
      .where(
        and(
          eq(changeSetMembers.changeSetId, csId),
          eq(changeSetMembers.membershipStatus, ChangeSetMemberStatus.ACTIVE),
        ),
      )
      .orderBy(asc(changeRequests.createdAt), asc(changeRequests.id));

    return {
      id: cs.id,
      status: cs.status as ChangeSetStatus,
      createdBy: cs.createdBy,
      submittedAt: cs.submittedAt ? cs.submittedAt.toISOString() : null,
      createdAt: cs.createdAt.toISOString(),
      appliedChangeRequests: memberRows.map((row) => ({
        id: row.id,
        sourceType: row.sourceType as ChangeRequestSourceType,
        status: row.status as ChangeRequestStatus,
        requesterId: row.requesterId,
        requestReason: row.requestReason,
        sourceBatchId: row.sourceBatchId,
        reconciliationId: row.reconciliationId,
        submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  private toImportCrSummaryDto(
    row: typeof changeRequests.$inferSelect,
  ): ImportChangeRequestSummaryDto {
    return {
      id: row.id,
      status: row.status as ChangeRequestStatus,
      requesterId: row.requesterId,
      requestReason: row.requestReason,
      bulkDeleteCandidateAction:
        (row.bulkDeleteCandidateAction as DeleteCandidateDecision | null) ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
