/**
 * Module ownership: reconciliation (2 tables — Database Design §2)
 * Owned tables:
 *   - reconciliations
 *   - reconciliation_conflicts
 *
 * STRICT FACADE BOUNDARY: Other modules MUST NOT import tables from reconciliation.schema.ts directly.
 * All cross-module reads/writes go through ReconciliationFacade with optional TransactionContext.
 */
import {
  type ImportMode,
  type ReconciliationConflictDto,
  type ReconciliationConflictPreviousStateDto,
  ReconciliationConflictStatus,
  type ReconciliationDto,
  ReconciliationStatus,
  type SourceScopeDto,
} from '@dmgw/shared';
import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  reconciliationConflicts,
  reconciliations,
} from '../../../core/infrastructure/database/schema/reconciliation.schema';
import { ChangeManagementFacade } from '../../change-management/facades/change-management.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IntakeFacade } from '../../intake/facades/intake.facade';
import { VersioningFacade } from '../../versioning/facades/versioning.facade';

@Injectable()
export class ReconciliationFacade {
  constructor(
    readonly database: DatabaseService,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    private readonly versioningFacade: VersioningFacade,
    private readonly intakeFacade: IntakeFacade,
    @Inject(forwardRef(() => ChangeManagementFacade))
    private readonly changeManagementFacade: ChangeManagementFacade,
  ) {}

  async resolveProjectIdForReconciliation(
    reconciliationId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ datasetId: reconciliations.datasetId })
      .from(reconciliations)
      .where(eq(reconciliations.id, reconciliationId))
      .limit(1);
    const datasetId = rows[0]?.datasetId;
    if (!datasetId) return null;
    return this.datasetFacade.resolveProjectIdForDataset(datasetId, tx);
  }

  async getReconciliationRawById(
    reconciliationId: string,
    tx?: TransactionContext,
  ): Promise<typeof reconciliations.$inferSelect | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(reconciliations)
      .where(eq(reconciliations.id, reconciliationId))
      .limit(1);
    return rows[0] ?? null;
  }

  async getReconciliationsRawByIds(
    ids: string[],
    tx?: TransactionContext,
  ): Promise<Map<string, typeof reconciliations.$inferSelect>> {
    const result = new Map<string, typeof reconciliations.$inferSelect>();
    if (ids.length === 0) return result;

    const uniqueIds = Array.from(new Set(ids));
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(reconciliations)
      .where(inArray(reconciliations.id, uniqueIds));

    for (const row of rows) {
      result.set(row.id, row);
    }
    return result;
  }

  async getReconciliationDtoById(
    reconciliationId: string,
    tx?: TransactionContext,
  ): Promise<ReconciliationDto | null> {
    const row = await this.getReconciliationRawById(reconciliationId, tx);
    if (!row) return null;
    const [hydrated] = await this.hydrateReconciliationDtos([row], tx);
    return hydrated ?? null;
  }

  async hydrateReconciliationDtos(
    rows: Array<typeof reconciliations.$inferSelect>,
    tx?: TransactionContext,
  ): Promise<ReconciliationDto[]> {
    if (rows.length === 0) return [];

    const db = this.database.executor(tx);
    const recIds = rows.map((r) => r.id);
    const baseVersionIds = rows
      .map((r) => r.baseDatasetVersionId)
      .filter((id): id is string => id !== null);
    const schemaVersionIds = rows.map((r) => r.schemaVersionId);
    const uniqueBatchIds = Array.from(new Set(rows.map((r) => r.dataBatchId)));

    const [conflictCounts, crMap, versionMap, schemaMap, batchPairs] = await Promise.all([
      db
        .select({
          reconciliationId: reconciliationConflicts.reconciliationId,
          totalCount: sql<number>`count(*)::int`,
          openCount: sql<number>`count(*) FILTER (WHERE ${reconciliationConflicts.status} = ${ReconciliationConflictStatus.OPEN})::int`,
        })
        .from(reconciliationConflicts)
        .where(inArray(reconciliationConflicts.reconciliationId, recIds))
        .groupBy(reconciliationConflicts.reconciliationId),
      this.changeManagementFacade.getChangeRequestsByReconciliationIds(recIds, tx),
      this.versioningFacade.getVersionSummariesByIds(baseVersionIds, tx),
      this.datasetFacade.getSchemaVersionSummariesByIds(schemaVersionIds, tx),
      Promise.all(
        uniqueBatchIds.map(async (batchId) => [
          batchId,
          await this.intakeFacade.getBatchRawById(batchId, tx),
        ] as const),
      ),
    ]);

    const conflictMap = new Map(
      conflictCounts.map((c) => [
        c.reconciliationId,
        { openCount: c.openCount, totalCount: c.totalCount },
      ]),
    );
    const batchMap = new Map(batchPairs);

    return rows.map((row) => {
      const conflicts = conflictMap.get(row.id);
      const cr = crMap.get(row.id) ?? null;
      const baseVersion = row.baseDatasetVersionId
        ? (versionMap.get(row.baseDatasetVersionId) ?? null)
        : null;
      const schemaSummary = schemaMap.get(row.schemaVersionId);
      const batch = batchMap.get(row.dataBatchId) ?? null;
      const totalChanges =
        row.insertCount + row.updateCount + row.deleteCandidateCount + row.conflictCount;

      return {
        id: row.id,
        datasetId: row.datasetId,
        dataBatchId: row.dataBatchId,
        baseDatasetVersionId: row.baseDatasetVersionId,
        baseDatasetVersionNumber: baseVersion ? baseVersion.versionNumber : null,
        schemaVersionId: row.schemaVersionId,
        schemaVersionNumber: schemaSummary?.versionNumber,
        importMode: batch ? (batch.importMode as ImportMode) : undefined,
        sourceScope: batch ? ((batch.sourceScope as SourceScopeDto | null) ?? null) : undefined,
        status: row.status as ReconciliationStatus,
        hasDiffParquet: Boolean(row.diffParquetS3Key),
        insertCount: row.insertCount,
        updateCount: row.updateCount,
        unchangedCount: row.unchangedCount,
        deleteCandidateCount: row.deleteCandidateCount,
        conflictCount: row.conflictCount,
        openConflictCount: conflicts?.openCount ?? 0,
        totalConflictFieldCount: conflicts?.totalCount ?? 0,
        noChange: row.status === ReconciliationStatus.COMPLETED && totalChanges === 0,
        changeRequestId: cr?.id ?? null,
        changeRequest: cr,
        startedAt: row.startedAt ? row.startedAt.toISOString() : null,
        completedAt: row.completedAt ? row.completedAt.toISOString() : null,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  async countOpenConflicts(
    reconciliationId: string,
    tx?: TransactionContext,
  ): Promise<number> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(reconciliationConflicts)
      .where(
        and(
          eq(reconciliationConflicts.reconciliationId, reconciliationId),
          eq(reconciliationConflicts.status, ReconciliationConflictStatus.OPEN),
        ),
      );
    return rows[0]?.count ?? 0;
  }

  async getConflictSummaryForReconciliation(
    reconciliationId: string,
    tx?: TransactionContext,
  ): Promise<{ openCount: number; totalCount: number }> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({
        totalCount: sql<number>`count(*)::int`,
        openCount: sql<number>`count(*) FILTER (WHERE ${reconciliationConflicts.status} = ${ReconciliationConflictStatus.OPEN})::int`,
      })
      .from(reconciliationConflicts)
      .where(eq(reconciliationConflicts.reconciliationId, reconciliationId));
    return {
      openCount: rows[0]?.openCount ?? 0,
      totalCount: rows[0]?.totalCount ?? 0,
    };
  }

  async listConflictsRawForReconciliation(
    reconciliationId: string,
    tx?: TransactionContext,
  ): Promise<Array<typeof reconciliationConflicts.$inferSelect>> {
    const db = this.database.executor(tx);
    return db
      .select()
      .from(reconciliationConflicts)
      .where(eq(reconciliationConflicts.reconciliationId, reconciliationId))
      .orderBy(asc(reconciliationConflicts.id));
  }

  async getConflictsByReconciliationAndBkHashes(
    reconciliationId: string,
    bkHashes: string[],
    tx?: TransactionContext,
  ): Promise<Array<typeof reconciliationConflicts.$inferSelect>> {
    if (bkHashes.length === 0) return [];

    const uniqueHashes = Array.from(new Set(bkHashes));
    const db = this.database.executor(tx);
    return db
      .select()
      .from(reconciliationConflicts)
      .where(
        and(
          eq(reconciliationConflicts.reconciliationId, reconciliationId),
          inArray(reconciliationConflicts.businessKeyHash, uniqueHashes),
        ),
      )
      .orderBy(asc(reconciliationConflicts.id));
  }

  toConflictDto(row: typeof reconciliationConflicts.$inferSelect): ReconciliationConflictDto {
    return {
      id: row.id,
      reconciliationId: row.reconciliationId,
      businessKeyHash: row.businessKeyHash,
      businessKeyValues: row.businessKeyValues as Record<string, unknown>,
      fieldName: row.fieldName,
      currentValue: row.currentValue,
      incomingValue: row.incomingValue,
      existingProposedValue: row.existingProposedValue,
      status: row.status as ReconciliationConflictStatus,
      resolutionValue: row.resolutionValue,
      resolutionReason: row.resolutionReason,
      previousState:
        (row.previousState as ReconciliationConflictPreviousStateDto | null) ?? null,
      resolvedBy: row.resolvedBy,
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
