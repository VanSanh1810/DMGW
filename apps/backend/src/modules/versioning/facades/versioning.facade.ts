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
  type DatasetVersionOperationType,
  DatasetVersionStatus,
  type DatasetVersionSummaryDto,
  ErrorCode,
} from '@dmgw/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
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
}
