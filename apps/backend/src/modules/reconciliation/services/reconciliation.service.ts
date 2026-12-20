import {
  AuditActorType,
  ChangeRequestStatus,
  DataBatchStatus,
  DatasetStatus,
  ErrorCode,
  type OffsetPaginationMeta,
  type QueryReconciliationItemsRequestDto,
  type QueryReconciliationItemsResponseDto,
  RECONCILIATION_RUN_JOB,
  type ReconciliationAcceptedResponseDto,
  ReconciliationClassification,
  type ReconciliationConflictDto,
  type ReconciliationConflictPreviousStateDto,
  ReconciliationConflictStatus,
  type ReconciliationDiffFieldDto,
  type ReconciliationDiffItemDto,
  type ReconciliationDto,
  type ReconciliationItemsQueryFilterDto,
  type ReconciliationItemsQuerySortDto,
  type ReconciliationJobPayload,
  ReconciliationStatus,
  type ResolveConflictItemDto,
  type ResolveConflictsResponseDto,
  SystemConfigKey,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { type SQL, and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  reconciliationConflicts,
  reconciliations,
} from '../../../core/infrastructure/database/schema/reconciliation.schema';
import { DuckDbHttpfsService } from '../../../core/infrastructure/duckdb/duckdb.module';
import { IdempotencyService } from '../../../core/infrastructure/idempotency/idempotency.module';
import { QueueProducerService } from '../../../core/infrastructure/queue/queue.module';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ChangeManagementFacade } from '../../change-management/facades/change-management.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IntakeFacade } from '../../intake/facades/intake.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import { ReconciliationFacade } from '../facades/reconciliation.facade';
import { DIFF_PARQUET_COLUMNS } from './reconciliation-engine';

const FILTER_COLUMN_MAP: Record<ReconciliationItemsQueryFilterDto['field'], string> = {
  classification: 'classification',
  businessKey: 'business_key_display',
  businessKeyHash: 'business_key_hash',
};

const SORT_COLUMN_MAP: Record<ReconciliationItemsQuerySortDto['field'], string> = {
  businessKey: 'business_key_display',
  classification: 'classification',
};

function quoteSqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function parseJsonSafe(raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

@Injectable()
export class ReconciliationService {
  constructor(
    private readonly database: DatabaseService,
    private readonly reconciliationFacade: ReconciliationFacade,
    private readonly intakeFacade: IntakeFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => ChangeManagementFacade))
    private readonly changeManagementFacade: ChangeManagementFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
    private readonly configFacade: ConfigFacade,
    private readonly auditFacade: AuditFacade,
    private readonly idempotencyService: IdempotencyService,
    private readonly queueProducer: QueueProducerService,
    private readonly duckDbHttpfs: DuckDbHttpfsService,
    private readonly s3Service: S3Service,
  ) {}

  async triggerReconciliation(params: {
    batchId: string;
    actorId: string;
    correlationId?: string;
    idempotencyRecordId?: string;
  }): Promise<ReconciliationAcceptedResponseDto> {
    const batch = await this.intakeFacade.getBatchRawById(params.batchId);
    if (!batch) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Data batch not found.');
    }
    if (batch.status !== DataBatchStatus.VALID) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Only VALID data batches can trigger reconciliation.',
      );
    }

    const dataset = await this.datasetFacade.getDatasetById(batch.datasetId);
    if (!dataset) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
    }
    if (dataset.status !== DatasetStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Dataset must be ACTIVE to run reconciliation.',
      );
    }
    if (dataset.activeSchemaVersionId !== batch.schemaVersionId) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.SCHEMA_MISMATCH,
        'Data batch schema version does not match the dataset active schema version.',
      );
    }

    const project = await this.workspaceFacade.getProjectById(dataset.projectId);
    if (!project) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
    }

    const { responseDto, jobId, jobPayload } = await this.database.withTransaction(async (tx) => {
      const [locked] = await this.database.lockDatasetsForUpdate([dataset.id], tx);
      if (!locked) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
      }
      if (locked.activeSchemaVersionId !== batch.schemaVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.SCHEMA_MISMATCH,
          'Data batch schema version does not match the dataset active schema version.',
        );
      }

      const existingRecs = await tx.db
        .select({
          id: reconciliations.id,
          status: reconciliations.status,
          baseDatasetVersionId: reconciliations.baseDatasetVersionId,
        })
        .from(reconciliations)
        .where(eq(reconciliations.dataBatchId, batch.id));

      const hasInFlight = existingRecs.some(
        (r) =>
          r.status === ReconciliationStatus.QUEUED || r.status === ReconciliationStatus.RUNNING,
      );
      if (hasInFlight) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'A reconciliation job is already queued or running for this data batch.',
        );
      }

      const matchingCompletedIds = existingRecs
        .filter(
          (r) =>
            r.status === ReconciliationStatus.COMPLETED &&
            r.baseDatasetVersionId === locked.currentVersionId,
        )
        .map((r) => r.id);

      if (
        matchingCompletedIds.length > 0 &&
        (await this.changeManagementFacade.hasOpenImportCrForReconciliationIds(
          matchingCompletedIds,
          tx,
        ))
      ) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'An open import change request already exists for this batch on the current dataset version.',
        );
      }

      const insertedRows = await tx.db
        .insert(reconciliations)
        .values({
          datasetId: dataset.id,
          dataBatchId: batch.id,
          baseDatasetVersionId: locked.currentVersionId,
          schemaVersionId: batch.schemaVersionId,
          status: ReconciliationStatus.QUEUED,
          createdBy: params.actorId,
        })
        .returning();
      const inserted = insertedRows[0]!;

      const [reconciliation] = await this.reconciliationFacade.hydrateReconciliationDtos(
        [inserted],
        tx,
      );

      const createdJobId = `reconciliation-run-${inserted.id}`;
      const acceptedDto: ReconciliationAcceptedResponseDto = {
        jobId: createdJobId,
        resourceId: inserted.id,
        status: 'QUEUED',
        reconciliation: reconciliation!,
      };

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'RECONCILIATION_TRIGGERED',
          resourceType: 'reconciliation',
          resourceId: inserted.id,
          afterValue: {
            datasetId: dataset.id,
            dataBatchId: batch.id,
            baseDatasetVersionId: locked.currentVersionId,
            schemaVersionId: batch.schemaVersionId,
            status: ReconciliationStatus.QUEUED,
            jobId: createdJobId,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      if (params.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          params.idempotencyRecordId,
          HttpStatus.ACCEPTED,
          { data: acceptedDto },
          tx,
        );
      }

      const payload: ReconciliationJobPayload = {
        reconciliationId: inserted.id,
        batchId: batch.id,
        datasetId: dataset.id,
        projectId: project.id,
        organizationId: project.organizationId,
        actorId: params.actorId,
        correlationId: params.correlationId ?? null,
      };

      return { responseDto: acceptedDto, jobId: createdJobId, jobPayload: payload };
    });

    await this.queueProducer.enqueueDataHeavy(RECONCILIATION_RUN_JOB, jobPayload, {
      jobId,
      attempts: 3,
      backoff: { type: 'dmgw-reconciliation' },
    });

    return responseDto;
  }

  async listByBatch(
    batchId: string,
    query: { page: number; limit: number; status?: ReconciliationStatus },
  ): Promise<{ items: ReconciliationDto[]; total: number }> {
    const batch = await this.intakeFacade.getBatchRawById(batchId);
    if (!batch) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Data batch not found.');
    }

    const conditions: SQL[] = [eq(reconciliations.dataBatchId, batchId)];
    if (query.status) {
      conditions.push(eq(reconciliations.status, query.status));
    }
    return this.listReconciliationsWhere(and(...conditions)!, query.page, query.limit);
  }

  async listByDataset(
    datasetId: string,
    query: { page: number; limit: number; status?: ReconciliationStatus },
  ): Promise<{ items: ReconciliationDto[]; total: number }> {
    const dataset = await this.datasetFacade.getDatasetById(datasetId);
    if (!dataset) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
    }

    const conditions: SQL[] = [eq(reconciliations.datasetId, datasetId)];
    if (query.status) {
      conditions.push(eq(reconciliations.status, query.status));
    }
    return this.listReconciliationsWhere(and(...conditions)!, query.page, query.limit);
  }

  async getById(reconciliationId: string): Promise<ReconciliationDto> {
    const dto = await this.reconciliationFacade.getReconciliationDtoById(reconciliationId);
    if (!dto) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Reconciliation not found.',
      );
    }
    return dto;
  }

  async queryItems(
    reconciliationId: string,
    body: QueryReconciliationItemsRequestDto,
  ): Promise<{ data: QueryReconciliationItemsResponseDto; meta: OffsetPaginationMeta }> {
    const rec = await this.reconciliationFacade.getReconciliationRawById(reconciliationId);
    if (!rec) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Reconciliation not found.',
      );
    }
    if (rec.status !== ReconciliationStatus.COMPLETED || !rec.diffParquetS3Key) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Diff items are only available for COMPLETED reconciliations.',
      );
    }

    const [defaultLimitRaw, maxLimitRaw, schema] = await Promise.all([
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DATA_DEFAULT_LIMIT),
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DATA_MAX_LIMIT),
      this.datasetFacade.getSchemaVersionById(rec.schemaVersionId),
    ]);

    const defaultLimit =
      typeof defaultLimitRaw === 'number' && defaultLimitRaw > 0 ? defaultLimitRaw : 50;
    const maxLimit = typeof maxLimitRaw === 'number' && maxLimitRaw > 0 ? maxLimitRaw : 200;
    const page = body.page ?? 1;
    const limit = body.limit ?? defaultLimit;

    if (limit > maxLimit) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `limit must not exceed ${maxLimit}.`,
      );
    }

    if (!schema) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Schema version not found.',
      );
    }

    const whereParts: string[] = [];

    if (body.classifications && body.classifications.length > 0) {
      const list = body.classifications.map((c) => quoteSqlLiteral(c)).join(', ');
      whereParts.push(`classification IN (${list})`);
    }

    if (body.searchBusinessKey && body.searchBusinessKey.trim().length > 0) {
      const pattern = `%${escapeLikePattern(body.searchBusinessKey.trim())}%`;
      whereParts.push(`business_key_display ILIKE ${quoteSqlLiteral(pattern)} ESCAPE '\\'`);
    }

    if (body.filters && body.filters.length > 0) {
      for (const filter of body.filters) {
        const col = FILTER_COLUMN_MAP[filter.field];
        if (filter.op === 'EQ') {
          if (Array.isArray(filter.value)) {
            throw new AppError(
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
              `Filter '${filter.field}' with op 'EQ' requires a single string value.`,
            );
          }
          whereParts.push(`${col} = ${quoteSqlLiteral(filter.value)}`);
        } else if (filter.op === 'IN') {
          const vals = Array.isArray(filter.value) ? filter.value : [filter.value];
          whereParts.push(`${col} IN (${vals.map((v) => quoteSqlLiteral(v)).join(', ')})`);
        } else {
          if (Array.isArray(filter.value)) {
            throw new AppError(
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
              `Filter '${filter.field}' with op 'CONTAINS' requires a single string value.`,
            );
          }
          const pattern = `%${escapeLikePattern(filter.value)}%`;
          whereParts.push(`${col} ILIKE ${quoteSqlLiteral(pattern)} ESCAPE '\\'`);
        }
      }
    }

    const whereSql = whereParts.length > 0 ? ` WHERE ${whereParts.join(' AND ')}` : '';
    const orderBySql =
      body.sort && body.sort.length > 0
        ? body.sort
            .map((s) => `${SORT_COLUMN_MAP[s.field]} ${s.direction === 'DESC' ? 'DESC' : 'ASC'}`)
            .join(', ')
        : 'business_key_display ASC';

    const s3Uri = `s3://${this.s3Service.bucket}/${rec.diffParquetS3Key}`;
    const parquetExpr = `read_parquet(${quoteSqlLiteral(s3Uri)})`;
    const offset = (page - 1) * limit;

    const { total, rawRows } = await this.duckDbHttpfs.withHttpfsConnection(
      async (conn) => {
        const countReader = await conn.runAndReadAll(
          `SELECT COUNT(*)::BIGINT AS total FROM ${parquetExpr}${whereSql};`,
        );
        const countRows = countReader.getRowObjectsJson() as Array<{ total?: string | number }>;
        const totalCount = Number(countRows[0]?.total ?? 0);

        const dataReader = await conn.runAndReadAll(
          `SELECT ${DIFF_PARQUET_COLUMNS.join(', ')} FROM ${parquetExpr}${whereSql} ORDER BY ${orderBySql} LIMIT ${limit} OFFSET ${offset};`,
        );
        const rows = dataReader.getRowObjectsJson() as Array<Record<string, unknown>>;

        return { total: totalCount, rawRows: rows };
      },
      { loadHttpfs: true },
    );

    const bkHashes = Array.from(
      new Set(rawRows.map((r) => String(r.business_key_hash ?? '')).filter(Boolean)),
    );

    const conflictRows =
      bkHashes.length > 0
        ? await this.database.db
            .select()
            .from(reconciliationConflicts)
            .where(
              and(
                eq(reconciliationConflicts.reconciliationId, rec.id),
                inArray(reconciliationConflicts.businessKeyHash, bkHashes),
              ),
            )
            .orderBy(asc(reconciliationConflicts.id))
        : [];

    const conflictsByBk = new Map<
      string,
      Map<string, typeof reconciliationConflicts.$inferSelect>
    >();
    for (const conflict of conflictRows) {
      let byField = conflictsByBk.get(conflict.businessKeyHash);
      if (!byField) {
        byField = new Map();
        conflictsByBk.set(conflict.businessKeyHash, byField);
      }
      byField.set(conflict.fieldName, conflict);
    }

    const items: ReconciliationDiffItemDto[] = rawRows.map((row) => {
      const businessKeyHash = String(row.business_key_hash ?? '');
      const businessKeyDisplay = String(row.business_key_display ?? '');
      const parsedBkValues = parseJsonSafe(row.business_key_values);
      const businessKeyValues =
        parsedBkValues && typeof parsedBkValues === 'object' && !Array.isArray(parsedBkValues)
          ? (parsedBkValues as Record<string, unknown>)
          : {};
      const classification = String(row.classification) as ReconciliationClassification;
      const changeSource = String(row.change_source ?? '');
      const parsedChanged = parseJsonSafe(row.changed_fields);
      const changedFields = Array.isArray(parsedChanged) ? parsedChanged.map(String) : [];
      const parsedOld = parseJsonSafe(row.old_values);
      const oldValues =
        parsedOld && typeof parsedOld === 'object' && !Array.isArray(parsedOld)
          ? (parsedOld as Record<string, unknown>)
          : null;
      const parsedNew = parseJsonSafe(row.new_values);
      const newValues =
        parsedNew && typeof parsedNew === 'object' && !Array.isArray(parsedNew)
          ? (parsedNew as Record<string, unknown>)
          : null;

      const rowConflicts = conflictsByBk.get(businessKeyHash);
      const fieldNames: string[] = [];
      const seenFields = new Set<string>();
      for (const field of changedFields) {
        if (!seenFields.has(field)) {
          seenFields.add(field);
          fieldNames.push(field);
        }
      }
      if (rowConflicts) {
        for (const conflictField of rowConflicts.keys()) {
          if (!seenFields.has(conflictField)) {
            seenFields.add(conflictField);
            fieldNames.push(conflictField);
          }
        }
      }

      const fieldDiffs: ReconciliationDiffFieldDto[] = fieldNames.map((fieldName) => {
        const conflict = rowConflicts?.get(fieldName);
        if (conflict) {
          return {
            fieldName,
            currentValue: conflict.currentValue,
            incomingValue: conflict.incomingValue,
            existingProposedValue: conflict.existingProposedValue,
            classification: ReconciliationClassification.CONFLICT,
            conflictId: conflict.id,
            conflictStatus: conflict.status as ReconciliationConflictStatus,
            resolutionValue: conflict.resolutionValue,
            resolutionReason: conflict.resolutionReason,
          };
        }

        const nonConflictClassification =
          classification === ReconciliationClassification.CONFLICT
            ? oldValues === null
              ? ReconciliationClassification.INSERT
              : ReconciliationClassification.UPDATE
            : classification;

        return {
          fieldName,
          currentValue: oldValues ? (oldValues[fieldName] ?? null) : null,
          incomingValue: newValues ? (newValues[fieldName] ?? null) : null,
          existingProposedValue: null,
          classification: nonConflictClassification,
          conflictId: null,
          conflictStatus: null,
          resolutionValue: null,
          resolutionReason: null,
        };
      });

      return {
        businessKeyHash,
        businessKeyDisplay,
        businessKeyValues,
        classification,
        changeSource,
        changedFields,
        oldValues,
        newValues,
        fieldDiffs,
      };
    });

    return {
      data: {
        reconciliationId: rec.id,
        schemaVersionId: rec.schemaVersionId,
        businessKeyColumns: schema.businessKeyColumns,
        columns: schema.fieldsDefinition.map((f) => f.name),
        items,
      },
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async listConflicts(
    reconciliationId: string,
    query: { status?: ReconciliationConflictStatus; page: number; limit: number },
  ): Promise<{ items: ReconciliationConflictDto[]; total: number }> {
    const rec = await this.reconciliationFacade.getReconciliationRawById(reconciliationId);
    if (!rec) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Reconciliation not found.',
      );
    }

    const conditions: SQL[] = [eq(reconciliationConflicts.reconciliationId, reconciliationId)];
    if (query.status) {
      conditions.push(eq(reconciliationConflicts.status, query.status));
    }

    const whereClause = and(...conditions)!;
    const offset = (query.page - 1) * query.limit;

    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(reconciliationConflicts)
        .where(whereClause)
        .orderBy(asc(reconciliationConflicts.id))
        .limit(query.limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(reconciliationConflicts)
        .where(whereClause),
    ]);

    return {
      items: rows.map((r) => this.reconciliationFacade.toConflictDto(r)),
      total: countRows[0]?.count ?? 0,
    };
  }

  async resolveConflicts(params: {
    reconciliationId: string;
    resolutions: ResolveConflictItemDto[];
    actorId: string;
    correlationId?: string;
  }): Promise<ResolveConflictsResponseDto> {
    const rec = await this.reconciliationFacade.getReconciliationRawById(params.reconciliationId);
    if (!rec) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Reconciliation not found.',
      );
    }
    if (rec.status !== ReconciliationStatus.COMPLETED) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Conflicts can only be resolved on COMPLETED reconciliations.',
      );
    }

    const dataset = await this.datasetFacade.getDatasetById(rec.datasetId);
    const project = dataset ? await this.workspaceFacade.getProjectById(dataset.projectId) : null;

    return this.database.withTransaction(async (tx) => {
      const cr = await this.changeManagementFacade.getChangeRequestByReconciliationId(
        params.reconciliationId,
        tx,
      );
      if (!cr || cr.status !== ChangeRequestStatus.DRAFT) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Conflicts can only be resolved while the linked import change request is in DRAFT status.',
        );
      }

      const ids = params.resolutions.map((r) => r.conflictId);
      const existingRows = await tx.db
        .select()
        .from(reconciliationConflicts)
        .where(
          and(
            eq(reconciliationConflicts.reconciliationId, params.reconciliationId),
            inArray(reconciliationConflicts.id, ids),
          ),
        );

      if (existingRows.length !== ids.length) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'One or more conflicts were not found for this reconciliation.',
        );
      }

      const existingById = new Map(existingRows.map((r) => [r.id, r]));
      const now = new Date();
      const updatedDtos: ReconciliationConflictDto[] = [];

      for (const item of params.resolutions) {
        const existing = existingById.get(item.conflictId)!;
        const wasOpen = existing.status === ReconciliationConflictStatus.OPEN;
        const previousState: ReconciliationConflictPreviousStateDto = {
          status: existing.status as ReconciliationConflictStatus,
          resolutionValue: existing.resolutionValue,
          resolutionReason: existing.resolutionReason,
          resolvedBy: existing.resolvedBy,
          resolvedAt: existing.resolvedAt ? existing.resolvedAt.toISOString() : null,
        };

        const updatedRows = await tx.db
          .update(reconciliationConflicts)
          .set({
            status: ReconciliationConflictStatus.RESOLVED,
            resolutionValue: item.resolutionValue,
            resolutionReason: item.resolutionReason,
            previousState,
            resolvedBy: params.actorId,
            resolvedAt: now,
          })
          .where(eq(reconciliationConflicts.id, existing.id))
          .returning();
        const updated = updatedRows[0]!;

        await this.auditFacade.recordEvent(
          {
            organizationId: project?.organizationId ?? null,
            projectId: project?.id ?? null,
            actorType: AuditActorType.USER,
            actorId: params.actorId,
            action: wasOpen ? 'CONFLICT_RESOLVED' : 'CONFLICT_RESOLUTION_UPDATED',
            resourceType: 'reconciliation_conflict',
            resourceId: existing.id,
            beforeValue: previousState as unknown as Record<string, unknown>,
            afterValue: {
              reconciliationId: params.reconciliationId,
              businessKeyHash: existing.businessKeyHash,
              fieldName: existing.fieldName,
              status: ReconciliationConflictStatus.RESOLVED,
              resolutionValue: item.resolutionValue,
              resolutionReason: item.resolutionReason,
              resolvedBy: params.actorId,
              resolvedAt: now.toISOString(),
            },
            reason: item.resolutionReason,
            correlationId: params.correlationId ?? null,
          },
          tx,
        );

        updatedDtos.push(this.reconciliationFacade.toConflictDto(updated));
      }

      const openConflictCount = await this.reconciliationFacade.countOpenConflicts(
        params.reconciliationId,
        tx,
      );

      return {
        reconciliationId: params.reconciliationId,
        resolvedCount: updatedDtos.length,
        openConflictCount,
        conflicts: updatedDtos,
      };
    });
  }

  private async listReconciliationsWhere(
    whereClause: SQL,
    page: number,
    limit: number,
  ): Promise<{ items: ReconciliationDto[]; total: number }> {
    const offset = (page - 1) * limit;
    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(reconciliations)
        .where(whereClause)
        .orderBy(desc(reconciliations.createdAt), desc(reconciliations.id))
        .limit(limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(reconciliations)
        .where(whereClause),
    ]);

    const items = await this.reconciliationFacade.hydrateReconciliationDtos(rows);
    return {
      items,
      total: countRows[0]?.count ?? 0,
    };
  }
}
