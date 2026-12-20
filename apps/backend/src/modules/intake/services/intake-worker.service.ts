import { randomUUID } from 'crypto';
import * as path from 'path';
import {
  AuditActorType,
  DataBatchStatus,
  FileFormat,
  type IntakeJobPayload,
  SystemConfigKey,
  ValidationRunStatus,
  ValidationTargetType,
} from '@dmgw/shared';
import { Injectable } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { eq } from 'drizzle-orm';
import { JsonLoggerService } from '../../../core/common/json-logger.service';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  dataBatchProfiles,
  dataBatches,
  validationRuns,
} from '../../../core/infrastructure/database/schema/intake.schema';
import { DuckDbEphemeralFactory } from '../../../core/infrastructure/duckdb/duckdb.module';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { VersioningFacade } from '../../versioning/facades/versioning.facade';
import { CorruptFileError, loadBatchFileIntoDuckDb } from './intake-file-parser';
import {
  profileBatchInDuckDb,
  validateBatchInDuckDb,
  writeErrorReportCsv,
} from './intake-validator';

const SYSTEM_ACTOR_NAME = 'INTAKE_WORKER';

@Injectable()
export class IntakeWorkerService {
  constructor(
    private readonly database: DatabaseService,
    private readonly duckdbFactory: DuckDbEphemeralFactory,
    private readonly s3Service: S3Service,
    private readonly datasetFacade: DatasetFacade,
    private readonly versioningFacade: VersioningFacade,
    private readonly configFacade: ConfigFacade,
    private readonly auditFacade: AuditFacade,
    private readonly logger: JsonLoggerService,
  ) {}

  async processBatch(
    payload: IntakeJobPayload,
    meta: { jobId: string; attemptsMade: number; maxAttempts: number },
  ): Promise<{
    batchId: string;
    status: DataBatchStatus;
    errorCount: number;
    warningCount: number;
  }> {
    const existingRows = await this.database.db
      .select()
      .from(dataBatches)
      .where(eq(dataBatches.id, payload.batchId))
      .limit(1);
    const batch = existingRows[0];
    if (!batch) {
      throw new UnrecoverableError(`DataBatch ${payload.batchId} not found.`);
    }

    if (
      batch.status === DataBatchStatus.VALID ||
      batch.status === DataBatchStatus.INVALID ||
      batch.status === DataBatchStatus.FAILED
    ) {
      return {
        batchId: batch.id,
        status: batch.status as DataBatchStatus,
        errorCount: 0,
        warningCount: 0,
      };
    }

    await this.database.db
      .update(dataBatches)
      .set({ status: DataBatchStatus.PROFILING, updatedAt: new Date() })
      .where(eq(dataBatches.id, batch.id));

    let validationRunId: string | null = null;

    try {
      const schema = await this.datasetFacade.getSchemaVersionById(batch.schemaVersionId);
      if (!schema) {
        throw new CorruptFileError(`SchemaVersion ${batch.schemaVersionId} not found.`);
      }

      const maxRecordsCfg = await this.configFacade.getSystemConfigValue<number>(
        SystemConfigKey.DATASET_MAX_RECORDS,
      );
      const maxRecords =
        typeof maxRecordsCfg === 'number' && maxRecordsCfg > 0 ? maxRecordsCfg : 500_000;

      return await this.duckdbFactory.runWithEphemeralDb(
        meta.jobId,
        async ({ conn, jobDir }) => {
          const ext = batch.fileFormat === FileFormat.XLSX ? '.xlsx' : '.csv';
          const localFilePath = path.join(jobDir, `raw${ext}`);
          await this.s3Service.downloadToFile(batch.rawFileS3Key, localFilePath);

          const { fileHeaders, totalRecords } = await loadBatchFileIntoDuckDb(
            conn,
            localFilePath,
            batch.fileFormat as FileFormat,
            jobDir,
          );

          const profile = await profileBatchInDuckDb(
            conn,
            schema,
            fileHeaders,
            totalRecords,
          );

          const now = new Date();
          await this.database.withTransaction(async (tx) => {
            await tx.db
              .insert(dataBatchProfiles)
              .values({
                dataBatchId: batch.id,
                totalRecords: profile.totalRecords,
                duplicateBkCount: profile.duplicateBkCount,
                columnStats: profile.columnStats,
                profiledAt: now,
              })
              .onConflictDoUpdate({
                target: dataBatchProfiles.dataBatchId,
                set: {
                  totalRecords: profile.totalRecords,
                  duplicateBkCount: profile.duplicateBkCount,
                  columnStats: profile.columnStats,
                  profiledAt: now,
                },
              });

            await tx.db
              .update(dataBatches)
              .set({
                recordCount: totalRecords,
                status: DataBatchStatus.VALIDATING,
                updatedAt: now,
              })
              .where(eq(dataBatches.id, batch.id));

            const insertedRun = await tx.db
              .insert(validationRuns)
              .values({
                datasetId: batch.datasetId,
                schemaVersionId: batch.schemaVersionId,
                targetType: ValidationTargetType.DATA_BATCH,
                dataBatchId: batch.id,
                status: ValidationRunStatus.RUNNING,
                executedAt: now,
              })
              .returning({ id: validationRuns.id });
            validationRunId = insertedRun[0]!.id;
          });

          const validation = await validateBatchInDuckDb({
            conn,
            jobDir,
            projectId: payload.projectId,
            schema,
            fileHeaders,
            totalRecords,
            maxRecords,
            datasetFacade: this.datasetFacade,
            versioningFacade: this.versioningFacade,
            s3Service: this.s3Service,
          });

          const completedAt = new Date();

          if (validation.errorCount === 0) {
            await this.database.withTransaction(async (tx) => {
              if (validationRunId) {
                await tx.db
                  .update(validationRuns)
                  .set({
                    status: ValidationRunStatus.PASSED,
                    errorCount: 0,
                    errorSummary: validation.errorSummary,
                    completedAt,
                  })
                  .where(eq(validationRuns.id, validationRunId));
              }

              await tx.db
                .update(dataBatches)
                .set({ status: DataBatchStatus.VALID, updatedAt: completedAt })
                .where(eq(dataBatches.id, batch.id));

              await this.auditFacade.recordEvent(
                {
                  organizationId: payload.organizationId,
                  projectId: payload.projectId,
                  actorType: AuditActorType.SYSTEM,
                  actorId: null,
                  systemActorName: SYSTEM_ACTOR_NAME,
                  action: 'BATCH_VALIDATED',
                  resourceType: 'data_batch',
                  resourceId: batch.id,
                  afterValue: {
                    status: DataBatchStatus.VALID,
                    recordCount: totalRecords,
                    warningCount: validation.warningCount,
                    validationRunId,
                  },
                  correlationId: payload.correlationId ?? null,
                },
                tx,
              );
            });

            return {
              batchId: batch.id,
              status: DataBatchStatus.VALID,
              errorCount: 0,
              warningCount: validation.warningCount,
            };
          }

          const errorReportPath = path.join(jobDir, `batch-${batch.id}-errors.csv`);
          await writeErrorReportCsv(errorReportPath, validation.findings);
          const errorReportS3Key = `intake/${payload.projectId}/${payload.datasetId}/errors/batch-${batch.id}-${randomUUID()}.csv`;
          await this.s3Service.uploadFileFromPath(
            errorReportS3Key,
            errorReportPath,
            'text/csv; charset=utf-8',
          );

          await this.database.withTransaction(async (tx) => {
            if (validationRunId) {
              await tx.db
                .update(validationRuns)
                .set({
                  status: ValidationRunStatus.FAILED,
                  errorCount: validation.errorCount,
                  errorSummary: validation.errorSummary,
                  errorReportS3Key,
                  completedAt,
                })
                .where(eq(validationRuns.id, validationRunId));
            }

            await tx.db
              .update(dataBatches)
              .set({ status: DataBatchStatus.INVALID, updatedAt: completedAt })
              .where(eq(dataBatches.id, batch.id));

            await this.auditFacade.recordEvent(
              {
                organizationId: payload.organizationId,
                projectId: payload.projectId,
                actorType: AuditActorType.SYSTEM,
                actorId: null,
                systemActorName: SYSTEM_ACTOR_NAME,
                action: 'BATCH_REJECTED_INVALID',
                resourceType: 'data_batch',
                resourceId: batch.id,
                afterValue: {
                  status: DataBatchStatus.INVALID,
                  recordCount: totalRecords,
                  errorCount: validation.errorCount,
                  warningCount: validation.warningCount,
                  validationRunId,
                  errorReportS3Key,
                },
                correlationId: payload.correlationId ?? null,
              },
              tx,
            );
          });

          throw new UnrecoverableError(
            `DataBatch ${batch.id} failed validation with ${validation.errorCount} error(s).`,
          );
        },
      );
    } catch (err) {
      if (err instanceof UnrecoverableError) {
        throw err;
      }

      const reason = err instanceof Error ? err.message : 'Batch processing failed.';

      if (err instanceof CorruptFileError) {
        await this.markBatchFailed(batch.id, validationRunId, payload, reason);
        throw new UnrecoverableError(reason);
      }

      this.logger.error(
        JSON.stringify({
          event: 'INTAKE_WORKER_ERROR',
          batchId: batch.id,
          jobId: meta.jobId,
          attemptsMade: meta.attemptsMade,
          maxAttempts: meta.maxAttempts,
          error: reason,
        }),
        err instanceof Error ? err.stack : undefined,
        'IntakeWorkerService',
      );

      if (meta.attemptsMade + 1 >= meta.maxAttempts) {
        await this.markBatchFailed(batch.id, validationRunId, payload, reason);
      }

      throw err;
    }
  }

  private async markBatchFailed(
    batchId: string,
    validationRunId: string | null,
    payload: IntakeJobPayload,
    reason: string,
  ): Promise<void> {
    const completedAt = new Date();
    await this.database.withTransaction(async (tx) => {
      if (validationRunId) {
        await tx.db
          .update(validationRuns)
          .set({
            status: ValidationRunStatus.SYSTEM_ERROR,
            completedAt,
          })
          .where(eq(validationRuns.id, validationRunId));
      }

      await tx.db
        .update(dataBatches)
        .set({ status: DataBatchStatus.FAILED, updatedAt: completedAt })
        .where(eq(dataBatches.id, batchId));

      await this.auditFacade.recordEvent(
        {
          organizationId: payload.organizationId,
          projectId: payload.projectId,
          actorType: AuditActorType.SYSTEM,
          actorId: null,
          systemActorName: SYSTEM_ACTOR_NAME,
          action: 'BATCH_FAILED',
          resourceType: 'data_batch',
          resourceId: batchId,
          afterValue: {
            status: DataBatchStatus.FAILED,
            validationRunId,
          },
          reason,
          correlationId: payload.correlationId ?? null,
        },
        tx,
      );
    });
  }
}
