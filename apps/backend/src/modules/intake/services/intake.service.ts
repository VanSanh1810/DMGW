import { createHash, randomUUID } from 'crypto';
import { createReadStream } from 'fs';
import * as path from 'path';
import { type Readable } from 'stream';
import {
  AuditActorType,
  type DataBatchDto,
  type DataBatchProfileDto,
  DataBatchStatus,
  DataSourceStatus,
  DatasetStatus,
  ErrorCode,
  FileFormat,
  INTAKE_PROCESS_BATCH_JOB,
  type ImportAcceptedResponseDto,
  ImportMode,
  type IntakeJobPayload,
  type SourceScopeDto,
  SystemConfigKey,
  type ValidationRunDto,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { type SQL, and, desc, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  dataBatches,
  validationRuns,
} from '../../../core/infrastructure/database/schema/intake.schema';
import { IdempotencyService } from '../../../core/infrastructure/idempotency/idempotency.module';
import { QueueProducerService } from '../../../core/infrastructure/queue/queue.module';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import { sourceScopeSchema, uploadImportBodySchema } from '../dto/intake.dto';
import { IntakeFacade } from '../facades/intake.facade';

@Injectable()
export class IntakeService {
  constructor(
    private readonly database: DatabaseService,
    private readonly intakeFacade: IntakeFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    private readonly configFacade: ConfigFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
    private readonly auditFacade: AuditFacade,
    private readonly s3Service: S3Service,
    private readonly idempotencyService: IdempotencyService,
    private readonly queueProducer: QueueProducerService,
  ) {}

  async uploadImport(params: {
    datasetId: string;
    file?: Express.Multer.File;
    rawBody: unknown;
    idempotencyKey?: string;
    actorId: string;
    endpoint: string;
    correlationId?: string | null;
  }): Promise<{ status: number; body: unknown }> {
    if (!params.idempotencyKey || params.idempotencyKey.length > 128) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Idempotency-Key header is required and must be at most 128 characters.',
      );
    }

    const file = params.file;
    if (!file) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Upload file is required.',
      );
    }

    const ext = path.extname(file.originalname).toLowerCase();
    let fileFormat: FileFormat;
    if (ext === '.xlsx') {
      fileFormat = FileFormat.XLSX;
    } else if (ext === '.csv') {
      fileFormat = FileFormat.CSV;
    } else {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.INVALID_FILE_FORMAT,
        'Only .xlsx and .csv files are supported.',
      );
    }

    const bodyResult = uploadImportBodySchema.safeParse(params.rawBody);
    if (!bodyResult.success) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid import request body.',
        { issues: bodyResult.error.issues },
      );
    }
    const { dataSourceId, importMode, sourceScope: rawSourceScope } = bodyResult.data;

    let sourceScope: SourceScopeDto | null = null;
    if (rawSourceScope !== undefined && rawSourceScope.trim() !== '') {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawSourceScope);
      } catch {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'sourceScope must be valid JSON.',
        );
      }
      const scopeResult = sourceScopeSchema.safeParse(parsedJson);
      if (!scopeResult.success) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Invalid sourceScope payload.',
          { issues: scopeResult.error.issues },
        );
      }
      sourceScope = scopeResult.data;
    }

    if (importMode === ImportMode.DELTA_IMPORT && sourceScope !== null) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'sourceScope must be null when importMode is DELTA_IMPORT.',
      );
    }

    const dataset = await this.datasetFacade.getDatasetById(params.datasetId);
    if (!dataset) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Dataset not found.',
      );
    }
    if (dataset.status !== DatasetStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Dataset must be ACTIVE to accept imports.',
      );
    }

    const activeSchema = await this.datasetFacade.getActiveSchemaVersion(params.datasetId);
    if (!activeSchema) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.SCHEMA_MISMATCH,
        'Dataset does not have an active schema version.',
      );
    }

    if (sourceScope?.mode === 'FILTER') {
      const schemaFields = new Set(activeSchema.fieldsDefinition.map((f) => f.name));
      for (const condition of sourceScope.conditions) {
        if (!schemaFields.has(condition.field)) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            `Filter field '${condition.field}' does not exist in active schema.`,
          );
        }
      }
    }

    const dataSource = await this.datasetFacade.getDataSourceById(dataSourceId);
    if (!dataSource || dataSource.projectId !== dataset.projectId) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Data source not found.',
      );
    }
    if (dataSource.status !== DataSourceStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Data source must be ACTIVE to accept imports.',
      );
    }

    const configKey =
      fileFormat === FileFormat.XLSX
        ? SystemConfigKey.UPLOAD_MAX_XLSX_SIZE_MB
        : SystemConfigKey.UPLOAD_MAX_CSV_SIZE_MB;
    const configuredMaxMb = await this.configFacade.getEffectiveProjectConfigValue<number>(
      dataset.projectId,
      configKey,
    );
    const maxMb =
      typeof configuredMaxMb === 'number' && configuredMaxMb > 0
        ? configuredMaxMb
        : fileFormat === FileFormat.XLSX
          ? 50
          : 100;
    const maxBytes = maxMb * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.FILE_SIZE_EXCEEDED,
        `File size exceeds maximum allowed ${maxMb} MB for ${fileFormat}.`,
        {
          fileSizeBytes: file.size,
          maxBytes,
          maxMb,
          fileFormat,
        },
      );
    }

    const fileChecksum = await this.computeSha256(file.path);

    const idem = await this.idempotencyService.begin({
      idempotencyKey: params.idempotencyKey,
      actorId: params.actorId,
      method: 'POST',
      endpoint: params.endpoint,
      payload: {
        datasetId: params.datasetId,
        dataSourceId,
        importMode,
        sourceScope,
        originalFileName: file.originalname,
        fileSizeBytes: file.size,
        fileChecksum,
      },
    });

    if (idem.kind === 'REPLAY') {
      return { status: idem.responseStatus, body: idem.responseBody };
    }

    const project = await this.workspaceFacade.getProjectById(dataset.projectId);
    const organizationId = project?.organizationId ?? null;
    const rawFileS3Key = `intake/${dataset.projectId}/${params.datasetId}/${randomUUID()}${ext}`;
    const contentType =
      fileFormat === FileFormat.XLSX
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : 'text/csv';

    let s3Uploaded = false;
    let txResult: { batchId: string; jobId: string; responseDto: ImportAcceptedResponseDto };

    try {
      await this.s3Service.uploadFileFromPath(rawFileS3Key, file.path, contentType, {
        checksumSha256: fileChecksum,
        sizeBytes: file.size,
      });
      s3Uploaded = true;

      txResult = await this.database.withTransaction(async (tx) => {
        const insertedRows = await tx.db
          .insert(dataBatches)
          .values({
            datasetId: params.datasetId,
            dataSourceId,
            schemaVersionId: activeSchema.id,
            importMode,
            originalFileName: file.originalname,
            fileFormat,
            fileSizeBytes: String(file.size),
            fileChecksum,
            rawFileS3Key,
            sourceScope,
            status: DataBatchStatus.UPLOADED,
            uploadedBy: params.actorId,
          })
          .returning();

        const inserted = insertedRows[0]!;
        const jobId = `intake-batch-${inserted.id}`;
        const batch = this.intakeFacade.toBatchDto(inserted, {
          dataSourceName: dataSource.name,
          schemaVersionNumber: activeSchema.versionNumber,
        });
        const responseDto: ImportAcceptedResponseDto = {
          jobId,
          resourceId: inserted.id,
          status: 'QUEUED',
          batch,
        };

        await this.auditFacade.recordEvent(
          {
            organizationId,
            projectId: dataset.projectId,
            actorType: AuditActorType.USER,
            actorId: params.actorId,
            action: 'BATCH_UPLOADED',
            resourceType: 'data_batch',
            resourceId: inserted.id,
            afterValue: {
              datasetId: params.datasetId,
              dataSourceId,
              importMode,
              fileFormat,
              fileSizeBytes: file.size,
              fileChecksum,
            },
            correlationId: params.correlationId ?? null,
          },
          tx,
        );

        await this.idempotencyService.markCompleted(
          idem.recordId,
          HttpStatus.ACCEPTED,
          { data: responseDto },
          tx,
        );

        return { batchId: inserted.id, jobId, responseDto };
      });
    } catch (err) {
      await this.idempotencyService.releaseInProgress(idem.recordId).catch(() => undefined);
      if (s3Uploaded) {
        await this.s3Service.deleteObject(rawFileS3Key).catch(() => undefined);
      }
      throw err;
    }

    const jobPayload: IntakeJobPayload = {
      batchId: txResult.batchId,
      datasetId: params.datasetId,
      projectId: dataset.projectId,
      organizationId: organizationId ?? '',
      correlationId: params.correlationId ?? null,
    };

    await this.queueProducer.enqueueDataHeavy(INTAKE_PROCESS_BATCH_JOB, jobPayload, {
      jobId: txResult.jobId,
      attempts: 3,
      backoff: { type: 'dmgw-intake' },
    });

    return {
      status: HttpStatus.ACCEPTED,
      body: { data: txResult.responseDto },
    };
  }

  async listImports(params: {
    datasetId: string;
    status?: DataBatchStatus;
    importMode?: ImportMode;
    page: number;
    limit: number;
  }): Promise<{ items: DataBatchDto[]; total: number }> {
    const dataset = await this.datasetFacade.getDatasetById(params.datasetId);
    if (!dataset) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Dataset not found.',
      );
    }

    const conditions: SQL[] = [eq(dataBatches.datasetId, params.datasetId)];
    if (params.status) {
      conditions.push(eq(dataBatches.status, params.status));
    }
    if (params.importMode) {
      conditions.push(eq(dataBatches.importMode, params.importMode));
    }
    const whereClause = and(...conditions);

    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(dataBatches)
        .where(whereClause)
        .orderBy(desc(dataBatches.uploadedAt), desc(dataBatches.id))
        .limit(params.limit)
        .offset((params.page - 1) * params.limit),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(dataBatches)
        .where(whereClause),
    ]);

    const total = countRows[0]?.count ?? 0;
    if (rows.length === 0) {
      return { items: [], total };
    }

    const batchIds = rows.map((r) => r.id);
    const uniqueDataSourceIds = Array.from(new Set(rows.map((r) => r.dataSourceId)));

    const [runRows, dataSources] = await Promise.all([
      this.database.db
        .select()
        .from(validationRuns)
        .where(inArray(validationRuns.dataBatchId, batchIds))
        .orderBy(desc(validationRuns.executedAt), desc(validationRuns.id)),
      Promise.all(uniqueDataSourceIds.map((id) => this.datasetFacade.getDataSourceById(id))),
    ]);

    const latestRunMap = new Map<string, ValidationRunDto>();
    for (const runRow of runRows) {
      if (runRow.dataBatchId && !latestRunMap.has(runRow.dataBatchId)) {
        latestRunMap.set(runRow.dataBatchId, this.intakeFacade.toValidationRunDto(runRow));
      }
    }

    const dataSourceNameMap = new Map<string, string>();
    for (const ds of dataSources) {
      if (ds) {
        dataSourceNameMap.set(ds.id, ds.name);
      }
    }

    const items = rows.map((row) =>
      this.intakeFacade.toBatchDto(row, {
        dataSourceName: dataSourceNameMap.get(row.dataSourceId),
        latestValidationRun: latestRunMap.get(row.id) ?? null,
      }),
    );

    return { items, total };
  }

  async getImport(batchId: string): Promise<DataBatchDto> {
    const batch = await this.intakeFacade.getBatchDtoById(batchId);
    if (!batch) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Data batch not found.',
      );
    }
    return batch;
  }

  async getProfiling(batchId: string): Promise<DataBatchProfileDto | null> {
    const batch = await this.intakeFacade.getBatchRawById(batchId);
    if (!batch) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Data batch not found.',
      );
    }
    return this.intakeFacade.getProfileByBatchId(batchId);
  }

  async getErrorReportStream(
    batchId: string,
  ): Promise<{ stream: Readable; filename: string }> {
    const batch = await this.intakeFacade.getBatchRawById(batchId);
    if (!batch) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Data batch not found.',
      );
    }

    const latest = await this.intakeFacade.getLatestValidationRunForBatch(batchId);
    if (!latest || !latest.errorReportS3Key) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Error report not found for this batch.',
      );
    }

    const stream = await this.s3Service.downloadStream(latest.errorReportS3Key);
    return {
      stream,
      filename: `batch-${batchId}-errors.csv`,
    };
  }

  private async computeSha256(filePath: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(filePath)) {
      hash.update(chunk as Buffer);
    }
    return hash.digest('hex');
  }
}
