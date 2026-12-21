import * as path from 'path';
import {
  ArtifactCleanupReason,
  AuditActorType,
  DeliveryStatus,
  type ExportDeliveryJobPayload,
  ExportFormat,
  SchemaFieldDataType,
  type SchemaFieldDefinitionDto,
} from '@dmgw/shared';
import { type DuckDBConnection } from '@duckdb/node-api';
import { Injectable } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { eq } from 'drizzle-orm';
import { JsonLoggerService } from '../../../core/common/json-logger.service';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  deliveries,
  deliveryArtifacts,
} from '../../../core/infrastructure/database/schema/versioning.schema';
import { DuckDbEphemeralFactory } from '../../../core/infrastructure/duckdb/duckdb.module';
import { ArtifactCleanupService } from '../../../core/infrastructure/s3/artifact-cleanup.service';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import { VersioningFacade } from '../facades/versioning.facade';
import {
  type DeliveryFileMetadata,
  type ExportSchemaSpec,
  buildSafeExportFileName,
  writeCsvExportFile,
  writeXlsxExportFile,
} from './export-file-writer.helper';
import {
  buildParquetSourceSql,
  normalizeDuckDbVersionRows,
  quoteSqlIdent,
} from './versioning-query.helper';

const EXPORT_BATCH_SIZE = 5_000;
const SYSTEM_ACTOR_NAME = 'export-worker';

@Injectable()
export class ExportWorkerService {
  constructor(
    private readonly database: DatabaseService,
    private readonly duckdbFactory: DuckDbEphemeralFactory,
    private readonly s3Service: S3Service,
    private readonly artifactCleanupService: ArtifactCleanupService,
    private readonly versioningFacade: VersioningFacade,
    private readonly datasetFacade: DatasetFacade,
    private readonly iamFacade: IamFacade,
    private readonly auditFacade: AuditFacade,
    private readonly logger: JsonLoggerService,
  ) {}

  async processExport(
    payload: ExportDeliveryJobPayload,
    meta: { jobId: string; attemptsMade: number; maxAttempts: number },
  ): Promise<{
    deliveryId: string;
    status: DeliveryStatus;
    artifactId: string | null;
    recordCount: number;
  }> {
    const existingRows = await this.database.db
      .select()
      .from(deliveries)
      .where(eq(deliveries.id, payload.deliveryId))
      .limit(1);
    const delivery = existingRows[0];
    if (!delivery) {
      throw new UnrecoverableError(`Delivery ${payload.deliveryId} not found.`);
    }

    if (
      delivery.status === DeliveryStatus.COMPLETED ||
      delivery.status === DeliveryStatus.FAILED
    ) {
      return {
        deliveryId: delivery.id,
        status: delivery.status as DeliveryStatus,
        artifactId: null,
        recordCount: 0,
      };
    }

    await this.database.db
      .update(deliveries)
      .set({ status: DeliveryStatus.RUNNING, updatedAt: new Date() })
      .where(eq(deliveries.id, delivery.id));

    try {
      const [versionMap, dataset, actor] = await Promise.all([
        this.versioningFacade.getVersionsWithMetadataByIds([payload.datasetVersionId]),
        this.datasetFacade.getDatasetById(payload.datasetId),
        this.iamFacade.getUserById(payload.exportedBy),
      ]);
      const version = versionMap.get(payload.datasetVersionId);
      const schema = version
        ? await this.datasetFacade.getSchemaVersionById(version.schemaVersionId)
        : null;

      if (!version || !dataset || !schema) {
        throw new UnrecoverableError(
          `Missing export prerequisites for delivery ${delivery.id}: ` +
            `version=${Boolean(version)}, dataset=${Boolean(dataset)}, schema=${Boolean(schema)}.`,
        );
      }

      return await this.duckdbFactory.runWithEphemeralDb(meta.jobId, async ({ conn, jobDir }) => {
        const localParquetPath = path.join(jobDir, 'source.parquet');
        await this.s3Service.downloadToFile(version.s3Key, localParquetPath);

        const rowBatches = this.streamParquetBatches(
          conn,
          localParquetPath,
          schema,
          version.recordCount,
        );

        const fileName = buildSafeExportFileName(
          dataset.code,
          version.versionNumber,
          delivery.id,
          payload.exportFormat,
        );
        const localExportPath = path.join(jobDir, fileName);

        const metadata: DeliveryFileMetadata = {
          deliveryId: delivery.id,
          datasetId: dataset.id,
          datasetCode: dataset.code,
          datasetName: dataset.name,
          datasetVersionId: version.id,
          versionNumber: version.versionNumber,
          versionStatus: version.status,
          versionContentHash: version.contentHash,
          schemaVersionId: version.schemaVersionId,
          exportFormat: payload.exportFormat,
          recordCount: version.recordCount,
          exportedBy: payload.exportedBy,
          ...(actor?.email ? { exportedByEmail: actor.email } : {}),
          exportedAt: delivery.exportedAt.toISOString(),
        };

        const { recordCount } =
          payload.exportFormat === ExportFormat.XLSX
            ? await writeXlsxExportFile(localExportPath, schema, metadata, rowBatches)
            : await writeCsvExportFile(localExportPath, schema, rowBatches);

        const contentType =
          payload.exportFormat === ExportFormat.XLSX
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'text/csv; charset=utf-8';
        const s3Key = `projects/${payload.projectId}/datasets/${payload.datasetId}/exports/delivery_${delivery.id}/${fileName}`;

        const upload = await this.s3Service.uploadFileFromPath(s3Key, localExportPath, contentType);
        const uploadedS3Key = s3Key;

        let artifactId: string;
        try {
          artifactId = await this.database.withTransaction(async (tx) => {
            const [inserted] = await tx.db
              .insert(deliveryArtifacts)
              .values({
                deliveryId: delivery.id,
                fileName,
                s3Key,
                fileSizeBytes: String(upload.sizeBytes),
                fileChecksum: upload.checksumSha256,
                recordCount,
              })
              .returning({ id: deliveryArtifacts.id });

            if (!inserted) {
              throw new Error(`Failed to persist delivery_artifacts for delivery ${delivery.id}.`);
            }

            const completedAt = new Date();
            await tx.db
              .update(deliveries)
              .set({
                status: DeliveryStatus.COMPLETED,
                errorSummary: null,
                completedAt,
                updatedAt: completedAt,
              })
              .where(eq(deliveries.id, delivery.id));

            await this.auditFacade.recordEvent(
              {
                organizationId: payload.organizationId,
                projectId: payload.projectId,
                actorType: AuditActorType.SYSTEM,
                systemActorName: SYSTEM_ACTOR_NAME,
                action: 'DATASET_EXPORTED',
                resourceType: 'delivery',
                resourceId: delivery.id,
                afterValue: {
                  status: DeliveryStatus.COMPLETED,
                  artifactId: inserted.id,
                  fileName,
                  fileChecksum: upload.checksumSha256,
                  fileSizeBytes: String(upload.sizeBytes),
                  recordCount,
                  datasetVersionId: version.id,
                  exportFormat: payload.exportFormat,
                },
                correlationId: payload.correlationId ?? null,
              },
              tx,
            );

            return inserted.id;
          });
        } catch (dbErr) {
          try {
            await this.s3Service.deleteObject(uploadedS3Key);
          } catch (deleteErr) {
            const deleteErrMsg =
              deleteErr instanceof Error ? deleteErr.message : String(deleteErr);
            await this.artifactCleanupService.recordPendingCleanup({
              s3Key: uploadedS3Key,
              reasonType: ArtifactCleanupReason.APPLY_FAILED,
              lastError: `EXPORT_COMMIT_FAILED: ${deleteErrMsg}`,
            });
          }
          throw dbErr;
        }

        return {
          deliveryId: delivery.id,
          status: DeliveryStatus.COMPLETED,
          artifactId,
          recordCount,
        };
      });
    } catch (err) {
      const isUnrecoverable = err instanceof UnrecoverableError;
      const isFinalAttempt = isUnrecoverable || meta.attemptsMade + 1 >= meta.maxAttempts;
      const reason = err instanceof Error ? err.message : String(err);

      if (isFinalAttempt) {
        const completedAt = new Date();
        await this.database.withTransaction(async (tx) => {
          await tx.db
            .update(deliveries)
            .set({
              status: DeliveryStatus.FAILED,
              errorSummary: reason.slice(0, 2000),
              completedAt,
              updatedAt: completedAt,
            })
            .where(eq(deliveries.id, delivery.id));

          await this.auditFacade.recordEvent(
            {
              organizationId: payload.organizationId,
              projectId: payload.projectId,
              actorType: AuditActorType.SYSTEM,
              systemActorName: SYSTEM_ACTOR_NAME,
              action: 'EXPORT_FAILED',
              resourceType: 'delivery',
              resourceId: delivery.id,
              afterValue: {
                status: DeliveryStatus.FAILED,
                datasetVersionId: payload.datasetVersionId,
                exportFormat: payload.exportFormat,
              },
              reason: reason.slice(0, 2000),
              correlationId: payload.correlationId ?? null,
            },
            tx,
          );
        });
      } else {
        this.logger.warn(
          JSON.stringify({
            event: 'EXPORT_ATTEMPT_FAILED_WILL_RETRY',
            deliveryId: delivery.id,
            attempt: meta.attemptsMade + 1,
            maxAttempts: meta.maxAttempts,
            message: reason,
          }),
          'ExportWorkerService',
        );
      }

      throw err;
    }
  }

  private async *streamParquetBatches(
    conn: DuckDBConnection,
    localParquetPath: string,
    schema: ExportSchemaSpec,
    recordCount: number,
  ): AsyncIterable<Array<Record<string, unknown>>> {
    if (recordCount === 0) {
      return;
    }

    const projectedColumns = schema.fieldsDefinition.map((f) => f.name);
    const selectSql = projectedColumns.map((c) => quoteSqlIdent(c)).join(', ');
    const fieldMap = new Map<string, SchemaFieldDefinitionDto>(
      schema.fieldsDefinition.map((f) => [f.name, f]),
    );

    const orderParts: string[] = [];
    for (const bkCol of schema.businessKeyColumns) {
      const field = fieldMap.get(bkCol);
      if (field && field.dataType !== SchemaFieldDataType.JSON) {
        orderParts.push(`${quoteSqlIdent(field.name)} ASC`);
      }
    }
    const orderBySql = orderParts.length > 0 ? ` ORDER BY ${orderParts.join(', ')}` : '';
    const parquetSourceSql = buildParquetSourceSql(localParquetPath.replace(/\\/g, '/'));

    let offset = 0;
    while (true) {
      const sqlText = `SELECT ${selectSql} FROM ${parquetSourceSql}${orderBySql} LIMIT ${EXPORT_BATCH_SIZE} OFFSET ${offset};`;
      const reader = await conn.runAndReadAll(sqlText);
      const rawRows = reader.getRowObjectsJson() as Array<Record<string, unknown>>;
      if (rawRows.length === 0) {
        break;
      }

      yield normalizeDuckDbVersionRows(rawRows, schema, projectedColumns);

      if (rawRows.length < EXPORT_BATCH_SIZE) {
        break;
      }
      offset += EXPORT_BATCH_SIZE;
    }
  }
}
