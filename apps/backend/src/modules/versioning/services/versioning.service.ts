import {
  type DatasetVersionChangeRequestProvenanceDto,
  type DatasetVersionChangeSetProvenanceDto,
  type DatasetVersionChangeSummaryDto,
  type DatasetVersionChangesDto,
  type DatasetVersionDetailDto,
  type DatasetVersionDto,
  type DatasetVersionExecutionProvenanceDto,
  DatasetVersionOperationType,
  type DatasetVersionProvenanceDto,
  type DatasetVersionStatus,
  ErrorCode,
  type OffsetPaginationMeta,
  type QueryVersionRowsRequestDto,
  type QueryVersionRowsResponseDto,
  SystemConfigKey,
  type UserSummaryDto,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { type SQL, and, desc, eq, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import { datasetVersions } from '../../../core/infrastructure/database/schema/versioning.schema';
import { DuckDbHttpfsService } from '../../../core/infrastructure/duckdb/duckdb.module';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import {
  ChangeManagementFacade,
  type RawCrProvenance,
} from '../../change-management/facades/change-management.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import { PipelineFacade } from '../../pipeline/facades/pipeline.facade';
import { type ListVersionsQueryInput } from '../dto/versioning.dto';
import { VersioningFacade } from '../facades/versioning.facade';
import {
  buildParquetSourceSql,
  buildVersionRowsQuerySql,
  normalizeDuckDbVersionRows,
} from './versioning-query.helper';

type DatasetVersionRow = typeof datasetVersions.$inferSelect;

@Injectable()
export class VersioningService {
  constructor(
    private readonly database: DatabaseService,
    private readonly s3Service: S3Service,
    private readonly duckDbHttpfs: DuckDbHttpfsService,
    private readonly versioningFacade: VersioningFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => IamFacade))
    private readonly iamFacade: IamFacade,
    @Inject(forwardRef(() => ConfigFacade))
    private readonly configFacade: ConfigFacade,
    @Inject(forwardRef(() => ChangeManagementFacade))
    private readonly changeManagementFacade: ChangeManagementFacade,
    @Inject(forwardRef(() => PipelineFacade))
    private readonly pipelineFacade: PipelineFacade,
  ) {}

  async listVersions(
    datasetId: string,
    query: ListVersionsQueryInput,
  ): Promise<{ data: DatasetVersionDto[]; meta: OffsetPaginationMeta }> {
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

    const conditions: SQL[] = [eq(datasetVersions.datasetId, datasetId)];
    if (query.status !== undefined) {
      conditions.push(eq(datasetVersions.status, query.status));
    }
    if (query.operationType !== undefined) {
      conditions.push(eq(datasetVersions.operationType, query.operationType));
    }
    if (query.isOutdated !== undefined) {
      conditions.push(eq(datasetVersions.isOutdated, query.isOutdated));
    }

    const whereClause = and(...conditions)!;
    const offset = (page - 1) * limit;

    const [countRows, rows] = await Promise.all([
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(datasetVersions)
        .where(whereClause),
      this.database.db
        .select()
        .from(datasetVersions)
        .where(whereClause)
        .orderBy(desc(datasetVersions.versionNumber))
        .limit(limit)
        .offset(offset),
    ]);

    const total = countRows[0]?.count ?? 0;

    const [schemaMap, userMap] = await Promise.all([
      this.datasetFacade.getSchemaVersionSummariesByIds(rows.map((r) => r.schemaVersionId)),
      this.iamFacade.getUsersByIds(rows.map((r) => r.createdBy)),
    ]);

    const data = rows.map((row) =>
      this.toDatasetVersionDto(
        row,
        schemaMap.get(row.schemaVersionId)?.versionNumber,
        userMap.get(row.createdBy),
      ),
    );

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

  async getVersionDetail(versionId: string): Promise<DatasetVersionDetailDto> {
    const row = await this.getVersionRowOrThrow(versionId);

    const [schemaVersion, parentMap, creatorMap, provenance] = await Promise.all([
      this.datasetFacade.getSchemaVersionById(row.schemaVersionId),
      row.parentVersionId
        ? this.versioningFacade.getVersionSummariesByIds([row.parentVersionId])
        : Promise.resolve(new Map()),
      this.iamFacade.getUsersByIds([row.createdBy]),
      this.buildProvenance(row),
    ]);

    if (!schemaVersion) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Schema version not found.',
      );
    }

    const baseDto = this.toDatasetVersionDto(
      row,
      schemaVersion.versionNumber,
      creatorMap.get(row.createdBy),
    );

    return {
      ...baseDto,
      parentVersion: row.parentVersionId ? (parentMap.get(row.parentVersionId) ?? null) : null,
      schemaVersion,
      provenance,
    };
  }

  async getVersionChanges(versionId: string): Promise<DatasetVersionChangesDto> {
    const row = await this.getVersionRowOrThrow(versionId);

    const [parentMap, schemaSummaryMap, provenance] = await Promise.all([
      row.parentVersionId
        ? this.versioningFacade.getVersionSummariesByIds([row.parentVersionId])
        : Promise.resolve(new Map()),
      this.datasetFacade.getSchemaVersionSummariesByIds([row.schemaVersionId]),
      this.buildProvenance(row),
    ]);

    const parentVersion = row.parentVersionId
      ? (parentMap.get(row.parentVersionId) ?? null)
      : null;

    return {
      versionId: row.id,
      datasetId: row.datasetId,
      versionNumber: row.versionNumber,
      parentVersionId: row.parentVersionId,
      parentVersion,
      schemaVersionId: row.schemaVersionId,
      schemaVersionNumber: schemaSummaryMap.get(row.schemaVersionId)?.versionNumber,
      schemaChangedFromParent:
        parentVersion !== null ? parentVersion.schemaVersionId !== row.schemaVersionId : false,
      operationType: row.operationType as DatasetVersionOperationType,
      changeSummary:
        (row.changeSummary as DatasetVersionChangeSummaryDto | Record<string, unknown> | null) ??
        null,
      provenance,
    };
  }

  async queryVersionRows(
    versionId: string,
    body: QueryVersionRowsRequestDto,
  ): Promise<{ data: QueryVersionRowsResponseDto; meta: OffsetPaginationMeta }> {
    const row = await this.getVersionRowOrThrow(versionId);

    const [defaultLimitRaw, maxLimitRaw, schema] = await Promise.all([
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DATA_DEFAULT_LIMIT),
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DATA_MAX_LIMIT),
      this.datasetFacade.getSchemaVersionById(row.schemaVersionId),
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

    const s3Uri = `s3://${this.s3Service.bucket}/${row.s3Key}`;
    const built = buildVersionRowsQuerySql({
      parquetSourceSql: buildParquetSourceSql(s3Uri),
      schema,
      query: body,
      page,
      limit,
    });

    if (row.recordCount === 0) {
      return {
        data: {
          versionId: row.id,
          datasetId: row.datasetId,
          schemaVersionId: row.schemaVersionId,
          businessKeyColumns: schema.businessKeyColumns,
          columns: built.projectedColumns,
          rows: [],
        },
        meta: {
          page,
          limit,
          total: 0,
          totalPages: 0,
        },
      };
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

    const rows = normalizeDuckDbVersionRows(rawRows, schema, built.projectedColumns);

    return {
      data: {
        versionId: row.id,
        datasetId: row.datasetId,
        schemaVersionId: row.schemaVersionId,
        businessKeyColumns: schema.businessKeyColumns,
        columns: built.projectedColumns,
        rows,
      },
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  private async getVersionRowOrThrow(versionId: string): Promise<DatasetVersionRow> {
    const rows = await this.database.db
      .select()
      .from(datasetVersions)
      .where(eq(datasetVersions.id, versionId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Dataset version not found.',
      );
    }
    return row;
  }

  private toDatasetVersionDto(
    row: DatasetVersionRow,
    schemaVersionNumber?: number,
    creator?: UserSummaryDto,
  ): DatasetVersionDto {
    return {
      id: row.id,
      datasetId: row.datasetId,
      versionNumber: row.versionNumber,
      parentVersionId: row.parentVersionId,
      schemaVersionId: row.schemaVersionId,
      schemaVersionNumber,
      operationType: row.operationType as DatasetVersionOperationType,
      sourceChangeRequestId: row.sourceChangeRequestId,
      sourceChangeSetId: row.sourceChangeSetId,
      sourceExecutionId: row.sourceExecutionId,
      transformationVersionId: row.transformationVersionId,
      contentHash: row.contentHash,
      recordCount: row.recordCount,
      status: row.status as DatasetVersionStatus,
      isOutdated: row.isOutdated,
      outdatedAt: row.outdatedAt ? row.outdatedAt.toISOString() : null,
      changeSummary:
        (row.changeSummary as DatasetVersionChangeSummaryDto | Record<string, unknown> | null) ??
        null,
      createdBy: row.createdBy,
      createdByName: creator?.fullName,
      createdByEmail: creator?.email,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private toCrProvenanceDto(
    raw: RawCrProvenance,
    userMap: Map<string, UserSummaryDto>,
  ): DatasetVersionChangeRequestProvenanceDto {
    const requester = userMap.get(raw.requesterId);
    return {
      id: raw.id,
      sourceType: raw.sourceType,
      status: raw.status,
      requesterId: raw.requesterId,
      requesterName: requester?.fullName,
      requesterEmail: requester?.email,
      requestReason: raw.requestReason,
      sourceBatchId: raw.sourceBatchId,
      reconciliationId: raw.reconciliationId,
      submittedAt: raw.submittedAt,
      createdAt: raw.createdAt,
      itemsQueryEndpoint: `/api/v1/change-requests/${raw.id}/items/query`,
    };
  }

  private async buildProvenance(row: DatasetVersionRow): Promise<DatasetVersionProvenanceDto> {
    const operationType = row.operationType as DatasetVersionOperationType;

    if (operationType === DatasetVersionOperationType.CR_APPLY) {
      let changeRequest: DatasetVersionChangeRequestProvenanceDto | null = null;
      if (row.sourceChangeRequestId) {
        const crMap = await this.changeManagementFacade.getChangeRequestProvenanceByIds([
          row.sourceChangeRequestId,
        ]);
        const rawCr = crMap.get(row.sourceChangeRequestId);
        if (rawCr) {
          const userMap = await this.iamFacade.getUsersByIds([rawCr.requesterId]);
          changeRequest = this.toCrProvenanceDto(rawCr, userMap);
        }
      }
      return {
        operationType,
        changeRequest,
        changeSet: null,
        execution: null,
      };
    }

    if (operationType === DatasetVersionOperationType.CS_APPLY) {
      let changeSet: DatasetVersionChangeSetProvenanceDto | null = null;
      if (row.sourceChangeSetId) {
        const rawCs = await this.changeManagementFacade.getChangeSetProvenanceById(
          row.sourceChangeSetId,
        );
        if (rawCs) {
          const userIds = [
            rawCs.createdBy,
            ...rawCs.appliedChangeRequests.map((cr) => cr.requesterId),
          ];
          const userMap = await this.iamFacade.getUsersByIds(userIds);
          const creator = userMap.get(rawCs.createdBy);
          changeSet = {
            id: rawCs.id,
            status: rawCs.status,
            createdBy: rawCs.createdBy,
            createdByName: creator?.fullName,
            createdByEmail: creator?.email,
            submittedAt: rawCs.submittedAt,
            createdAt: rawCs.createdAt,
            appliedChangeRequests: rawCs.appliedChangeRequests.map((cr) =>
              this.toCrProvenanceDto(cr, userMap),
            ),
          };
        }
      }
      return {
        operationType,
        changeRequest: null,
        changeSet,
        execution: null,
      };
    }

    let execution: DatasetVersionExecutionProvenanceDto | null = null;
    if (row.sourceExecutionId) {
      const rawExec = await this.pipelineFacade.getExecutionProvenanceById(row.sourceExecutionId);
      if (rawExec) {
        const userMap = rawExec.executedBy
          ? await this.iamFacade.getUsersByIds([rawExec.executedBy])
          : new Map<string, UserSummaryDto>();
        const executor = rawExec.executedBy ? userMap.get(rawExec.executedBy) : undefined;
        execution = {
          id: rawExec.id,
          pipelineVersionId: rawExec.pipelineVersionId,
          transformerNodeId: rawExec.transformerNodeId,
          transformationVersionId: rawExec.transformationVersionId,
          executedBy: rawExec.executedBy,
          executedByName: executor?.fullName,
          executedAt: rawExec.executedAt,
        };
      }
    }

    return {
      operationType,
      changeRequest: null,
      changeSet: null,
      execution,
    };
  }
}
