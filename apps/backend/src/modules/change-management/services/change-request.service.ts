import { randomUUID } from 'crypto';
import {
  type ApprovalDecision,
  type ApprovalDto,
  ApprovalTargetType,
  AuditActorType,
  CR_APPLY_JOB,
  ChangeItemType,
  type ChangeRequestApproveAcceptedDto,
  type ChangeRequestDto,
  type ChangeRequestItemViewDto,
  ChangeRequestSourceType,
  ChangeRequestStatus,
  ChangeSetMemberStatus,
  type CrApplyJobPayload,
  type CrDeleteDecisionDto,
  type DatasetSchemaVersionDto,
  DatasetStatus,
  type DecideDeleteCandidatesRequestDto,
  DeleteCandidateDecision,
  ErrorCode,
  type ManualChangeRequestItemDto,
  type OffsetPaginationMeta,
  type QueryChangeRequestItemsRequestDto,
  type QueryChangeRequestItemsResponseDto,
  ReconciliationClassification,
  type ReconciliationConflictStatus,
  type ReconciliationDiffFieldDto,
  ReconciliationStatus,
  type SubmitChangeRequestMetaDto,
  SystemConfigKey,
  type UpsertManualCrItemDto,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { type SQL, and, asc, desc, eq, ilike, inArray, isNull, ne, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  approvals,
  changeRequestItems,
  changeRequests,
  changeSetMembers,
  crDeleteDecisions,
} from '../../../core/infrastructure/database/schema/change-management.schema';
import { DuckDbHttpfsService } from '../../../core/infrastructure/duckdb/duckdb.module';
import { IdempotencyService } from '../../../core/infrastructure/idempotency/idempotency.module';
import { QueueProducerService } from '../../../core/infrastructure/queue/queue.module';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import { DomainPolicyGuard } from '../../../core/security/domain-policy.guard';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import { ReconciliationFacade } from '../../reconciliation/facades/reconciliation.facade';
import {
  DIFF_PARQUET_COLUMNS,
  computeBusinessKeyHash,
  formatBusinessKeyDisplay,
  normalizeFieldValue,
} from '../../reconciliation/services/reconciliation-engine';
import { VersioningFacade } from '../../versioning/facades/versioning.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';

const COMMIT_LOCK_LEASE_MS = 120_000;

const DIFF_FILTER_COLUMN_MAP: Record<
  'changeType' | 'businessKey' | 'businessKeyHash' | 'fieldName',
  string
> = {
  changeType: 'classification',
  businessKey: 'business_key_display',
  businessKeyHash: 'business_key_hash',
  fieldName: 'changed_fields',
};

const DIFF_SORT_COLUMN_MAP: Record<'businessKey' | 'changeType' | 'createdAt', string> = {
  businessKey: 'business_key_display',
  changeType: 'classification',
  createdAt: 'business_key_display',
};

interface PreparedManualItem {
  businessKeyHash: string;
  businessKeyValues: Record<string, unknown>;
  changeType: ChangeItemType;
  fieldName: string | null;
  oldValue: unknown;
  needsOldValueLookup: boolean;
  proposedValue: unknown;
  source: string;
  reason: string | null;
}

function quoteSqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function quoteSqlIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatSqlTypedLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return quoteSqlLiteral(String(value));
}

function itemCompositeKey(businessKeyHash: string, fieldName: string | null): string {
  return `${businessKeyHash}\u0000${fieldName ?? ''}`;
}

@Injectable()
export class ChangeRequestService {
  constructor(
    private readonly database: DatabaseService,
    private readonly duckDbHttpfs: DuckDbHttpfsService,
    private readonly s3Service: S3Service,
    private readonly idempotencyService: IdempotencyService,
    private readonly queueProducer: QueueProducerService,
    private readonly domainPolicyGuard: DomainPolicyGuard,
    private readonly auditFacade: AuditFacade,
    @Inject(forwardRef(() => ConfigFacade))
    private readonly configFacade: ConfigFacade,
    @Inject(forwardRef(() => IamFacade))
    private readonly iamFacade: IamFacade,
    private readonly versioningFacade: VersioningFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => ReconciliationFacade))
    private readonly reconciliationFacade: ReconciliationFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  async list(query: {
    datasetId: string;
    baseDatasetVersionId?: string;
    status?: ChangeRequestStatus;
    sourceType?: ChangeRequestSourceType;
    requesterId?: string;
    page: number;
    limit: number;
  }): Promise<{ items: ChangeRequestDto[]; total: number }> {
    const conditions: SQL[] = [eq(changeRequests.datasetId, query.datasetId)];
    if (query.baseDatasetVersionId === 'null') {
      conditions.push(isNull(changeRequests.baseDatasetVersionId));
    } else if (query.baseDatasetVersionId !== undefined) {
      conditions.push(eq(changeRequests.baseDatasetVersionId, query.baseDatasetVersionId));
    }
    if (query.status) {
      conditions.push(eq(changeRequests.status, query.status));
    }
    if (query.sourceType) {
      conditions.push(eq(changeRequests.sourceType, query.sourceType));
    }
    if (query.requesterId) {
      conditions.push(eq(changeRequests.requesterId, query.requesterId));
    }

    const where = and(...conditions)!;
    const offset = (query.page - 1) * query.limit;

    const [countRows, rows] = await Promise.all([
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(changeRequests)
        .where(where),
      this.database.db
        .select()
        .from(changeRequests)
        .where(where)
        .orderBy(desc(changeRequests.createdAt), desc(changeRequests.id))
        .limit(query.limit)
        .offset(offset),
    ]);

    const items = await this.hydrateChangeRequestDtos(rows);
    return { items, total: countRows[0]?.count ?? 0 };
  }

  async create(params: {
    datasetId: string;
    requestReason: string;
    items?: UpsertManualCrItemDto[];
    actorId: string;
    correlationId?: string;
  }): Promise<ChangeRequestDto> {
    const dataset = await this.datasetFacade.getDatasetById(params.datasetId);
    if (!dataset) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
    }
    if (dataset.status !== DatasetStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Manual change requests can only be created on ACTIVE datasets.',
      );
    }
    if (!dataset.activeSchemaVersionId) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.SCHEMA_MISMATCH,
        'Dataset has no ACTIVE schema version.',
      );
    }

    const [project, schema] = await Promise.all([
      this.workspaceFacade.getProjectById(dataset.projectId),
      this.datasetFacade.getSchemaVersionById(dataset.activeSchemaVersionId),
    ]);
    if (!project) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
    }
    if (!schema) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.SCHEMA_MISMATCH,
        'Active schema version not found.',
      );
    }

    const preparedItems =
      params.items && params.items.length > 0
        ? await this.prepareAndHydrateManualItems(
            schema,
            params.items,
            [],
            dataset.currentVersionId,
          )
        : [];

    const createdId = await this.database.withTransaction(async (tx) => {
      const [inserted] = await tx.db
        .insert(changeRequests)
        .values({
          datasetId: dataset.id,
          baseDatasetVersionId: dataset.currentVersionId,
          schemaVersionId: schema.id,
          sourceType: ChangeRequestSourceType.MANUAL,
          sourceBatchId: null,
          reconciliationId: null,
          requesterId: params.actorId,
          requestReason: params.requestReason,
          status: ChangeRequestStatus.DRAFT,
        })
        .returning();

      if (!inserted) {
        throw new AppError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          ErrorCode.INTERNAL_SERVER_ERROR,
          'Failed to create change request.',
        );
      }

      if (preparedItems.length > 0) {
        await tx.db.insert(changeRequestItems).values(
          preparedItems.map((item) => ({
            changeRequestId: inserted.id,
            businessKeyHash: item.businessKeyHash,
            businessKeyValues: item.businessKeyValues,
            changeType: item.changeType,
            fieldName: item.fieldName,
            oldValue: item.oldValue,
            proposedValue: item.proposedValue,
            source: item.source,
            reason: item.reason,
          })),
        );
      }

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CR_CREATED',
          resourceType: 'change_request',
          resourceId: inserted.id,
          afterValue: {
            datasetId: dataset.id,
            baseDatasetVersionId: dataset.currentVersionId,
            schemaVersionId: schema.id,
            sourceType: ChangeRequestSourceType.MANUAL,
            status: ChangeRequestStatus.DRAFT,
            itemCount: preparedItems.length,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return inserted.id;
    });

    return this.getById(createdId);
  }

  async getById(crId: string, tx?: TransactionContext): Promise<ChangeRequestDto> {
    const row = await this.getRawByIdOrThrow(crId, tx);
    const [dto] = await this.hydrateChangeRequestDtos([row], { includeDetails: true }, tx);
    return dto!;
  }

  async update(params: {
    crId: string;
    requestReason: string;
    actorId: string;
    correlationId?: string;
  }): Promise<ChangeRequestDto> {
    await this.database.withTransaction(async (tx) => {
      const cr = await this.getRawByIdOrThrow(params.crId, tx);
      if (cr.status !== ChangeRequestStatus.DRAFT) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Change request can only be updated while in DRAFT status.',
        );
      }

      const scope = await this.resolveDatasetScope(cr.datasetId, tx);
      await tx.db
        .update(changeRequests)
        .set({ requestReason: params.requestReason, updatedAt: new Date() })
        .where(eq(changeRequests.id, cr.id));

      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CR_UPDATED',
          resourceType: 'change_request',
          resourceId: cr.id,
          beforeValue: { requestReason: cr.requestReason },
          afterValue: { requestReason: params.requestReason },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );
    });

    return this.getById(params.crId);
  }

  async upsertItems(params: {
    crId: string;
    items: UpsertManualCrItemDto[];
    actorId: string;
    correlationId?: string;
  }): Promise<{ items: ManualChangeRequestItemDto[] }> {
    const cr = await this.getRawByIdOrThrow(params.crId);
    if (
      cr.sourceType !== ChangeRequestSourceType.MANUAL ||
      cr.status !== ChangeRequestStatus.DRAFT
    ) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Manual items can only be modified on a MANUAL change request in DRAFT status.',
      );
    }

    const [schema, existingSnapshot] = await Promise.all([
      this.datasetFacade.getSchemaVersionById(cr.schemaVersionId),
      this.database.db
        .select({
          businessKeyHash: changeRequestItems.businessKeyHash,
          changeType: changeRequestItems.changeType,
          fieldName: changeRequestItems.fieldName,
        })
        .from(changeRequestItems)
        .where(eq(changeRequestItems.changeRequestId, cr.id)),
    ]);

    if (!schema) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Schema version not found.',
      );
    }

    // Perform DuckDB httpfs oldValue lookup outside DB transaction / FOR UPDATE (HLD-4A)
    const preparedItems = await this.prepareAndHydrateManualItems(
      schema,
      params.items,
      existingSnapshot,
      cr.baseDatasetVersionId,
    );

    const savedRows = await this.database.withTransaction(async (tx) => {
      const freshCr = await this.getRawByIdOrThrow(cr.id, tx);
      if (
        freshCr.sourceType !== ChangeRequestSourceType.MANUAL ||
        freshCr.status !== ChangeRequestStatus.DRAFT
      ) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Manual items can only be modified on a MANUAL change request in DRAFT status.',
        );
      }

      const existingRows = await tx.db
        .select()
        .from(changeRequestItems)
        .where(eq(changeRequestItems.changeRequestId, cr.id));

      this.assertNoMixedGranularity(existingRows, preparedItems);

      const existingByKey = new Map(
        existingRows.map((row) => [itemCompositeKey(row.businessKeyHash, row.fieldName), row]),
      );

      const now = new Date();
      const upserted: Array<typeof changeRequestItems.$inferSelect> = [];

      for (const item of preparedItems) {
        const key = itemCompositeKey(item.businessKeyHash, item.fieldName);
        const existing = existingByKey.get(key);
        if (existing) {
          const [updated] = await tx.db
            .update(changeRequestItems)
            .set({
              businessKeyValues: item.businessKeyValues,
              changeType: item.changeType,
              oldValue: item.oldValue,
              proposedValue: item.proposedValue,
              source: item.source,
              reason: item.reason,
              updatedAt: now,
            })
            .where(eq(changeRequestItems.id, existing.id))
            .returning();
          if (updated) upserted.push(updated);
        } else {
          const [inserted] = await tx.db
            .insert(changeRequestItems)
            .values({
              changeRequestId: cr.id,
              businessKeyHash: item.businessKeyHash,
              businessKeyValues: item.businessKeyValues,
              changeType: item.changeType,
              fieldName: item.fieldName,
              oldValue: item.oldValue,
              proposedValue: item.proposedValue,
              source: item.source,
              reason: item.reason,
              updatedAt: now,
            })
            .returning();
          if (inserted) {
            upserted.push(inserted);
            existingByKey.set(key, inserted);
          }
        }
      }

      await tx.db
        .update(changeRequests)
        .set({ updatedAt: now })
        .where(eq(changeRequests.id, cr.id));

      const scope = await this.resolveDatasetScope(cr.datasetId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CR_ITEMS_UPSERTED',
          resourceType: 'change_request',
          resourceId: cr.id,
          afterValue: {
            upsertedCount: upserted.length,
            itemIds: upserted.map((r) => r.id),
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return upserted;
    });

    return { items: savedRows.map((row) => this.toManualItemDto(row)) };
  }

  async deleteItem(params: {
    crId: string;
    itemId: string;
    actorId: string;
    correlationId?: string;
  }): Promise<void> {
    await this.database.withTransaction(async (tx) => {
      const cr = await this.getRawByIdOrThrow(params.crId, tx);
      if (
        cr.sourceType !== ChangeRequestSourceType.MANUAL ||
        cr.status !== ChangeRequestStatus.DRAFT
      ) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Manual items can only be deleted on a MANUAL change request in DRAFT status.',
        );
      }

      const [deleted] = await tx.db
        .delete(changeRequestItems)
        .where(
          and(
            eq(changeRequestItems.id, params.itemId),
            eq(changeRequestItems.changeRequestId, cr.id),
          ),
        )
        .returning();

      if (!deleted) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Change request item not found.',
        );
      }

      await tx.db
        .update(changeRequests)
        .set({ updatedAt: new Date() })
        .where(eq(changeRequests.id, cr.id));

      const scope = await this.resolveDatasetScope(cr.datasetId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CR_ITEM_DELETED',
          resourceType: 'change_request',
          resourceId: cr.id,
          beforeValue: {
            itemId: deleted.id,
            businessKeyHash: deleted.businessKeyHash,
            changeType: deleted.changeType,
            fieldName: deleted.fieldName,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );
    });
  }

  async queryItems(
    crId: string,
    body: QueryChangeRequestItemsRequestDto,
  ): Promise<{ data: QueryChangeRequestItemsResponseDto; meta: OffsetPaginationMeta }> {
    const cr = await this.getRawByIdOrThrow(crId);
    const [defaultLimitRaw, maxLimitRaw, schema] = await Promise.all([
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DATA_DEFAULT_LIMIT),
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DATA_MAX_LIMIT),
      this.datasetFacade.getSchemaVersionById(cr.schemaVersionId),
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

    if (cr.sourceType === ChangeRequestSourceType.MANUAL) {
      return this.queryManualItems(cr, schema, body, page, limit);
    }
    return this.queryImportItems(cr, schema, body, page, limit);
  }

  async decideDeleteCandidates(params: {
    crId: string;
    body: DecideDeleteCandidatesRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<ChangeRequestDto> {
    const cr = await this.getRawByIdOrThrow(params.crId);
    if (
      cr.sourceType !== ChangeRequestSourceType.IMPORT ||
      cr.status !== ChangeRequestStatus.DRAFT
    ) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Delete candidate decisions can only be updated on an IMPORT change request in DRAFT status.',
      );
    }

    if (params.body.mode === 'BULK') {
      const bulkBody = params.body;
      await this.database.withTransaction(async (tx) => {
        const freshCr = await this.getRawByIdOrThrow(cr.id, tx);
        if (freshCr.status !== ChangeRequestStatus.DRAFT) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ErrorCode.INVALID_STATE_TRANSITION,
            'Change request must be in DRAFT status.',
          );
        }

        await tx.db
          .update(changeRequests)
          .set({
            bulkDeleteCandidateAction: bulkBody.decision,
            updatedAt: new Date(),
          })
          .where(eq(changeRequests.id, cr.id));

        if (bulkBody.clearIndividualOverrides === true) {
          await tx.db
            .delete(crDeleteDecisions)
            .where(eq(crDeleteDecisions.changeRequestId, cr.id));
        }

        const scope = await this.resolveDatasetScope(cr.datasetId, tx);
        await this.auditFacade.recordEvent(
          {
            organizationId: scope.organizationId,
            projectId: scope.projectId,
            actorType: AuditActorType.USER,
            actorId: params.actorId,
            action: 'CR_DELETE_CANDIDATES_DECIDED',
            resourceType: 'change_request',
            resourceId: cr.id,
            beforeValue: { bulkDeleteCandidateAction: freshCr.bulkDeleteCandidateAction },
            afterValue: {
              mode: 'BULK',
              decision: bulkBody.decision,
              reason: bulkBody.reason ?? null,
              clearIndividualOverrides: Boolean(bulkBody.clearIndividualOverrides),
            },
            correlationId: params.correlationId ?? null,
          },
          tx,
        );
      });

      return this.getById(cr.id);
    }

    // INDIVIDUAL mode: verify every BK exists as DELETE_CANDIDATE in Diff Parquet outside transaction
    const [schema, rec] = await Promise.all([
      this.datasetFacade.getSchemaVersionById(cr.schemaVersionId),
      cr.reconciliationId
        ? this.reconciliationFacade.getReconciliationRawById(cr.reconciliationId)
        : Promise.resolve(null),
    ]);
    if (!schema || !rec || rec.status !== ReconciliationStatus.COMPLETED || !rec.diffParquetS3Key) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Reconciliation diff artifact is not available for delete candidate verification.',
      );
    }

    const deduped = new Map<
      string,
      {
        businessKeyHash: string;
        businessKeyValues: Record<string, unknown>;
        decision: DeleteCandidateDecision;
        reason: string | null;
      }
    >();

    for (const entry of params.body.decisions) {
      const normalizedBk = this.normalizeBusinessKeyValues(schema, entry.businessKeyValues);
      const bkHash = computeBusinessKeyHash(normalizedBk);
      deduped.set(bkHash, {
        businessKeyHash: bkHash,
        businessKeyValues: normalizedBk,
        decision: entry.decision,
        reason: entry.reason ?? null,
      });
    }

    const submittedHashes = Array.from(deduped.keys());
    const s3Uri = `s3://${this.s3Service.bucket}/${rec.diffParquetS3Key}`;
    const validHashes = await this.duckDbHttpfs.withHttpfsConnection(
      async (conn) => {
        const hashList = submittedHashes.map((h) => quoteSqlLiteral(h)).join(', ');
        const reader = await conn.runAndReadAll(
          `SELECT business_key_hash FROM read_parquet(${quoteSqlLiteral(s3Uri)}) WHERE classification = 'DELETE_CANDIDATE' AND business_key_hash IN (${hashList});`,
        );
        const rows = reader.getRowObjectsJson() as Array<{ business_key_hash?: string }>;
        return new Set(rows.map((r) => String(r.business_key_hash ?? '')));
      },
      { loadHttpfs: true },
    );

    const invalidHashes = submittedHashes.filter((h) => !validHashes.has(h));
    if (invalidHashes.length > 0) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'One or more business keys are not DELETE_CANDIDATE records in the reconciliation diff.',
        { invalidBusinessKeyHashes: invalidHashes },
      );
    }

    const decisionRows = Array.from(deduped.values());
    await this.database.withTransaction(async (tx) => {
      const freshCr = await this.getRawByIdOrThrow(cr.id, tx);
      if (freshCr.status !== ChangeRequestStatus.DRAFT) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Change request must be in DRAFT status.',
        );
      }

      const now = new Date();
      for (const item of decisionRows) {
        await tx.db
          .insert(crDeleteDecisions)
          .values({
            changeRequestId: cr.id,
            businessKeyHash: item.businessKeyHash,
            businessKeyValues: item.businessKeyValues,
            decision: item.decision,
            reason: item.reason,
            decidedBy: params.actorId,
            decidedAt: now,
          })
          .onConflictDoUpdate({
            target: [crDeleteDecisions.changeRequestId, crDeleteDecisions.businessKeyHash],
            set: {
              businessKeyValues: item.businessKeyValues,
              decision: item.decision,
              reason: item.reason,
              decidedBy: params.actorId,
              decidedAt: now,
            },
          });
      }

      await tx.db
        .update(changeRequests)
        .set({ updatedAt: now })
        .where(eq(changeRequests.id, cr.id));

      const scope = await this.resolveDatasetScope(cr.datasetId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CR_DELETE_CANDIDATES_DECIDED',
          resourceType: 'change_request',
          resourceId: cr.id,
          afterValue: {
            mode: 'INDIVIDUAL',
            decidedCount: decisionRows.length,
            businessKeyHashes: submittedHashes,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );
    });

    return this.getById(cr.id);
  }

  async submit(params: {
    crId: string;
    actorId: string;
    correlationId?: string;
  }): Promise<{ data: ChangeRequestDto; meta: SubmitChangeRequestMetaDto }> {
    const initial = await this.getRawByIdOrThrow(params.crId);

    return this.database.withTransaction(async (tx) => {
      const [locked] = await this.database.lockDatasetsForUpdate([initial.datasetId], tx);
      if (!locked) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
      }

      const cr = await this.getRawByIdOrThrow(params.crId, tx);
      if (cr.status !== ChangeRequestStatus.DRAFT) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Only DRAFT change requests can be submitted.',
        );
      }
      if (locked.pendingCommitId !== null) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DATASET_LOCKED,
          'Dataset currently has a commit in progress.',
        );
      }
      if (locked.currentVersionId !== cr.baseDatasetVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.STALE_BASE_VERSION,
          'Change request base dataset version is stale.',
        );
      }
      if (locked.activeSchemaVersionId !== cr.schemaVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.SCHEMA_MISMATCH,
          'Change request schema version does not match the dataset active schema.',
        );
      }

      if (cr.sourceType === ChangeRequestSourceType.MANUAL) {
        const countRows = await tx.db
          .select({ count: sql<number>`count(*)::int` })
          .from(changeRequestItems)
          .where(eq(changeRequestItems.changeRequestId, cr.id));
        if ((countRows[0]?.count ?? 0) < 1) {
          throw new AppError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            ErrorCode.EMPTY_CHANGE_REQUEST,
            'Manual change request must contain at least one change item before submission.',
          );
        }
      } else {
        const rec = cr.reconciliationId
          ? await this.reconciliationFacade.getReconciliationRawById(cr.reconciliationId, tx)
          : null;
        if (!rec || rec.status !== ReconciliationStatus.COMPLETED) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ErrorCode.INVALID_STATE_TRANSITION,
            'Source reconciliation must be COMPLETED before submitting this change request.',
          );
        }

        const openConflictCount = await this.reconciliationFacade.countOpenConflicts(rec.id, tx);
        if (openConflictCount > 0) {
          throw new AppError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            ErrorCode.OPEN_CONFLICTS_EXIST,
            'All open reconciliation conflicts must be resolved before submission.',
            { openConflictCount },
          );
        }

        const decisions = await tx.db
          .select({ decision: crDeleteDecisions.decision })
          .from(crDeleteDecisions)
          .where(eq(crDeleteDecisions.changeRequestId, cr.id));

        if (
          rec.deleteCandidateCount > 0 &&
          !cr.bulkDeleteCandidateAction &&
          decisions.length < rec.deleteCandidateCount
        ) {
          throw new AppError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            ErrorCode.UNRESOLVED_DELETE_CANDIDATES,
            'All delete candidates must be decided before submission.',
            {
              deleteCandidateCount: rec.deleteCandidateCount,
              decidedCount: decisions.length,
            },
          );
        }

        const confirmedDeleteCount =
          cr.bulkDeleteCandidateAction === DeleteCandidateDecision.CONFIRM_DELETE
            ? rec.deleteCandidateCount -
              decisions.filter((d) => d.decision === DeleteCandidateDecision.KEEP).length
            : decisions.filter((d) => d.decision === DeleteCandidateDecision.CONFIRM_DELETE).length;

        if (
          rec.insertCount === 0 &&
          rec.updateCount === 0 &&
          rec.conflictCount === 0 &&
          confirmedDeleteCount <= 0
        ) {
          throw new AppError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            ErrorCode.EMPTY_CHANGE_REQUEST,
            'Import change request has zero effective changes remaining.',
          );
        }
      }

      const now = new Date();
      const [updated] = await tx.db
        .update(changeRequests)
        .set({
          status: ChangeRequestStatus.SUBMITTED,
          submittedAt: now,
          updatedAt: now,
        })
        .where(eq(changeRequests.id, cr.id))
        .returning();

      const scope = await this.resolveDatasetScope(cr.datasetId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CR_SUBMITTED',
          resourceType: 'change_request',
          resourceId: cr.id,
          beforeValue: { status: cr.status },
          afterValue: {
            status: ChangeRequestStatus.SUBMITTED,
            submittedAt: now.toISOString(),
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      const submittedCrs = await tx.db
        .select({ id: changeRequests.id })
        .from(changeRequests)
        .where(
          and(
            eq(changeRequests.datasetId, cr.datasetId),
            cr.baseDatasetVersionId === null
              ? isNull(changeRequests.baseDatasetVersionId)
              : eq(changeRequests.baseDatasetVersionId, cr.baseDatasetVersionId),
            eq(changeRequests.status, ChangeRequestStatus.SUBMITTED),
          ),
        )
        .orderBy(asc(changeRequests.createdAt), asc(changeRequests.id));

      let groupingWarning: SubmitChangeRequestMetaDto['groupingWarning'] = null;
      if (submittedCrs.length >= 2) {
        const eligibleIds = submittedCrs.map((c) => c.id);
        groupingWarning = {
          eligibleCount: eligibleIds.length,
          eligibleChangeRequestIds: eligibleIds,
          message: `${eligibleIds.length} submitted Change Requests target the same dataset base version. Bundle them into a Change Set before approval.`,
        };

        await this.auditFacade.recordEvent(
          {
            organizationId: scope.organizationId,
            projectId: scope.projectId,
            actorType: AuditActorType.SYSTEM,
            actorId: null,
            systemActorName: 'CHANGE_MANAGEMENT_API',
            action: 'CS_GROUPING_WARNING',
            resourceType: 'change_request',
            resourceId: cr.id,
            afterValue: {
              datasetId: cr.datasetId,
              baseDatasetVersionId: cr.baseDatasetVersionId,
              eligibleCount: eligibleIds.length,
              eligibleChangeRequestIds: eligibleIds,
            },
            correlationId: params.correlationId ?? null,
          },
          tx,
        );
      }

      const [hydrated] = await this.hydrateChangeRequestDtos(
        [updated!],
        { includeDetails: true },
        tx,
      );
      return { data: hydrated!, meta: { groupingWarning } };
    });
  }

  async cancel(params: {
    crId: string;
    actorId: string;
    correlationId?: string;
  }): Promise<ChangeRequestDto> {
    await this.database.withTransaction(async (tx) => {
      const cr = await this.getRawByIdOrThrow(params.crId, tx);
      if (
        cr.status !== ChangeRequestStatus.DRAFT &&
        cr.status !== ChangeRequestStatus.SUBMITTED
      ) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Only DRAFT or SUBMITTED change requests can be cancelled.',
        );
      }

      await tx.db
        .update(changeRequests)
        .set({ status: ChangeRequestStatus.CANCELLED, updatedAt: new Date() })
        .where(eq(changeRequests.id, cr.id));

      const scope = await this.resolveDatasetScope(cr.datasetId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CR_CANCELLED',
          resourceType: 'change_request',
          resourceId: cr.id,
          beforeValue: { status: cr.status },
          afterValue: { status: ChangeRequestStatus.CANCELLED },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );
    });

    return this.getById(params.crId);
  }

  async reject(params: {
    crId: string;
    reason: string;
    actorId: string;
    correlationId?: string;
  }): Promise<ChangeRequestDto> {
    await this.database.withTransaction(async (tx) => {
      const cr = await this.getRawByIdOrThrow(params.crId, tx);
      if (cr.status !== ChangeRequestStatus.SUBMITTED) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Only SUBMITTED change requests can be rejected standalone.',
        );
      }

      const now = new Date();
      await tx.db
        .update(changeRequests)
        .set({ status: ChangeRequestStatus.REJECTED, updatedAt: now })
        .where(eq(changeRequests.id, cr.id));

      await tx.db.insert(approvals).values({
        targetType: ApprovalTargetType.CHANGE_REQUEST,
        changeRequestId: cr.id,
        changeSetId: null,
        decision: 'REJECTED' as ApprovalDecision,
        actorId: params.actorId,
        reason: params.reason,
        decidedAt: now,
      });

      const scope = await this.resolveDatasetScope(cr.datasetId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CR_REJECTED',
          resourceType: 'change_request',
          resourceId: cr.id,
          beforeValue: { status: cr.status },
          afterValue: { status: ChangeRequestStatus.REJECTED, reason: params.reason },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );
    });

    return this.getById(params.crId);
  }

  async approve(params: {
    crId: string;
    reason?: string | null;
    actorId: string;
    request: RequestWithContext;
    correlationId?: string;
    idempotencyRecordId?: string;
  }): Promise<ChangeRequestApproveAcceptedDto> {
    const initial = await this.getRawByIdOrThrow(params.crId);

    const { acceptedDto, jobId, jobPayload } = await this.database.withTransaction(async (tx) => {
      const [locked] = await this.database.lockDatasetsForUpdate([initial.datasetId], tx);
      if (!locked) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
      }

      const cr = await this.getRawByIdOrThrow(params.crId, tx);
      if (cr.status !== ChangeRequestStatus.SUBMITTED) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Only SUBMITTED change requests can be approved standalone.',
        );
      }

      await this.domainPolicyGuard.enforce('ANTI_SELF_APPROVAL', {
        actorUserId: params.actorId,
        request: params.request,
        data: { requesterId: cr.requesterId },
      });

      if (locked.pendingCommitId !== null) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DATASET_LOCKED,
          'Dataset currently has a commit in progress.',
        );
      }
      if (locked.currentVersionId !== cr.baseDatasetVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.STALE_BASE_VERSION,
          'Change request base dataset version is stale.',
        );
      }
      if (locked.activeSchemaVersionId !== cr.schemaVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.SCHEMA_MISMATCH,
          'Change request schema version does not match the dataset active schema.',
        );
      }

      // CONFLICT-18: zero other SUBMITTED or IN_CHANGE_SET CRs on same (datasetId, baseDatasetVersionId)
      const competing = await tx.db
        .select({ id: changeRequests.id })
        .from(changeRequests)
        .where(
          and(
            eq(changeRequests.datasetId, cr.datasetId),
            cr.baseDatasetVersionId === null
              ? isNull(changeRequests.baseDatasetVersionId)
              : eq(changeRequests.baseDatasetVersionId, cr.baseDatasetVersionId),
            inArray(changeRequests.status, [
              ChangeRequestStatus.SUBMITTED,
              ChangeRequestStatus.IN_CHANGE_SET,
            ]),
            ne(changeRequests.id, cr.id),
          ),
        )
        .orderBy(asc(changeRequests.id));

      if (competing.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.COMPLETENESS_CHECK_FAILED,
          'Other SUBMITTED or IN_CHANGE_SET change requests exist for this dataset base version. Use a Change Set instead.',
          {
            datasetId: cr.datasetId,
            baseDatasetVersionId: cr.baseDatasetVersionId,
            competingChangeRequestIds: competing.map((c) => c.id),
          },
        );
      }

      const commitId = randomUUID();
      const now = new Date();
      const lockExpiresAt = new Date(now.getTime() + COMMIT_LOCK_LEASE_MS);

      await this.datasetFacade.acquireCommitLock(
        { datasetId: cr.datasetId, commitId, lockExpiresAt },
        tx,
      );

      const [updated] = await tx.db
        .update(changeRequests)
        .set({ status: ChangeRequestStatus.APPLYING, updatedAt: now })
        .where(eq(changeRequests.id, cr.id))
        .returning();

      const scope = await this.resolveDatasetScope(cr.datasetId, tx);
      const createdJobId = `cr-apply-${cr.id}-${commitId.slice(0, 8)}`;

      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CR_APPROVE_ACCEPTED',
          resourceType: 'change_request',
          resourceId: cr.id,
          beforeValue: { status: cr.status },
          afterValue: {
            status: ChangeRequestStatus.APPLYING,
            commitId,
            jobId: createdJobId,
            reason: params.reason ?? null,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      const [hydratedCr] = await this.hydrateChangeRequestDtos(
        [updated!],
        { includeDetails: true },
        tx,
      );

      const dto: ChangeRequestApproveAcceptedDto = {
        jobId: createdJobId,
        resourceId: cr.id,
        status: 'APPLYING',
        commitId,
        changeRequest: hydratedCr!,
      };

      if (params.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          params.idempotencyRecordId,
          HttpStatus.ACCEPTED,
          { data: dto },
          tx,
        );
      }

      const payload: CrApplyJobPayload = {
        changeRequestId: cr.id,
        datasetId: cr.datasetId,
        projectId: scope.projectId,
        organizationId: scope.organizationId,
        commitId,
        approverId: params.actorId,
        approvalReason: params.reason ?? null,
        correlationId: params.correlationId ?? null,
      };

      return { acceptedDto: dto, jobId: createdJobId, jobPayload: payload };
    });

    // Never auto-retry Pha 2 (attempts: 1)
    await this.queueProducer.enqueueDataHeavy(CR_APPLY_JOB, jobPayload, {
      jobId,
      attempts: 1,
    });

    return acceptedDto;
  }

  async hydrateChangeRequestDtos(
    rows: Array<typeof changeRequests.$inferSelect>,
    opts?: { includeDetails?: boolean },
    tx?: TransactionContext,
  ): Promise<ChangeRequestDto[]> {
    if (rows.length === 0) return [];

    const db = this.database.executor(tx);
    const crIds = rows.map((r) => r.id);
    const requesterIds = Array.from(new Set(rows.map((r) => r.requesterId)));
    const versionIds = Array.from(
      new Set(
        rows
          .flatMap((r) => [r.baseDatasetVersionId, r.appliedDatasetVersionId])
          .filter((id): id is string => id !== null),
      ),
    );
    const schemaIds = Array.from(new Set(rows.map((r) => r.schemaVersionId)));
    const manualCrIds = rows
      .filter((r) => r.sourceType === ChangeRequestSourceType.MANUAL)
      .map((r) => r.id);
    const importRows = rows.filter(
      (r) => r.sourceType === ChangeRequestSourceType.IMPORT && r.reconciliationId !== null,
    );
    const importCrIds = importRows.map((r) => r.id);
    const recIds = Array.from(
      new Set(importRows.map((r) => r.reconciliationId!).filter(Boolean)),
    );

    const [
      userMap,
      versionMap,
      schemaMap,
      manualCounts,
      recMap,
      conflictSummaries,
      deleteDecisionCounts,
      activeMemberships,
    ] = await Promise.all([
      this.iamFacade.getUsersByIds(requesterIds, tx),
      this.versioningFacade.getVersionSummariesByIds(versionIds, tx),
      this.datasetFacade.getSchemaVersionSummariesByIds(schemaIds, tx),
      manualCrIds.length > 0
        ? db
            .select({
              changeRequestId: changeRequestItems.changeRequestId,
              count: sql<number>`count(*)::int`,
            })
            .from(changeRequestItems)
            .where(inArray(changeRequestItems.changeRequestId, manualCrIds))
            .groupBy(changeRequestItems.changeRequestId)
        : Promise.resolve([]),
      this.reconciliationFacade.getReconciliationsRawByIds(recIds, tx),
      Promise.all(
        recIds.map(
          async (recId) =>
            [
              recId,
              await this.reconciliationFacade.getConflictSummaryForReconciliation(recId, tx),
            ] as const,
        ),
      ),
      importCrIds.length > 0
        ? db
            .select({
              changeRequestId: crDeleteDecisions.changeRequestId,
              count: sql<number>`count(*)::int`,
            })
            .from(crDeleteDecisions)
            .where(inArray(crDeleteDecisions.changeRequestId, importCrIds))
            .groupBy(crDeleteDecisions.changeRequestId)
        : Promise.resolve([]),
      db
        .select({
          changeRequestId: changeSetMembers.changeRequestId,
          changeSetId: changeSetMembers.changeSetId,
        })
        .from(changeSetMembers)
        .where(
          and(
            inArray(changeSetMembers.changeRequestId, crIds),
            eq(changeSetMembers.membershipStatus, ChangeSetMemberStatus.ACTIVE),
          ),
        ),
    ]);

    const manualCountMap = new Map(manualCounts.map((c) => [c.changeRequestId, c.count]));
    const conflictMap = new Map(conflictSummaries);
    const deleteDecisionCountMap = new Map(
      deleteDecisionCounts.map((c) => [c.changeRequestId, c.count]),
    );
    const activeCsMap = new Map(
      activeMemberships.map((m) => [m.changeRequestId, m.changeSetId]),
    );

    let approvalsByCr: Map<string, ApprovalDto[]> | undefined;
    let decisionsByCr: Map<string, CrDeleteDecisionDto[]> | undefined;

    if (opts?.includeDetails) {
      const [approvalRows, decisionRows] = await Promise.all([
        db
          .select()
          .from(approvals)
          .where(inArray(approvals.changeRequestId, crIds))
          .orderBy(asc(approvals.decidedAt), asc(approvals.id)),
        db
          .select()
          .from(crDeleteDecisions)
          .where(inArray(crDeleteDecisions.changeRequestId, crIds))
          .orderBy(asc(crDeleteDecisions.decidedAt), asc(crDeleteDecisions.id)),
      ]);

      const actorIds = Array.from(new Set(approvalRows.map((a) => a.actorId)));
      const actorMap = await this.iamFacade.getUsersByIds(actorIds, tx);

      approvalsByCr = new Map();
      for (const a of approvalRows) {
        if (!a.changeRequestId) continue;
        const actor = actorMap.get(a.actorId);
        const list = approvalsByCr.get(a.changeRequestId) ?? [];
        list.push({
          id: a.id,
          targetType: a.targetType as ApprovalTargetType,
          changeRequestId: a.changeRequestId,
          changeSetId: a.changeSetId,
          decision: a.decision as ApprovalDecision,
          actorId: a.actorId,
          actorName: actor?.fullName,
          actorEmail: actor?.email,
          reason: a.reason,
          decidedAt: a.decidedAt.toISOString(),
        });
        approvalsByCr.set(a.changeRequestId, list);
      }

      decisionsByCr = new Map();
      for (const d of decisionRows) {
        const list = decisionsByCr.get(d.changeRequestId) ?? [];
        list.push({
          id: d.id,
          changeRequestId: d.changeRequestId,
          businessKeyHash: d.businessKeyHash,
          businessKeyValues: d.businessKeyValues as Record<string, unknown>,
          decision: d.decision as DeleteCandidateDecision,
          reason: d.reason,
          decidedBy: d.decidedBy,
          decidedAt: d.decidedAt.toISOString(),
        });
        decisionsByCr.set(d.changeRequestId, list);
      }
    }

    return rows.map((row) => {
      const requester = userMap.get(row.requesterId);
      const baseVer = row.baseDatasetVersionId
        ? (versionMap.get(row.baseDatasetVersionId) ?? null)
        : null;
      const appliedVer = row.appliedDatasetVersionId
        ? (versionMap.get(row.appliedDatasetVersionId) ?? null)
        : null;
      const schemaSummary = schemaMap.get(row.schemaVersionId);
      const rec = row.reconciliationId ? (recMap.get(row.reconciliationId) ?? null) : null;
      const conflicts = row.reconciliationId ? conflictMap.get(row.reconciliationId) : undefined;
      const deleteCandidateCount = rec?.deleteCandidateCount ?? 0;
      const individualDecided = deleteDecisionCountMap.get(row.id) ?? 0;
      const decidedDeleteCandidateCount =
        row.bulkDeleteCandidateAction !== null ? deleteCandidateCount : individualDecided;

      const dto: ChangeRequestDto = {
        id: row.id,
        datasetId: row.datasetId,
        baseDatasetVersionId: row.baseDatasetVersionId,
        baseDatasetVersionNumber: baseVer ? baseVer.versionNumber : null,
        schemaVersionId: row.schemaVersionId,
        schemaVersionNumber: schemaSummary?.versionNumber,
        sourceType: row.sourceType as ChangeRequestSourceType,
        sourceBatchId: row.sourceBatchId,
        reconciliationId: row.reconciliationId,
        requesterId: row.requesterId,
        requesterName: requester?.fullName,
        requesterEmail: requester?.email,
        requestReason: row.requestReason,
        status: row.status as ChangeRequestStatus,
        bulkDeleteCandidateAction:
          (row.bulkDeleteCandidateAction as DeleteCandidateDecision | null) ?? null,
        appliedDatasetVersionId: row.appliedDatasetVersionId,
        appliedDatasetVersionNumber: appliedVer ? appliedVer.versionNumber : null,
        unavailableReason: row.unavailableReason,
        unavailableAt: row.unavailableAt ? row.unavailableAt.toISOString() : null,
        unavailableByVersionId: row.unavailableByVersionId,
        unavailableBySchemaVersionId: row.unavailableBySchemaVersionId,
        submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        manualItemCount: manualCountMap.get(row.id) ?? 0,
        openConflictCount: conflicts?.openCount ?? 0,
        totalConflictFieldCount: conflicts?.totalCount ?? 0,
        deleteCandidateCount,
        decidedDeleteCandidateCount,
        activeChangeSetId: activeCsMap.get(row.id) ?? null,
      };

      if (opts?.includeDetails) {
        dto.approvals = approvalsByCr?.get(row.id) ?? [];
        dto.deleteDecisions = decisionsByCr?.get(row.id) ?? [];
      }

      return dto;
    });
  }

  private async queryManualItems(
    cr: typeof changeRequests.$inferSelect,
    schema: DatasetSchemaVersionDto,
    body: QueryChangeRequestItemsRequestDto,
    page: number,
    limit: number,
  ): Promise<{ data: QueryChangeRequestItemsResponseDto; meta: OffsetPaginationMeta }> {
    const conditions: SQL[] = [eq(changeRequestItems.changeRequestId, cr.id)];

    if (body.changeTypes && body.changeTypes.length > 0) {
      const validTypes = body.changeTypes.filter((t) =>
        (Object.values(ChangeItemType) as string[]).includes(t),
      );
      if (validTypes.length === 0) {
        return {
          data: {
            changeRequestId: cr.id,
            sourceType: ChangeRequestSourceType.MANUAL,
            schemaVersionId: cr.schemaVersionId,
            businessKeyColumns: schema.businessKeyColumns,
            columns: schema.fieldsDefinition.map((f) => f.name),
            bulkDeleteCandidateAction: null,
            items: [],
          },
          meta: { page, limit, total: 0, totalPages: 0 },
        };
      }
      conditions.push(inArray(changeRequestItems.changeType, validTypes));
    }

    if (body.searchBusinessKey && body.searchBusinessKey.trim().length > 0) {
      const pattern = `%${escapeLikePattern(body.searchBusinessKey.trim())}%`;
      conditions.push(sql`${changeRequestItems.businessKeyValues}::text ILIKE ${pattern}`);
    }

    if (body.filters && body.filters.length > 0) {
      for (const filter of body.filters) {
        const singleVal = Array.isArray(filter.value) ? null : filter.value;
        const multiVal = Array.isArray(filter.value) ? filter.value : [filter.value];

        if (filter.op === 'EQ' || filter.op === 'CONTAINS') {
          if (singleVal === null) {
            throw new AppError(
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
              `Filter '${filter.field}' with op '${filter.op}' requires a single string value.`,
            );
          }
        }

        if (filter.field === 'changeType') {
          if (filter.op === 'EQ') conditions.push(eq(changeRequestItems.changeType, singleVal!));
          else if (filter.op === 'IN')
            conditions.push(inArray(changeRequestItems.changeType, multiVal));
          else
            conditions.push(
              ilike(changeRequestItems.changeType, `%${escapeLikePattern(singleVal!)}%`),
            );
        } else if (filter.field === 'businessKeyHash') {
          if (filter.op === 'EQ')
            conditions.push(eq(changeRequestItems.businessKeyHash, singleVal!));
          else if (filter.op === 'IN')
            conditions.push(inArray(changeRequestItems.businessKeyHash, multiVal));
          else
            conditions.push(
              ilike(changeRequestItems.businessKeyHash, `%${escapeLikePattern(singleVal!)}%`),
            );
        } else if (filter.field === 'fieldName') {
          if (filter.op === 'EQ') conditions.push(eq(changeRequestItems.fieldName, singleVal!));
          else if (filter.op === 'IN')
            conditions.push(inArray(changeRequestItems.fieldName, multiVal));
          else
            conditions.push(
              ilike(changeRequestItems.fieldName, `%${escapeLikePattern(singleVal!)}%`),
            );
        } else {
          // businessKey
          if (filter.op === 'EQ')
            conditions.push(sql`${changeRequestItems.businessKeyValues}::text = ${singleVal!}`);
          else if (filter.op === 'IN')
            conditions.push(
              sql`${changeRequestItems.businessKeyValues}::text IN (${sql.join(
                multiVal.map((v) => sql`${v}`),
                sql`, `,
              )})`,
            );
          else
            conditions.push(
              sql`${changeRequestItems.businessKeyValues}::text ILIKE ${`%${escapeLikePattern(singleVal!)}%`}`,
            );
        }
      }
    }

    const orderBy: SQL[] = [];
    if (body.sort && body.sort.length > 0) {
      for (const s of body.sort) {
        const isDesc = s.direction === 'DESC';
        if (s.field === 'businessKey') {
          orderBy.push(
            isDesc
              ? desc(sql`${changeRequestItems.businessKeyValues}::text`)
              : asc(sql`${changeRequestItems.businessKeyValues}::text`),
          );
        } else if (s.field === 'changeType') {
          orderBy.push(
            isDesc ? desc(changeRequestItems.changeType) : asc(changeRequestItems.changeType),
          );
        } else {
          orderBy.push(
            isDesc ? desc(changeRequestItems.createdAt) : asc(changeRequestItems.createdAt),
          );
        }
      }
    } else {
      orderBy.push(asc(changeRequestItems.createdAt), asc(changeRequestItems.id));
    }

    const where = and(...conditions)!;
    const offset = (page - 1) * limit;

    const [countRows, rows] = await Promise.all([
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(changeRequestItems)
        .where(where),
      this.database.db
        .select()
        .from(changeRequestItems)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
    ]);

    const total = countRows[0]?.count ?? 0;
    const items: ChangeRequestItemViewDto[] = rows.map((row) => {
      const bkValues = row.businessKeyValues as Record<string, unknown>;
      return {
        itemId: row.id,
        businessKeyHash: row.businessKeyHash,
        businessKeyDisplay: formatBusinessKeyDisplay(schema.businessKeyColumns, bkValues),
        businessKeyValues: bkValues,
        changeType: row.changeType as ChangeItemType,
        fieldName: row.fieldName,
        oldValue: row.oldValue,
        proposedValue: row.proposedValue,
        oldValues:
          row.changeType === ChangeItemType.DELETE && isPlainObject(row.oldValue)
            ? row.oldValue
            : null,
        newValues:
          row.changeType === ChangeItemType.INSERT && isPlainObject(row.proposedValue)
            ? row.proposedValue
            : null,
        changedFields: row.fieldName ? [row.fieldName] : [],
        fieldDiffs: [],
        source: row.source,
        reason: row.reason,
        deleteDecision: null,
        deleteDecisionSource: null,
        deleteDecisionReason: null,
      };
    });

    return {
      data: {
        changeRequestId: cr.id,
        sourceType: ChangeRequestSourceType.MANUAL,
        schemaVersionId: cr.schemaVersionId,
        businessKeyColumns: schema.businessKeyColumns,
        columns: schema.fieldsDefinition.map((f) => f.name),
        bulkDeleteCandidateAction: null,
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

  private async queryImportItems(
    cr: typeof changeRequests.$inferSelect,
    schema: DatasetSchemaVersionDto,
    body: QueryChangeRequestItemsRequestDto,
    page: number,
    limit: number,
  ): Promise<{ data: QueryChangeRequestItemsResponseDto; meta: OffsetPaginationMeta }> {
    const rec = cr.reconciliationId
      ? await this.reconciliationFacade.getReconciliationRawById(cr.reconciliationId)
      : null;
    if (!rec || rec.status !== ReconciliationStatus.COMPLETED || !rec.diffParquetS3Key) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Diff items are only available for COMPLETED reconciliations.',
      );
    }

    const whereParts: string[] = [];
    if (body.includeUnchanged !== true) {
      whereParts.push(`classification != ${quoteSqlLiteral(ReconciliationClassification.UNCHANGED)}`);
    }

    if (body.changeTypes && body.changeTypes.length > 0) {
      const list = body.changeTypes.map((c) => quoteSqlLiteral(c)).join(', ');
      whereParts.push(`classification IN (${list})`);
    }

    if (body.searchBusinessKey && body.searchBusinessKey.trim().length > 0) {
      const pattern = `%${escapeLikePattern(body.searchBusinessKey.trim())}%`;
      whereParts.push(`business_key_display ILIKE ${quoteSqlLiteral(pattern)} ESCAPE '\\'`);
    }

    if (body.filters && body.filters.length > 0) {
      for (const filter of body.filters) {
        const col = DIFF_FILTER_COLUMN_MAP[filter.field];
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
            .map((s) => `${DIFF_SORT_COLUMN_MAP[s.field]} ${s.direction === 'DESC' ? 'DESC' : 'ASC'}`)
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

    const [conflictRows, decisionRows] = await Promise.all([
      this.reconciliationFacade.getConflictsByReconciliationAndBkHashes(rec.id, bkHashes),
      bkHashes.length > 0
        ? this.database.db
            .select()
            .from(crDeleteDecisions)
            .where(
              and(
                eq(crDeleteDecisions.changeRequestId, cr.id),
                inArray(crDeleteDecisions.businessKeyHash, bkHashes),
              ),
            )
        : Promise.resolve([]),
    ]);

    const conflictsByBk = new Map<string, Map<string, (typeof conflictRows)[number]>>();
    for (const conflict of conflictRows) {
      let byField = conflictsByBk.get(conflict.businessKeyHash);
      if (!byField) {
        byField = new Map();
        conflictsByBk.set(conflict.businessKeyHash, byField);
      }
      byField.set(conflict.fieldName, conflict);
    }

    const decisionsByBk = new Map(decisionRows.map((d) => [d.businessKeyHash, d]));
    const bulkAction = (cr.bulkDeleteCandidateAction as DeleteCandidateDecision | null) ?? null;

    const items: ChangeRequestItemViewDto[] = rawRows.map((row) => {
      const businessKeyHash = String(row.business_key_hash ?? '');
      const businessKeyDisplay = String(row.business_key_display ?? '');
      const parsedBkValues = parseJsonSafe(row.business_key_values);
      const businessKeyValues = isPlainObject(parsedBkValues) ? parsedBkValues : {};
      const classification = String(row.classification) as ReconciliationClassification;
      const changeSource = String(row.change_source ?? '');
      const parsedChanged = parseJsonSafe(row.changed_fields);
      const changedFields = Array.isArray(parsedChanged) ? parsedChanged.map(String) : [];
      const parsedOld = parseJsonSafe(row.old_values);
      const oldValues = isPlainObject(parsedOld) ? parsedOld : null;
      const parsedNew = parseJsonSafe(row.new_values);
      const newValues = isPlainObject(parsedNew) ? parsedNew : null;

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

      let deleteDecision: DeleteCandidateDecision | null = null;
      let deleteDecisionSource: 'BULK' | 'INDIVIDUAL' | null = null;
      let deleteDecisionReason: string | null = null;

      if (classification === ReconciliationClassification.DELETE_CANDIDATE) {
        const ind = decisionsByBk.get(businessKeyHash);
        if (ind) {
          deleteDecision = ind.decision as DeleteCandidateDecision;
          deleteDecisionSource = 'INDIVIDUAL';
          deleteDecisionReason = ind.reason;
        } else if (bulkAction) {
          deleteDecision = bulkAction;
          deleteDecisionSource = 'BULK';
          deleteDecisionReason = null;
        }
      }

      return {
        itemId: null,
        businessKeyHash,
        businessKeyDisplay,
        businessKeyValues,
        changeType: classification,
        fieldName: null,
        oldValue: null,
        proposedValue: null,
        oldValues,
        newValues,
        changedFields,
        fieldDiffs,
        source: changeSource,
        reason: null,
        deleteDecision,
        deleteDecisionSource,
        deleteDecisionReason,
      };
    });

    return {
      data: {
        changeRequestId: cr.id,
        sourceType: ChangeRequestSourceType.IMPORT,
        schemaVersionId: cr.schemaVersionId,
        businessKeyColumns: schema.businessKeyColumns,
        columns: schema.fieldsDefinition.map((f) => f.name),
        bulkDeleteCandidateAction: bulkAction,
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

  private normalizeBusinessKeyValues(
    schema: DatasetSchemaVersionDto,
    rawBk: Record<string, unknown>,
  ): Record<string, unknown> {
    const fieldMap = new Map(schema.fieldsDefinition.map((f) => [f.name, f]));
    const bkSet = new Set(schema.businessKeyColumns);

    for (const key of Object.keys(rawBk)) {
      if (!bkSet.has(key)) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Unknown business key column '${key}'.`,
        );
      }
    }

    const normalized: Record<string, unknown> = {};
    for (const bkCol of schema.businessKeyColumns) {
      const field = fieldMap.get(bkCol);
      if (!field) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Schema missing business key column '${bkCol}'.`,
        );
      }
      const val = normalizeFieldValue(rawBk[bkCol], field.dataType);
      if (val === null || val === undefined) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Business key column '${bkCol}' must be non-null.`,
        );
      }
      normalized[bkCol] = val;
    }

    return normalized;
  }

  private async prepareAndHydrateManualItems(
    schema: DatasetSchemaVersionDto,
    rawItems: UpsertManualCrItemDto[],
    existingItems: Array<{
      businessKeyHash: string;
      changeType: string;
      fieldName: string | null;
    }>,
    baseDatasetVersionId: string | null,
  ): Promise<PreparedManualItem[]> {
    const fieldMap = new Map(schema.fieldsDefinition.map((f) => [f.name, f]));
    const bkSet = new Set(schema.businessKeyColumns);
    const deduped = new Map<string, PreparedManualItem>();

    for (const raw of rawItems) {
      const normalizedBk = this.normalizeBusinessKeyValues(schema, raw.businessKeyValues);
      const businessKeyHash = computeBusinessKeyHash(normalizedBk);
      const source = raw.source?.trim() || 'MANUAL_CORRECTION';
      const reason = raw.reason ?? null;

      let fieldName: string | null = null;
      let proposedValue: unknown = null;
      let oldValue: unknown = raw.oldValue;
      const needsOldValueLookup = raw.oldValue === undefined;

      if (raw.changeType === ChangeItemType.UPDATE) {
        if (!raw.fieldName) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'fieldName is required for UPDATE change items.',
          );
        }
        const field = fieldMap.get(raw.fieldName);
        if (!field) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            `Field '${raw.fieldName}' does not exist in the schema.`,
          );
        }
        if (bkSet.has(raw.fieldName)) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            `Cannot UPDATE Business Key column '${raw.fieldName}'.`,
          );
        }
        if (raw.proposedValue === undefined) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'proposedValue is required for UPDATE change items.',
          );
        }
        const normalizedProposed = normalizeFieldValue(raw.proposedValue, field.dataType);
        if (normalizedProposed === null && !field.nullable) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            `Field '${raw.fieldName}' is not nullable.`,
          );
        }
        fieldName = raw.fieldName;
        proposedValue = normalizedProposed;
        if (!needsOldValueLookup) {
          oldValue = normalizeFieldValue(raw.oldValue, field.dataType);
        }
      } else if (raw.changeType === ChangeItemType.INSERT) {
        if (raw.fieldName !== undefined && raw.fieldName !== null) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'fieldName must be null or omitted for INSERT change items.',
          );
        }
        if (!isPlainObject(raw.proposedValue)) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'proposedValue must be a JSON object for INSERT change items.',
          );
        }

        const normalizedRecord: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(raw.proposedValue)) {
          const field = fieldMap.get(k);
          if (!field) {
            throw new AppError(
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
              `Field '${k}' in proposedValue does not exist in the schema.`,
            );
          }
          const normalizedVal = normalizeFieldValue(v, field.dataType);
          if (normalizedVal === null && !field.nullable) {
            throw new AppError(
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
              `Field '${k}' is not nullable.`,
            );
          }
          normalizedRecord[k] = normalizedVal;
        }

        for (const bkCol of schema.businessKeyColumns) {
          if (bkCol in normalizedRecord && normalizedRecord[bkCol] !== normalizedBk[bkCol]) {
            throw new AppError(
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
              `INSERT proposedValue.${bkCol} does not match businessKeyValues.${bkCol}.`,
            );
          }
          normalizedRecord[bkCol] = normalizedBk[bkCol];
        }

        proposedValue = normalizedRecord;
        if (needsOldValueLookup) {
          oldValue = null;
        }
      } else {
        // DELETE
        if (raw.fieldName !== undefined && raw.fieldName !== null) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'fieldName must be null or omitted for DELETE change items.',
          );
        }
        if (raw.proposedValue !== undefined && raw.proposedValue !== null) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'proposedValue must be null or omitted for DELETE change items.',
          );
        }
        proposedValue = null;
      }

      const key = itemCompositeKey(businessKeyHash, fieldName);
      deduped.set(key, {
        businessKeyHash,
        businessKeyValues: normalizedBk,
        changeType: raw.changeType,
        fieldName,
        oldValue: needsOldValueLookup ? null : oldValue,
        needsOldValueLookup:
          needsOldValueLookup && raw.changeType !== ChangeItemType.INSERT,
        proposedValue,
        source,
        reason,
      });
    }

    const prepared = Array.from(deduped.values());
    this.assertNoMixedGranularity(existingItems, prepared);

    const lookupItems = prepared.filter((i) => i.needsOldValueLookup);
    if (lookupItems.length > 0 && baseDatasetVersionId !== null) {
      const baseRecords = await this.lookupBaseRecordsByBusinessKeys(
        baseDatasetVersionId,
        schema,
        lookupItems.map((i) => i.businessKeyValues),
      );

      for (const item of lookupItems) {
        const baseRec = baseRecords.get(item.businessKeyHash);
        if (item.changeType === ChangeItemType.UPDATE && item.fieldName) {
          item.oldValue = baseRec ? (baseRec[item.fieldName] ?? null) : null;
        } else if (item.changeType === ChangeItemType.DELETE) {
          item.oldValue = baseRec ?? null;
        }
      }
    }

    return prepared;
  }

  private assertNoMixedGranularity(
    existingItems: Array<{ businessKeyHash: string; fieldName: string | null }>,
    incomingItems: Array<{ businessKeyHash: string; fieldName: string | null }>,
  ): void {
    const flags = new Map<string, { hasFieldLevel: boolean; hasRecordLevel: boolean }>();

    const record = (bkHash: string, fieldName: string | null) => {
      const entry = flags.get(bkHash) ?? { hasFieldLevel: false, hasRecordLevel: false };
      if (fieldName !== null) entry.hasFieldLevel = true;
      else entry.hasRecordLevel = true;
      flags.set(bkHash, entry);
    };

    for (const item of existingItems) record(item.businessKeyHash, item.fieldName);
    for (const item of incomingItems) record(item.businessKeyHash, item.fieldName);

    for (const [bkHash, state] of flags.entries()) {
      if (state.hasFieldLevel && state.hasRecordLevel) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Cannot mix field-level UPDATE with record-level INSERT/DELETE on the same business key within a change request.',
          { businessKeyHash: bkHash },
        );
      }
    }
  }

  private async lookupBaseRecordsByBusinessKeys(
    baseDatasetVersionId: string,
    schema: DatasetSchemaVersionDto,
    bkValuesList: Array<Record<string, unknown>>,
  ): Promise<Map<string, Record<string, unknown>>> {
    const result = new Map<string, Record<string, unknown>>();
    if (bkValuesList.length === 0) return result;

    const baseVersion = await this.versioningFacade.getVersionById(baseDatasetVersionId);
    if (!baseVersion?.s3Key) return result;

    const uniqueBks = new Map<string, Record<string, unknown>>();
    for (const bk of bkValuesList) {
      uniqueBks.set(computeBusinessKeyHash(bk), bk);
    }

    const bkCols = schema.businessKeyColumns;
    const predicates = Array.from(uniqueBks.values()).map((bk) => {
      const clauses = bkCols.map(
        (col) => `${quoteSqlIdent(col)} = ${formatSqlTypedLiteral(bk[col])}`,
      );
      return `(${clauses.join(' AND ')})`;
    });

    const s3Uri = `s3://${this.s3Service.bucket}/${baseVersion.s3Key}`;
    const fieldMap = new Map(schema.fieldsDefinition.map((f) => [f.name, f]));

    const rows = await this.duckDbHttpfs.withHttpfsConnection(
      async (conn) => {
        const reader = await conn.runAndReadAll(
          `SELECT * FROM read_parquet(${quoteSqlLiteral(s3Uri)}) WHERE ${predicates.join(' OR ')};`,
        );
        return reader.getRowObjectsJson() as Array<Record<string, unknown>>;
      },
      { loadHttpfs: true },
    );

    for (const row of rows) {
      const normalizedRow: Record<string, unknown> = {};
      for (const [col, val] of Object.entries(row)) {
        const field = fieldMap.get(col);
        normalizedRow[col] = field ? normalizeFieldValue(val, field.dataType) : val;
      }
      const bkObj: Record<string, unknown> = {};
      for (const bkCol of bkCols) {
        bkObj[bkCol] = normalizedRow[bkCol];
      }
      result.set(computeBusinessKeyHash(bkObj), normalizedRow);
    }

    return result;
  }

  private async getRawByIdOrThrow(
    crId: string,
    tx?: TransactionContext,
  ): Promise<typeof changeRequests.$inferSelect> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(changeRequests)
      .where(eq(changeRequests.id, crId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Change request not found.',
      );
    }
    return row;
  }

  private async resolveDatasetScope(
    datasetId: string,
    tx?: TransactionContext,
  ): Promise<{ projectId: string; organizationId: string }> {
    const projectId = await this.datasetFacade.resolveProjectIdForDataset(datasetId, tx);
    if (!projectId) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
    }
    const project = await this.workspaceFacade.getProjectById(projectId, tx);
    if (!project) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
    }
    return { projectId: project.id, organizationId: project.organizationId };
  }

  private toManualItemDto(
    row: typeof changeRequestItems.$inferSelect,
  ): ManualChangeRequestItemDto {
    return {
      id: row.id,
      changeRequestId: row.changeRequestId,
      businessKeyHash: row.businessKeyHash,
      businessKeyValues: row.businessKeyValues as Record<string, unknown>,
      changeType: row.changeType as ChangeItemType,
      fieldName: row.fieldName,
      oldValue: row.oldValue,
      proposedValue: row.proposedValue,
      source: row.source,
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
