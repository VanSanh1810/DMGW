import { randomUUID } from 'crypto';
import { type Readable } from 'stream';
import {
  AuditActorType,
  DatasetVersionStatus,
  type DeliveryArtifactDto,
  type DeliveryDetailDto,
  type DeliveryDto,
  DeliveryStatus,
  EXPORT_DELIVERY_JOB,
  ErrorCode,
  type ExportAcceptedResponseDto,
  type ExportDeliveryJobPayload,
  ExportFormat,
  type OffsetPaginationMeta,
  SystemConfigKey,
  type UserSummaryDto,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { type SQL, and, desc, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  deliveries,
  deliveryArtifacts,
} from '../../../core/infrastructure/database/schema/versioning.schema';
import { IdempotencyService } from '../../../core/infrastructure/idempotency/idempotency.module';
import { QueueProducerService } from '../../../core/infrastructure/queue/queue.module';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import { type CreateExportBodyInput, type ListExportsQueryInput } from '../dto/export.dto';
import {
  type DatasetVersionMetadataRow,
  VersioningFacade,
} from '../facades/versioning.facade';

type DeliveryRow = typeof deliveries.$inferSelect;
type DeliveryArtifactRow = typeof deliveryArtifacts.$inferSelect;

export interface PrepareDownloadResult {
  stream: Readable;
  delivery: DeliveryRow;
  artifact: DeliveryArtifactRow;
  safeFileName: string;
  contentType: string;
}

@Injectable()
export class ExportService {
  constructor(
    private readonly database: DatabaseService,
    private readonly s3Service: S3Service,
    private readonly queueProducer: QueueProducerService,
    private readonly idempotencyService: IdempotencyService,
    private readonly auditFacade: AuditFacade,
    private readonly versioningFacade: VersioningFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
    @Inject(forwardRef(() => ConfigFacade))
    private readonly configFacade: ConfigFacade,
    @Inject(forwardRef(() => IamFacade))
    private readonly iamFacade: IamFacade,
  ) {}

  async createExport(params: {
    datasetId: string;
    body: CreateExportBodyInput;
    actorId: string;
    correlationId?: string;
    idempotencyRecordId?: string;
  }): Promise<ExportAcceptedResponseDto> {
    const { datasetId, body, actorId, correlationId, idempotencyRecordId } = params;

    const dataset = await this.datasetFacade.getDatasetById(datasetId);
    if (!dataset) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
    }

    const [project, version] = await Promise.all([
      this.workspaceFacade.getProjectById(dataset.projectId),
      this.versioningFacade.getVersionById(body.datasetVersionId),
    ]);

    if (!project) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
    }
    if (!version) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Dataset version not found.',
      );
    }

    if (version.datasetId !== datasetId) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Dataset version does not belong to the target dataset.',
      );
    }

    if (
      version.status !== DatasetVersionStatus.PUBLISHED &&
      version.status !== DatasetVersionStatus.SUPERSEDED
    ) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        `Dataset version status '${version.status}' cannot be exported. Only PUBLISHED or SUPERSEDED versions can be exported.`,
      );
    }

    const [versionMetaMap, schemaMap, userMap] = await Promise.all([
      this.versioningFacade.getVersionsWithMetadataByIds([version.id]),
      this.datasetFacade.getSchemaVersionSummariesByIds([version.schemaVersionId]),
      this.iamFacade.getUsersByIds([actorId]),
    ]);

    const versionMeta = versionMetaMap.get(version.id);
    const schemaVersionNumber = schemaMap.get(version.schemaVersionId)?.versionNumber;
    const actor = userMap.get(actorId);
    const jobId = `export-${randomUUID()}`;

    const accepted = await this.database.withTransaction(async (tx) => {
      const [inserted] = await tx.db
        .insert(deliveries)
        .values({
          datasetId,
          datasetVersionId: version.id,
          exportFormat: body.exportFormat,
          status: DeliveryStatus.QUEUED,
          bullmqJobId: jobId,
          exportedBy: actorId,
        })
        .returning();

      if (!inserted) {
        throw new AppError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          ErrorCode.INTERNAL_SERVER_ERROR,
          'Failed to create export delivery.',
        );
      }

      const delivery = this.toDeliveryDto({
        row: inserted,
        artifacts: [],
        datasetCode: dataset.code,
        datasetName: dataset.name,
        versionMeta,
        schemaVersionNumber,
        actor,
      });

      const response: ExportAcceptedResponseDto = {
        jobId,
        resourceId: inserted.id,
        status: 'QUEUED',
        delivery,
      };

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorType: AuditActorType.USER,
          actorId,
          action: 'EXPORT_REQUESTED',
          resourceType: 'delivery',
          resourceId: inserted.id,
          afterValue: {
            datasetId,
            datasetVersionId: version.id,
            exportFormat: body.exportFormat,
            status: DeliveryStatus.QUEUED,
          },
          reason: body.reason ?? null,
          correlationId: correlationId ?? null,
        },
        tx,
      );

      if (idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          idempotencyRecordId,
          HttpStatus.ACCEPTED,
          { data: response },
          tx,
        );
      }

      return response;
    });

    await this.queueProducer.enqueueDataHeavy<ExportDeliveryJobPayload>(
      EXPORT_DELIVERY_JOB,
      {
        deliveryId: accepted.delivery.id,
        datasetId,
        datasetVersionId: version.id,
        projectId: project.id,
        organizationId: project.organizationId,
        exportFormat: body.exportFormat,
        exportedBy: actorId,
        correlationId: correlationId ?? null,
      },
      {
        jobId,
        attempts: 3,
        backoff: { type: 'custom' },
      },
    );

    return accepted;
  }

  async listExports(
    datasetId: string,
    query: ListExportsQueryInput,
  ): Promise<{ data: DeliveryDto[]; meta: OffsetPaginationMeta }> {
    const [dataset, defaultLimitRaw, maxLimitRaw] = await Promise.all([
      this.datasetFacade.getDatasetById(datasetId),
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DEFAULT_LIMIT),
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_MAX_LIMIT),
    ]);

    if (!dataset) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
    }

    const defaultLimit =
      typeof defaultLimitRaw === 'number' && defaultLimitRaw > 0 ? defaultLimitRaw : 20;
    const maxLimit = typeof maxLimitRaw === 'number' && maxLimitRaw > 0 ? maxLimitRaw : 100;
    const page = query.page;
    const limit = query.limit ?? defaultLimit;

    if (limit > maxLimit) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `limit must not exceed ${maxLimit}.`,
      );
    }

    const conditions: SQL[] = [eq(deliveries.datasetId, datasetId)];
    if (query.status !== undefined) {
      conditions.push(eq(deliveries.status, query.status));
    }
    const effectiveFormat = query.exportFormat ?? query.format;
    if (effectiveFormat !== undefined) {
      conditions.push(eq(deliveries.exportFormat, effectiveFormat));
    }
    if (query.datasetVersionId !== undefined) {
      conditions.push(eq(deliveries.datasetVersionId, query.datasetVersionId));
    }

    const whereClause = and(...conditions)!;
    const offset = (page - 1) * limit;

    const [countRows, rows] = await Promise.all([
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(deliveries)
        .where(whereClause),
      this.database.db
        .select()
        .from(deliveries)
        .where(whereClause)
        .orderBy(desc(deliveries.exportedAt), desc(deliveries.id))
        .limit(limit)
        .offset(offset),
    ]);

    const total = countRows[0]?.count ?? 0;

    if (rows.length === 0) {
      return {
        data: [],
        meta: {
          page,
          limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / limit),
        },
      };
    }

    const deliveryIds = rows.map((r) => r.id);
    const [artifactRows, versionMap, userMap] = await Promise.all([
      this.database.db
        .select()
        .from(deliveryArtifacts)
        .where(inArray(deliveryArtifacts.deliveryId, deliveryIds))
        .orderBy(desc(deliveryArtifacts.createdAt), desc(deliveryArtifacts.id)),
      this.versioningFacade.getVersionsWithMetadataByIds(rows.map((r) => r.datasetVersionId)),
      this.iamFacade.getUsersByIds(rows.map((r) => r.exportedBy)),
    ]);

    const schemaIds = Array.from(versionMap.values()).map((v) => v.schemaVersionId);
    const schemaMap = await this.datasetFacade.getSchemaVersionSummariesByIds(schemaIds);

    const artifactsByDelivery = new Map<string, DeliveryArtifactDto[]>();
    for (const art of artifactRows) {
      const list = artifactsByDelivery.get(art.deliveryId) ?? [];
      list.push(this.toArtifactDto(art));
      artifactsByDelivery.set(art.deliveryId, list);
    }

    const data = rows.map((row) => {
      const versionMeta = versionMap.get(row.datasetVersionId);
      const schemaVersionNumber = versionMeta
        ? schemaMap.get(versionMeta.schemaVersionId)?.versionNumber
        : undefined;
      return this.toDeliveryDto({
        row,
        artifacts: artifactsByDelivery.get(row.id) ?? [],
        datasetCode: dataset.code,
        datasetName: dataset.name,
        versionMeta,
        schemaVersionNumber,
        actor: userMap.get(row.exportedBy),
      });
    });

    return {
      data,
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async getDeliveryDetail(deliveryId: string): Promise<DeliveryDetailDto> {
    const row = await this.getDeliveryRowOrThrow(deliveryId);

    const [dataset, versionMap, userMap, artifactRows] = await Promise.all([
      this.datasetFacade.getDatasetById(row.datasetId),
      this.versioningFacade.getVersionsWithMetadataByIds([row.datasetVersionId]),
      this.iamFacade.getUsersByIds([row.exportedBy]),
      this.database.db
        .select()
        .from(deliveryArtifacts)
        .where(eq(deliveryArtifacts.deliveryId, row.id))
        .orderBy(desc(deliveryArtifacts.createdAt), desc(deliveryArtifacts.id)),
    ]);

    const versionMeta = versionMap.get(row.datasetVersionId);
    const schemaMap = versionMeta
      ? await this.datasetFacade.getSchemaVersionSummariesByIds([versionMeta.schemaVersionId])
      : new Map();
    const schemaVersionNumber = versionMeta
      ? schemaMap.get(versionMeta.schemaVersionId)?.versionNumber
      : undefined;

    const baseDto = this.toDeliveryDto({
      row,
      artifacts: artifactRows.map((a) => this.toArtifactDto(a)),
      datasetCode: dataset?.code,
      datasetName: dataset?.name,
      versionMeta,
      schemaVersionNumber,
      actor: userMap.get(row.exportedBy),
    });

    return {
      ...baseDto,
      projectId: dataset?.projectId,
    };
  }

  async prepareDownload(params: {
    deliveryId: string;
    actorId: string;
    correlationId?: string;
  }): Promise<PrepareDownloadResult> {
    const delivery = await this.getDeliveryRowOrThrow(params.deliveryId);

    if (delivery.status !== DeliveryStatus.COMPLETED) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Export delivery is not completed.',
      );
    }

    const artifactRows = await this.database.db
      .select()
      .from(deliveryArtifacts)
      .where(eq(deliveryArtifacts.deliveryId, delivery.id))
      .orderBy(desc(deliveryArtifacts.createdAt), desc(deliveryArtifacts.id))
      .limit(1);

    const artifact = artifactRows[0];
    if (!artifact) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Delivery artifact not found.',
      );
    }

    const dataset = await this.datasetFacade.getDatasetById(delivery.datasetId);
    if (!dataset) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
    }

    const project = await this.workspaceFacade.getProjectById(dataset.projectId);
    if (!project) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
    }

    const stream = await this.s3Service.downloadStream(artifact.s3Key);

    await this.auditFacade.recordEvent({
      organizationId: project.organizationId,
      projectId: project.id,
      actorType: AuditActorType.USER,
      actorId: params.actorId,
      action: 'EXPORT_DOWNLOADED',
      resourceType: 'delivery',
      resourceId: delivery.id,
      afterValue: {
        artifactId: artifact.id,
        fileName: artifact.fileName,
        exportFormat: delivery.exportFormat,
        fileChecksum: artifact.fileChecksum,
      },
      correlationId: params.correlationId ?? null,
    });

    const safeFileName = artifact.fileName.replace(/[\r\n"/\\]+/g, '') || 'export';
    const contentType =
      delivery.exportFormat === ExportFormat.XLSX
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'text/csv; charset=utf-8';

    return {
      stream,
      delivery,
      artifact,
      safeFileName,
      contentType,
    };
  }

  private async getDeliveryRowOrThrow(deliveryId: string): Promise<DeliveryRow> {
    const rows = await this.database.db
      .select()
      .from(deliveries)
      .where(eq(deliveries.id, deliveryId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Export delivery not found.',
      );
    }
    return row;
  }

  private toArtifactDto(row: DeliveryArtifactRow): DeliveryArtifactDto {
    return {
      id: row.id,
      deliveryId: row.deliveryId,
      fileName: row.fileName,
      fileSizeBytes: row.fileSizeBytes,
      fileChecksum: row.fileChecksum,
      recordCount: row.recordCount,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private toDeliveryDto(params: {
    row: DeliveryRow;
    artifacts: DeliveryArtifactDto[];
    datasetCode?: string;
    datasetName?: string;
    versionMeta?: DatasetVersionMetadataRow;
    schemaVersionNumber?: number;
    actor?: UserSummaryDto;
  }): DeliveryDto {
    const { row, artifacts, datasetCode, datasetName, versionMeta, schemaVersionNumber, actor } =
      params;

    return {
      id: row.id,
      datasetId: row.datasetId,
      datasetCode,
      datasetName,
      datasetVersionId: row.datasetVersionId,
      versionNumber: versionMeta?.versionNumber,
      versionStatus: versionMeta?.status,
      versionContentHash: versionMeta?.contentHash,
      isOutdated: versionMeta?.isOutdated,
      schemaVersionId: versionMeta?.schemaVersionId,
      schemaVersionNumber,
      exportFormat: row.exportFormat as ExportFormat,
      status: row.status as DeliveryStatus,
      bullmqJobId: row.bullmqJobId,
      errorSummary: row.errorSummary,
      exportedBy: row.exportedBy,
      exportedByName: actor?.fullName,
      exportedByEmail: actor?.email,
      exportedAt: row.exportedAt.toISOString(),
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
      artifacts,
    };
  }
}
