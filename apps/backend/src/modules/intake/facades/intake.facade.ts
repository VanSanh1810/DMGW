/**
 * Module ownership: intake (3 tables — Database Design §2)
 * Owned tables:
 *   - data_batches
 *   - data_batch_profiles
 *   - validation_runs
 *
 * STRICT FACADE BOUNDARY: Other modules MUST NOT import tables from intake.schema.ts directly.
 * All cross-module reads/writes go through IntakeFacade with optional TransactionContext.
 */
import {
  type ColumnProfileStatDto,
  type DataBatchDto,
  type DataBatchProfileDto,
  type DataBatchStatus,
  ErrorCode,
  type FileFormat,
  type ImportMode,
  type SourceScopeDto,
  type ValidationErrorSummaryDto,
  type ValidationRunDto,
  ValidationRunStatus,
  ValidationTargetType,
} from '@dmgw/shared';
import { type DuckDBConnection } from '@duckdb/node-api';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  dataBatchProfiles,
  dataBatches,
  validationRuns,
} from '../../../core/infrastructure/database/schema/intake.schema';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import {
  CorruptFileError,
  loadBatchFileIntoDuckDb as parseBatchFileIntoDuckDb,
} from '../services/intake-file-parser';
import {
  type ValidationFinding,
  validateBatchInDuckDb,
  writeErrorReportCsv,
} from '../services/intake-validator';

export { CorruptFileError, type ValidationFinding };

@Injectable()
export class IntakeFacade {
  constructor(
    readonly database: DatabaseService,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
  ) {}

  loadBatchFileIntoDuckDb(
    conn: DuckDBConnection,
    localFilePath: string,
    fileFormat: FileFormat,
    jobDir: string,
  ): Promise<{ fileHeaders: string[]; totalRecords: number }> {
    return parseBatchFileIntoDuckDb(conn, localFilePath, fileFormat, jobDir);
  }

  async resolveProjectIdForBatch(
    batchId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ datasetId: dataBatches.datasetId })
      .from(dataBatches)
      .where(eq(dataBatches.id, batchId))
      .limit(1);
    const datasetId = rows[0]?.datasetId;
    if (!datasetId) return null;
    return this.datasetFacade.resolveProjectIdForDataset(datasetId, tx);
  }

  async getBatchRawById(
    batchId: string,
    tx?: TransactionContext,
  ): Promise<typeof dataBatches.$inferSelect | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(dataBatches)
      .where(eq(dataBatches.id, batchId))
      .limit(1);
    return rows[0] ?? null;
  }

  async getBatchDtoById(
    batchId: string,
    tx?: TransactionContext,
  ): Promise<DataBatchDto | null> {
    const row = await this.getBatchRawById(batchId, tx);
    if (!row) return null;

    const [latestRunResult, profile, dataSource] = await Promise.all([
      this.getLatestValidationRunForBatch(batchId, tx),
      this.getProfileByBatchId(batchId, tx),
      this.datasetFacade.getDataSourceById(row.dataSourceId, tx),
    ]);

    return this.toBatchDto(row, {
      dataSourceName: dataSource?.name,
      latestValidationRun: latestRunResult?.run ?? null,
      profile,
    });
  }

  async getProfileByBatchId(
    batchId: string,
    tx?: TransactionContext,
  ): Promise<DataBatchProfileDto | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(dataBatchProfiles)
      .where(eq(dataBatchProfiles.dataBatchId, batchId))
      .limit(1);
    const row = rows[0];
    return row ? this.toProfileDto(row) : null;
  }

  async getLatestValidationRunForBatch(
    batchId: string,
    tx?: TransactionContext,
  ): Promise<{ run: ValidationRunDto; errorReportS3Key: string | null } | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(validationRuns)
      .where(eq(validationRuns.dataBatchId, batchId))
      .orderBy(desc(validationRuns.executedAt), desc(validationRuns.id))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      run: this.toValidationRunDto(row),
      errorReportS3Key: row.errorReportS3Key,
    };
  }

  async createChangeSetValidationRun(
    params: { datasetId: string; schemaVersionId: string; changeSetId: string },
    tx: TransactionContext,
  ): Promise<ValidationRunDto> {
    const [inserted] = await tx.db
      .insert(validationRuns)
      .values({
        datasetId: params.datasetId,
        schemaVersionId: params.schemaVersionId,
        targetType: ValidationTargetType.CHANGE_SET,
        dataBatchId: null,
        changeSetId: params.changeSetId,
        status: ValidationRunStatus.QUEUED,
        errorCount: 0,
      })
      .returning();

    if (!inserted) {
      throw new AppError(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.INTERNAL_SERVER_ERROR,
        'Failed to create change set validation run.',
      );
    }

    return this.toValidationRunDto(inserted);
  }

  async updateValidationRun(
    params: {
      validationRunId: string;
      status: ValidationRunStatus;
      errorCount?: number;
      errorSummary?: ValidationErrorSummaryDto | null;
      errorReportS3Key?: string | null;
      executedAt?: Date;
      completedAt?: Date | null;
    },
    tx?: TransactionContext,
  ): Promise<ValidationRunDto> {
    const db = this.database.executor(tx);
    const patch: Partial<typeof validationRuns.$inferInsert> = {
      status: params.status,
    };
    if (params.errorCount !== undefined) patch.errorCount = params.errorCount;
    if (params.errorSummary !== undefined) patch.errorSummary = params.errorSummary;
    if (params.errorReportS3Key !== undefined) patch.errorReportS3Key = params.errorReportS3Key;
    if (params.executedAt !== undefined) patch.executedAt = params.executedAt;
    if (params.completedAt !== undefined) patch.completedAt = params.completedAt;

    const [updated] = await db
      .update(validationRuns)
      .set(patch)
      .where(eq(validationRuns.id, params.validationRunId))
      .returning();

    if (!updated) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        `Validation run '${params.validationRunId}' not found.`,
      );
    }

    return this.toValidationRunDto(updated);
  }

  async getValidationRunById(
    validationRunId: string,
    tx?: TransactionContext,
  ): Promise<{ run: ValidationRunDto; errorReportS3Key: string | null } | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(validationRuns)
      .where(eq(validationRuns.id, validationRunId))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      run: this.toValidationRunDto(row),
      errorReportS3Key: row.errorReportS3Key,
    };
  }

  async getValidationRunsByIds(
    validationRunIds: string[],
    tx?: TransactionContext,
  ): Promise<Map<string, ValidationRunDto>> {
    const result = new Map<string, ValidationRunDto>();
    if (validationRunIds.length === 0) return result;

    const uniqueIds = Array.from(new Set(validationRunIds));
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(validationRuns)
      .where(inArray(validationRuns.id, uniqueIds));

    for (const row of rows) {
      result.set(row.id, this.toValidationRunDto(row));
    }

    return result;
  }

  async collectAndClearExpiredErrorReports(
    datasetIds: string[],
    cutoffDate: Date,
    tx: TransactionContext,
  ): Promise<string[]> {
    if (datasetIds.length === 0) return [];

    const uniqueDatasetIds = Array.from(new Set(datasetIds));
    const rows = await tx.db
      .select({
        id: validationRuns.id,
        errorReportS3Key: validationRuns.errorReportS3Key,
      })
      .from(validationRuns)
      .where(
        and(
          inArray(validationRuns.datasetId, uniqueDatasetIds),
          inArray(validationRuns.status, [
            ValidationRunStatus.PASSED,
            ValidationRunStatus.FAILED,
            ValidationRunStatus.SYSTEM_ERROR,
          ]),
          isNotNull(validationRuns.errorReportS3Key),
          sql`COALESCE(${validationRuns.completedAt}, ${validationRuns.executedAt}) < ${cutoffDate}`,
        ),
      );

    if (rows.length === 0) return [];

    await tx.db
      .update(validationRuns)
      .set({ errorReportS3Key: null })
      .where(
        inArray(
          validationRuns.id,
          rows.map((r) => r.id),
        ),
      );

    return Array.from(
      new Set(
        rows
          .map((r) => r.errorReportS3Key)
          .filter((k): k is string => Boolean(k)),
      ),
    );
  }

  validateDuckDbRawBatchTable(
    params: Parameters<typeof validateBatchInDuckDb>[0],
  ): ReturnType<typeof validateBatchInDuckDb> {
    return validateBatchInDuckDb(params);
  }

  writeValidationErrorReportCsv(
    filePath: string,
    findings: ValidationFinding[],
  ): Promise<void> {
    return writeErrorReportCsv(filePath, findings);
  }

  toBatchDto(
    row: typeof dataBatches.$inferSelect,
    extras?: {
      dataSourceName?: string;
      schemaVersionNumber?: number;
      latestValidationRun?: ValidationRunDto | null;
      profile?: DataBatchProfileDto | null;
    },
  ): DataBatchDto {
    const dto: DataBatchDto = {
      id: row.id,
      datasetId: row.datasetId,
      dataSourceId: row.dataSourceId,
      schemaVersionId: row.schemaVersionId,
      importMode: row.importMode as ImportMode,
      originalFileName: row.originalFileName,
      fileFormat: row.fileFormat as FileFormat,
      fileSizeBytes: row.fileSizeBytes,
      fileChecksum: row.fileChecksum,
      sourceScope: (row.sourceScope as SourceScopeDto | null) ?? null,
      recordCount: row.recordCount,
      status: row.status as DataBatchStatus,
      uploadedBy: row.uploadedBy,
      uploadedAt: row.uploadedAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
    if (extras?.dataSourceName !== undefined) {
      dto.dataSourceName = extras.dataSourceName;
    }
    if (extras?.schemaVersionNumber !== undefined) {
      dto.schemaVersionNumber = extras.schemaVersionNumber;
    }
    if (extras?.latestValidationRun !== undefined) {
      dto.latestValidationRun = extras.latestValidationRun;
    }
    if (extras?.profile !== undefined) {
      dto.profile = extras.profile;
    }
    return dto;
  }

  toProfileDto(row: typeof dataBatchProfiles.$inferSelect): DataBatchProfileDto {
    return {
      id: row.id,
      dataBatchId: row.dataBatchId,
      totalRecords: row.totalRecords,
      duplicateBkCount: row.duplicateBkCount,
      columnStats: row.columnStats as ColumnProfileStatDto[],
      profiledAt: row.profiledAt.toISOString(),
    };
  }

  toValidationRunDto(row: typeof validationRuns.$inferSelect): ValidationRunDto {
    return {
      id: row.id,
      datasetId: row.datasetId,
      schemaVersionId: row.schemaVersionId,
      targetType: row.targetType as ValidationTargetType,
      dataBatchId: row.dataBatchId,
      changeSetId: row.changeSetId,
      status: row.status as ValidationRunStatus,
      errorCount: row.errorCount,
      errorSummary: (row.errorSummary as ValidationErrorSummaryDto | null) ?? null,
      hasErrorReport: Boolean(row.errorReportS3Key),
      executedAt: row.executedAt.toISOString(),
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    };
  }
}
