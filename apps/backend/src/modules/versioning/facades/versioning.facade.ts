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
  type DatasetSchemaVersionDto,
  type DatasetVersionChangeSummaryDto,
  type DatasetVersionOperationType,
  DatasetVersionStatus,
  type DatasetVersionSummaryDto,
  ErrorCode,
  type OffsetPaginationMeta,
  type QueryVersionRowsRequestDto,
} from '@dmgw/shared';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  datasetVersions,
  deliveries,
} from '../../../core/infrastructure/database/schema/versioning.schema';
import { DuckDbHttpfsService } from '../../../core/infrastructure/duckdb/duckdb.module';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import {
  buildParquetSourceSql,
  buildVersionRowsQuerySql,
  normalizeDuckDbVersionRows,
} from '../services/versioning-query.helper';

export interface DatasetVersionMetadataRow {
  id: string;
  datasetId: string;
  versionNumber: number;
  parentVersionId: string | null;
  schemaVersionId: string;
  operationType: DatasetVersionOperationType;
  sourceChangeRequestId: string | null;
  sourceChangeSetId: string | null;
  sourceExecutionId: string | null;
  transformationVersionId: string | null;
  s3Key: string;
  contentHash: string;
  recordCount: number;
  status: DatasetVersionStatus;
  isOutdated: boolean;
  outdatedAt: string | null;
  createdBy: string;
  createdAt: string;
}

@Injectable()
export class VersioningFacade {
  constructor(
    readonly database: DatabaseService,
    @Optional() private readonly duckDbHttpfs?: DuckDbHttpfsService,
    @Optional() private readonly s3Service?: S3Service,
  ) {}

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

  async resolveDatasetIdForDelivery(
    deliveryId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ datasetId: deliveries.datasetId })
      .from(deliveries)
      .where(eq(deliveries.id, deliveryId))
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

  async getVersionsWithMetadataByIds(
    versionIds: string[],
    tx?: TransactionContext,
  ): Promise<Map<string, DatasetVersionMetadataRow>> {
    const result = new Map<string, DatasetVersionMetadataRow>();
    if (versionIds.length === 0) return result;

    const uniqueIds = Array.from(new Set(versionIds));
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(datasetVersions)
      .where(inArray(datasetVersions.id, uniqueIds));

    for (const row of rows) {
      result.set(row.id, {
        id: row.id,
        datasetId: row.datasetId,
        versionNumber: row.versionNumber,
        parentVersionId: row.parentVersionId,
        schemaVersionId: row.schemaVersionId,
        operationType: row.operationType as DatasetVersionOperationType,
        sourceChangeRequestId: row.sourceChangeRequestId,
        sourceChangeSetId: row.sourceChangeSetId,
        sourceExecutionId: row.sourceExecutionId,
        transformationVersionId: row.transformationVersionId,
        s3Key: row.s3Key,
        contentHash: row.contentHash,
        recordCount: row.recordCount,
        status: row.status as DatasetVersionStatus,
        isOutdated: row.isOutdated,
        outdatedAt: row.outdatedAt ? row.outdatedAt.toISOString() : null,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
      });
    }

    return result;
  }

  async queryParquetRowsByS3Key(params: {
    s3Key: string;
    recordCount: number;
    schema: DatasetSchemaVersionDto;
    query: QueryVersionRowsRequestDto;
    page: number;
    limit: number;
  }): Promise<{
    columns: string[];
    rows: Array<Record<string, unknown>>;
    meta: OffsetPaginationMeta;
  }> {
    const s3Uri = `s3://${this.s3Service?.bucket ?? ''}/${params.s3Key}`;
    const built = buildVersionRowsQuerySql({
      parquetSourceSql: buildParquetSourceSql(s3Uri),
      schema: params.schema,
      query: params.query,
      page: params.page,
      limit: params.limit,
    });

    if (params.recordCount === 0) {
      return {
        columns: built.projectedColumns,
        rows: [],
        meta: {
          page: params.page,
          limit: params.limit,
          total: 0,
          totalPages: 0,
        },
      };
    }

    if (!this.duckDbHttpfs || !this.s3Service) {
      throw new AppError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_SERVER_ERROR,
        'DuckDB httpfs or S3 service is not available.',
      );
    }

    const { total, rawRows } = await this.duckDbHttpfs.withHttpfsConnection(
      async (conn) => {
        const countReader = await conn.runAndReadAll(built.countSql);
        const countRows = countReader.getRowObjectsJson() as Array<{ total?: string | number }>;
        const totalCount = Number(countRows[0]?.total ?? 0);

        if (totalCount === 0) {
          return { total: 0, rawRows: [] as Array<Record<string, unknown>> };
        }

        const dataReader = await conn.runAndReadAll(built.dataSql);
        const rows = dataReader.getRowObjectsJson() as Array<Record<string, unknown>>;
        return { total: totalCount, rawRows: rows };
      },
      { loadHttpfs: true },
    );

    const rows = normalizeDuckDbVersionRows(rawRows, params.schema, built.projectedColumns);

    return {
      columns: built.projectedColumns,
      rows,
      meta: {
        page: params.page,
        limit: params.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / params.limit),
      },
    };
  }
}
