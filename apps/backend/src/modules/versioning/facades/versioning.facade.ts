/**
 * Module ownership: versioning (3 tables — Database Design §2)
 * Owned tables:
 *   - dataset_versions
 *   - deliveries
 *   - delivery_artifacts
 *
 * STRICT FACADE BOUNDARY: Other modules MUST NOT import tables from versioning.schema.ts directly.
 * SM-3C MVP GUARD: Never insert dataset_versions with status IN ('DRAFT', 'VALIDATING') in MVP;
 * every DatasetVersion is created directly as PUBLISHED inside an atomic commit transaction.
 */
import {
  type DatasetVersionChangeSummaryDto,
  type DatasetVersionOperationType,
  DatasetVersionStatus,
  type DatasetVersionSummaryDto,
  ErrorCode,
} from '@dmgw/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import { datasetVersions } from '../../../core/infrastructure/database/schema/versioning.schema';

@Injectable()
export class VersioningFacade {
  constructor(readonly database: DatabaseService) {}

  /** Enforces SM-3C: MVP forbids creating DatasetVersion rows in DRAFT or VALIDATING status. */
  assertMvpDatasetVersionStatus(status: DatasetVersionStatus): void {
    if (status === DatasetVersionStatus.DRAFT || status === DatasetVersionStatus.VALIDATING) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        `SM-3C guard: status '${status}' is reserved and cannot be persisted on dataset_versions in MVP.`,
      );
    }
  }

  async getVersionSummariesByIds(
    versionIds: string[],
    tx?: TransactionContext,
  ): Promise<Map<string, DatasetVersionSummaryDto>> {
    const result = new Map<string, DatasetVersionSummaryDto>();
    if (versionIds.length === 0) return result;

    const uniqueIds = Array.from(new Set(versionIds));
    const db = this.database.executor(tx);
    const rows = await db
      .select({
        id: datasetVersions.id,
        versionNumber: datasetVersions.versionNumber,
        status: datasetVersions.status,
        isOutdated: datasetVersions.isOutdated,
        outdatedAt: datasetVersions.outdatedAt,
        operationType: datasetVersions.operationType,
        recordCount: datasetVersions.recordCount,
        schemaVersionId: datasetVersions.schemaVersionId,
        createdAt: datasetVersions.createdAt,
      })
      .from(datasetVersions)
      .where(inArray(datasetVersions.id, uniqueIds));

    for (const row of rows) {
      result.set(row.id, {
        id: row.id,
        versionNumber: row.versionNumber,
        status: row.status as DatasetVersionStatus,
        isOutdated: row.isOutdated,
        outdatedAt: row.outdatedAt ? row.outdatedAt.toISOString() : null,
        operationType: row.operationType as DatasetVersionOperationType,
        recordCount: row.recordCount,
        schemaVersionId: row.schemaVersionId,
        createdAt: row.createdAt.toISOString(),
      });
    }

    return result;
  }

  async getPublishedVersionForDataset(
    datasetId: string,
    tx?: TransactionContext,
  ): Promise<{ id: string; versionNumber: number; s3Key: string; schemaVersionId: string } | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({
        id: datasetVersions.id,
        versionNumber: datasetVersions.versionNumber,
        s3Key: datasetVersions.s3Key,
        schemaVersionId: datasetVersions.schemaVersionId,
      })
      .from(datasetVersions)
      .where(
        and(
          eq(datasetVersions.datasetId, datasetId),
          eq(datasetVersions.status, DatasetVersionStatus.PUBLISHED),
        ),
      )
      .limit(1);

    return rows[0] ?? null;
  }

  async getVersionById(
    versionId: string,
    tx?: TransactionContext,
  ): Promise<{
    id: string;
    datasetId: string;
    versionNumber: number;
    s3Key: string;
    schemaVersionId: string;
    status: DatasetVersionStatus;
  } | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({
        id: datasetVersions.id,
        datasetId: datasetVersions.datasetId,
        versionNumber: datasetVersions.versionNumber,
        s3Key: datasetVersions.s3Key,
        schemaVersionId: datasetVersions.schemaVersionId,
        status: datasetVersions.status,
      })
      .from(datasetVersions)
      .where(eq(datasetVersions.id, versionId))
      .limit(1);

    const row = rows[0];
    if (!row) return null;
    return {
      ...row,
      status: row.status as DatasetVersionStatus,
    };
  }

  async resolveDatasetIdForVersion(
    versionId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ datasetId: datasetVersions.datasetId })
      .from(datasetVersions)
      .where(eq(datasetVersions.id, versionId))
      .limit(1);
    return rows[0]?.datasetId ?? null;
  }

  async publishVersion(
    params: {
      datasetId: string;
      parentVersionId: string | null;
      schemaVersionId: string;
      operationType: DatasetVersionOperationType;
      sourceChangeRequestId?: string | null;
      sourceChangeSetId?: string | null;
      sourceExecutionId?: string | null;
      transformationVersionId?: string | null;
      s3Key: string;
      contentHash: string;
      recordCount: number;
      changeSummary: DatasetVersionChangeSummaryDto | Record<string, unknown> | null;
      createdBy: string;
    },
    tx: TransactionContext,
  ): Promise<{ version: DatasetVersionSummaryDto; supersededVersionId: string | null }> {
    this.assertMvpDatasetVersionStatus(DatasetVersionStatus.PUBLISHED);

    const supersededRows = await tx.db
      .update(datasetVersions)
      .set({ status: DatasetVersionStatus.SUPERSEDED })
      .where(
        and(
          eq(datasetVersions.datasetId, params.datasetId),
          eq(datasetVersions.status, DatasetVersionStatus.PUBLISHED),
        ),
      )
      .returning({ id: datasetVersions.id });
    const supersededVersionId = supersededRows[0]?.id ?? null;

    const maxRows = await tx.db
      .select({
        maxVersion: sql<number>`COALESCE(MAX(${datasetVersions.versionNumber}), 0)::int`,
      })
      .from(datasetVersions)
      .where(eq(datasetVersions.datasetId, params.datasetId));
    const nextVersionNumber = (maxRows[0]?.maxVersion ?? 0) + 1;

    const [inserted] = await tx.db
      .insert(datasetVersions)
      .values({
        datasetId: params.datasetId,
        versionNumber: nextVersionNumber,
        parentVersionId: params.parentVersionId,
        schemaVersionId: params.schemaVersionId,
        operationType: params.operationType,
        sourceChangeRequestId: params.sourceChangeRequestId ?? null,
        sourceChangeSetId: params.sourceChangeSetId ?? null,
        sourceExecutionId: params.sourceExecutionId ?? null,
        transformationVersionId: params.transformationVersionId ?? null,
        s3Key: params.s3Key,
        contentHash: params.contentHash,
        recordCount: params.recordCount,
        status: DatasetVersionStatus.PUBLISHED,
        changeSummary: params.changeSummary,
        createdBy: params.createdBy,
      })
      .returning();

    if (!inserted) {
      throw new AppError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_SERVER_ERROR,
        'Failed to publish dataset version.',
      );
    }

    return {
      version: {
        id: inserted.id,
        versionNumber: inserted.versionNumber,
        status: inserted.status as DatasetVersionStatus,
        isOutdated: inserted.isOutdated,
        outdatedAt: inserted.outdatedAt ? inserted.outdatedAt.toISOString() : null,
        operationType: inserted.operationType as DatasetVersionOperationType,
        recordCount: inserted.recordCount,
        schemaVersionId: inserted.schemaVersionId,
        createdAt: inserted.createdAt.toISOString(),
      },
      supersededVersionId,
    };
  }

  async markVersionsOutdated(versionIds: string[], tx: TransactionContext): Promise<number> {
    if (versionIds.length === 0) return 0;

    const uniqueIds = Array.from(new Set(versionIds));
    const rows = await tx.db
      .update(datasetVersions)
      .set({
        isOutdated: true,
        outdatedAt: new Date(),
      })
      .where(
        and(
          inArray(datasetVersions.id, uniqueIds),
          eq(datasetVersions.isOutdated, false),
        ),
      )
      .returning({ id: datasetVersions.id });

    return rows.length;
  }
}
