import {
  AuditActorType,
  type CreateDataSourceRequestDto,
  type CreateDatasetRequestDto,
  type DataSourceDto,
  DataSourceStatus,
  type DatasetDto,
  DatasetStatus,
  ErrorCode,
  type UpdateDataSourceRequestDto,
  type UpdateDatasetRequestDto,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { type SQL, and, desc, eq, ne, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  dataSources,
  datasets,
} from '../../../core/infrastructure/database/schema/dataset.schema';
import { IdempotencyService } from '../../../core/infrastructure/idempotency/idempotency.module';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import { DatasetFacade } from '../facades/dataset.facade';

@Injectable()
export class DatasetsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly datasetFacade: DatasetFacade,
    private readonly auditFacade: AuditFacade,
    private readonly idempotencyService: IdempotencyService,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  async listDatasets(params: {
    projectId: string;
    domainType?: string;
    status?: DatasetStatus;
    page: number;
    limit: number;
  }): Promise<{ items: DatasetDto[]; total: number }> {
    const conditions: SQL[] = [eq(datasets.projectId, params.projectId)];
    if (params.domainType) {
      conditions.push(eq(datasets.domainType, params.domainType));
    }
    if (params.status) {
      conditions.push(eq(datasets.status, params.status));
    }

    const where = and(...conditions);
    const offset = (params.page - 1) * params.limit;

    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(datasets)
        .where(where)
        .orderBy(desc(datasets.createdAt), desc(datasets.id))
        .limit(params.limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(datasets)
        .where(where),
    ]);

    const items = await this.datasetFacade.hydrateDatasetDtos(rows);
    return { items, total: countRows[0]?.count ?? 0 };
  }

  async getDataset(datasetId: string): Promise<DatasetDto> {
    const dto = await this.datasetFacade.getDatasetById(datasetId);
    if (!dto) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
    }
    return dto;
  }

  async createDataset(params: {
    dto: CreateDatasetRequestDto;
    actorId: string;
    correlationId?: string;
    idempotencyRecordId?: string;
  }): Promise<DatasetDto> {
    const code = params.dto.code.trim();
    return this.database.withTransaction(async (tx) => {
      const project = await this.workspaceFacade.getProjectById(params.dto.projectId, tx);
      if (!project) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
      }

      const conflict = await tx.db
        .select({ id: datasets.id })
        .from(datasets)
        .where(
          and(
            eq(datasets.projectId, params.dto.projectId),
            eq(datasets.code, code),
            ne(datasets.status, DatasetStatus.ARCHIVED),
          ),
        )
        .limit(1);
      if (conflict.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DUPLICATE_RESOURCE_CODE,
          `Dataset code '${code}' is already in use in this project.`,
        );
      }

      const inserted = await tx.db
        .insert(datasets)
        .values({
          projectId: params.dto.projectId,
          code,
          name: params.dto.name.trim(),
          domainType: params.dto.domainType.trim(),
          description: params.dto.description ?? null,
          status: DatasetStatus.ACTIVE,
          createdBy: params.actorId,
        })
        .returning();
      const created = inserted[0]!;

      const [result] = await this.datasetFacade.hydrateDatasetDtos([created], tx);

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'DATASET_CREATED',
          resourceType: 'dataset',
          resourceId: created.id,
          afterValue: {
            code: created.code,
            name: created.name,
            domainType: created.domainType,
            status: created.status,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      if (params.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          params.idempotencyRecordId,
          HttpStatus.CREATED,
          { data: result },
          tx,
        );
      }

      return result!;
    });
  }

  async updateDataset(params: {
    datasetId: string;
    dto: UpdateDatasetRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<DatasetDto> {
    return this.database.withTransaction(async (tx) => {
      const existingRows = await tx.db
        .select()
        .from(datasets)
        .where(eq(datasets.id, params.datasetId))
        .limit(1);
      const existing = existingRows[0];
      if (!existing) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
      }

      const project = await this.workspaceFacade.getProjectById(existing.projectId, tx);

      if (
        params.dto.status === DatasetStatus.ACTIVE &&
        existing.status === DatasetStatus.ARCHIVED
      ) {
        const conflict = await tx.db
          .select({ id: datasets.id })
          .from(datasets)
          .where(
            and(
              eq(datasets.projectId, existing.projectId),
              eq(datasets.code, existing.code),
              ne(datasets.status, DatasetStatus.ARCHIVED),
              ne(datasets.id, existing.id),
            ),
          )
          .limit(1);
        if (conflict.length > 0) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ErrorCode.DUPLICATE_RESOURCE_CODE,
            `Cannot reactivate dataset: active code '${existing.code}' already exists in this project.`,
          );
        }
      }

      const updatedRows = await tx.db
        .update(datasets)
        .set({
          name: params.dto.name !== undefined ? params.dto.name.trim() : existing.name,
          domainType:
            params.dto.domainType !== undefined ? params.dto.domainType.trim() : existing.domainType,
          description:
            params.dto.description !== undefined ? params.dto.description : existing.description,
          status: params.dto.status ?? existing.status,
          updatedAt: new Date(),
        })
        .where(eq(datasets.id, params.datasetId))
        .returning();
      const updated = updatedRows[0]!;

      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: existing.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'DATASET_UPDATED',
          resourceType: 'dataset',
          resourceId: updated.id,
          beforeValue: {
            name: existing.name,
            domainType: existing.domainType,
            description: existing.description,
            status: existing.status,
          },
          afterValue: {
            name: updated.name,
            domainType: updated.domainType,
            description: updated.description,
            status: updated.status,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      const [result] = await this.datasetFacade.hydrateDatasetDtos([updated], tx);
      return result!;
    });
  }

  // --- Data Sources ---

  async listDataSources(params: {
    projectId: string;
    status?: DataSourceStatus;
    page: number;
    limit: number;
  }): Promise<{ items: DataSourceDto[]; total: number }> {
    const conditions: SQL[] = [eq(dataSources.projectId, params.projectId)];
    if (params.status) {
      conditions.push(eq(dataSources.status, params.status));
    }

    const where = and(...conditions);
    const offset = (params.page - 1) * params.limit;

    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(dataSources)
        .where(where)
        .orderBy(desc(dataSources.createdAt), desc(dataSources.id))
        .limit(params.limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(dataSources)
        .where(where),
    ]);

    return {
      items: rows.map((r) => this.datasetFacade.toDataSourceDto(r)),
      total: countRows[0]?.count ?? 0,
    };
  }

  async createDataSource(params: {
    dto: CreateDataSourceRequestDto;
    actorId: string;
    correlationId?: string;
    idempotencyRecordId?: string;
  }): Promise<DataSourceDto> {
    const code = params.dto.code.trim();
    return this.database.withTransaction(async (tx) => {
      const project = await this.workspaceFacade.getProjectById(params.dto.projectId, tx);
      if (!project) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
      }

      const conflict = await tx.db
        .select({ id: dataSources.id })
        .from(dataSources)
        .where(
          and(
            eq(dataSources.projectId, params.dto.projectId),
            eq(dataSources.code, code),
            ne(dataSources.status, DataSourceStatus.ARCHIVED),
          ),
        )
        .limit(1);
      if (conflict.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DUPLICATE_RESOURCE_CODE,
          `Data source code '${code}' is already in use in this project.`,
        );
      }

      const inserted = await tx.db
        .insert(dataSources)
        .values({
          projectId: params.dto.projectId,
          code,
          name: params.dto.name.trim(),
          sourceType: params.dto.sourceType.trim(),
          description: params.dto.description ?? null,
          status: DataSourceStatus.ACTIVE,
          createdBy: params.actorId,
        })
        .returning();
      const created = inserted[0]!;
      const result = this.datasetFacade.toDataSourceDto(created);

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'DATA_SOURCE_CREATED',
          resourceType: 'data_source',
          resourceId: created.id,
          afterValue: {
            code: created.code,
            name: created.name,
            sourceType: created.sourceType,
            status: created.status,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      if (params.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          params.idempotencyRecordId,
          HttpStatus.CREATED,
          { data: result },
          tx,
        );
      }

      return result;
    });
  }

  async updateDataSource(params: {
    dataSourceId: string;
    dto: UpdateDataSourceRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<DataSourceDto> {
    return this.database.withTransaction(async (tx) => {
      const existingRows = await tx.db
        .select()
        .from(dataSources)
        .where(eq(dataSources.id, params.dataSourceId))
        .limit(1);
      const existing = existingRows[0];
      if (!existing) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Data source not found.',
        );
      }

      const project = await this.workspaceFacade.getProjectById(existing.projectId, tx);

      if (
        params.dto.status === DataSourceStatus.ACTIVE &&
        existing.status === DataSourceStatus.ARCHIVED
      ) {
        const conflict = await tx.db
          .select({ id: dataSources.id })
          .from(dataSources)
          .where(
            and(
              eq(dataSources.projectId, existing.projectId),
              eq(dataSources.code, existing.code),
              ne(dataSources.status, DataSourceStatus.ARCHIVED),
              ne(dataSources.id, existing.id),
            ),
          )
          .limit(1);
        if (conflict.length > 0) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ErrorCode.DUPLICATE_RESOURCE_CODE,
            `Cannot reactivate data source: active code '${existing.code}' already exists in this project.`,
          );
        }
      }

      const updatedRows = await tx.db
        .update(dataSources)
        .set({
          name: params.dto.name !== undefined ? params.dto.name.trim() : existing.name,
          sourceType:
            params.dto.sourceType !== undefined ? params.dto.sourceType.trim() : existing.sourceType,
          description:
            params.dto.description !== undefined ? params.dto.description : existing.description,
          status: params.dto.status ?? existing.status,
          updatedAt: new Date(),
        })
        .where(eq(dataSources.id, params.dataSourceId))
        .returning();
      const updated = updatedRows[0]!;

      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: existing.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'DATA_SOURCE_UPDATED',
          resourceType: 'data_source',
          resourceId: updated.id,
          beforeValue: {
            name: existing.name,
            sourceType: existing.sourceType,
            description: existing.description,
            status: existing.status,
          },
          afterValue: {
            name: updated.name,
            sourceType: updated.sourceType,
            description: updated.description,
            status: updated.status,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return this.datasetFacade.toDataSourceDto(updated);
    });
  }
}
