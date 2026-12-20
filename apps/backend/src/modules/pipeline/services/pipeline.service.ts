import {
  AuditActorType,
  EntityStatus,
  ErrorCode,
  type OffsetPaginationMeta,
  type PipelineDto,
  PipelineNodeType,
  RuntimeImageStatus,
  SystemConfigKey,
  type TransformationDependencyManifest,
  type TransformationInputContract,
  type TransformationOutputContract,
  type TransformationVersionDto,
  type TransformationVersionSummaryDto,
  type TransformerNodeDto,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { type SQL, and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  pipelineNodes,
  pipelineVersionNodes,
  pipelineVersions,
  pipelines,
  transformationVersions,
  transformations,
} from '../../../core/infrastructure/database/schema/pipeline.schema';
import { IdempotencyService } from '../../../core/infrastructure/idempotency/idempotency.module';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import {
  type CreatePipelineBodyInput,
  type CreateTransformationVersionBodyInput,
  type CreateTransformerNodeBodyInput,
  type ListPipelinesQueryInput,
  type ListTransformationVersionsQueryInput,
  type UpdatePipelineBodyInput,
} from '../dto/pipeline.dto';
import {
  assertDependencyManifestAllowed,
  assertValidContracts,
} from './transformation-guard.helper';

export interface MutationContext {
  actorId: string;
  correlationId?: string;
  idempotencyRecordId?: string;
}

@Injectable()
export class PipelineService {
  constructor(
    private readonly database: DatabaseService,
    private readonly auditFacade: AuditFacade,
    private readonly configFacade: ConfigFacade,
    private readonly iamFacade: IamFacade,
    private readonly idempotencyService: IdempotencyService,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
  ) {}

  private async resolvePaginationLimit(requestedLimit?: number): Promise<number> {
    const [maxCfg, defaultCfg] = await Promise.all([
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_MAX_LIMIT),
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DEFAULT_LIMIT),
    ]);
    const maxLimit = typeof maxCfg === 'number' && maxCfg > 0 ? maxCfg : 100;
    const defaultLimit = typeof defaultCfg === 'number' && defaultCfg > 0 ? defaultCfg : 20;
    const raw = requestedLimit ?? defaultLimit;
    return Math.min(Math.max(1, raw), maxLimit);
  }

  private async hydratePipelines(
    rows: Array<typeof pipelines.$inferSelect>,
  ): Promise<PipelineDto[]> {
    if (rows.length === 0) return [];

    const pipelineIds = rows.map((r) => r.id);
    const activeVersionIds = rows
      .map((r) => r.activeVersionId)
      .filter((id): id is string => id !== null);

    const [versionRows, nodeCounts] = await Promise.all([
      activeVersionIds.length > 0
        ? this.database.db
            .select({ id: pipelineVersions.id, versionNumber: pipelineVersions.versionNumber })
            .from(pipelineVersions)
            .where(inArray(pipelineVersions.id, activeVersionIds))
        : Promise.resolve([]),
      this.database.db
        .select({
          pipelineId: pipelineNodes.pipelineId,
          count: sql<number>`count(*)::int`,
        })
        .from(pipelineNodes)
        .where(
          and(
            inArray(pipelineNodes.pipelineId, pipelineIds),
            eq(pipelineNodes.nodeType, PipelineNodeType.TRANSFORMER_NODE),
            eq(pipelineNodes.status, EntityStatus.ACTIVE),
          ),
        )
        .groupBy(pipelineNodes.pipelineId),
    ]);

    const versionNumberById = new Map(versionRows.map((v) => [v.id, v.versionNumber]));
    const countByPipelineId = new Map(nodeCounts.map((c) => [c.pipelineId, c.count]));

    return rows.map((row) => ({
      id: row.id,
      projectId: row.projectId,
      code: row.code,
      name: row.name,
      description: row.description,
      status: row.status as EntityStatus,
      activeVersionId: row.activeVersionId,
      activeVersionNumber: row.activeVersionId
        ? (versionNumberById.get(row.activeVersionId) ?? null)
        : null,
      transformerCount: countByPipelineId.get(row.id) ?? 0,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async listPipelines(
    query: ListPipelinesQueryInput,
  ): Promise<{ data: PipelineDto[]; meta: OffsetPaginationMeta }> {
    const limit = await this.resolvePaginationLimit(query.limit);
    const offset = (query.page - 1) * limit;

    const conditions: SQL[] = [eq(pipelines.projectId, query.projectId)];
    if (query.status) {
      conditions.push(eq(pipelines.status, query.status));
    }
    const whereClause = and(...conditions);

    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(pipelines)
        .where(whereClause)
        .orderBy(desc(pipelines.createdAt), desc(pipelines.id))
        .limit(limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(pipelines)
        .where(whereClause),
    ]);

    const total = countRows[0]?.count ?? 0;
    const data = await this.hydratePipelines(rows);
    return {
      data,
      meta: {
        page: query.page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async createPipeline(
    input: CreatePipelineBodyInput,
    ctx: MutationContext,
  ): Promise<PipelineDto> {
    const project = await this.workspaceFacade.getProjectById(input.projectId);
    if (!project) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
    }

    const duplicate = await this.database.db
      .select({ id: pipelines.id })
      .from(pipelines)
      .where(
        and(
          eq(pipelines.projectId, input.projectId),
          eq(pipelines.code, input.code),
          ne(pipelines.status, EntityStatus.ARCHIVED),
        ),
      )
      .limit(1);

    if (duplicate.length > 0) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.DUPLICATE_RESOURCE_CODE,
        `Active pipeline with code '${input.code}' already exists in this project.`,
      );
    }

    return this.database.withTransaction(async (tx) => {
      const [insertedPipeline] = await tx.db
        .insert(pipelines)
        .values({
          projectId: input.projectId,
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          status: EntityStatus.ACTIVE,
          createdBy: ctx.actorId,
        })
        .returning();

      const [v1] = await tx.db
        .insert(pipelineVersions)
        .values({
          pipelineId: insertedPipeline!.id,
          versionNumber: 1,
          status: EntityStatus.ACTIVE,
          createdBy: ctx.actorId,
        })
        .returning();

      const [updatedPipeline] = await tx.db
        .update(pipelines)
        .set({ activeVersionId: v1!.id })
        .where(eq(pipelines.id, insertedPipeline!.id))
        .returning();

      const row = updatedPipeline!;
      const dto: PipelineDto = {
        id: row.id,
        projectId: row.projectId,
        code: row.code,
        name: row.name,
        description: row.description,
        status: row.status as EntityStatus,
        activeVersionId: v1!.id,
        activeVersionNumber: v1!.versionNumber,
        transformerCount: 0,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorType: AuditActorType.USER,
          actorId: ctx.actorId,
          action: 'PIPELINE_CREATED',
          resourceType: 'PIPELINE',
          resourceId: row.id,
          afterValue: {
            code: row.code,
            name: row.name,
            status: row.status,
            activeVersionId: v1!.id,
          },
          correlationId: ctx.correlationId ?? null,
        },
        tx,
      );

      if (ctx.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          ctx.idempotencyRecordId,
          HttpStatus.CREATED,
          { data: dto },
          tx,
        );
      }

      return dto;
    });
  }

  async getPipelineById(pipelineId: string): Promise<PipelineDto> {
    const rows = await this.database.db
      .select()
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!rows[0]) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Pipeline not found.');
    }
    const [dto] = await this.hydratePipelines(rows);
    return dto!;
  }

  async updatePipeline(
    pipelineId: string,
    input: UpdatePipelineBodyInput,
    ctx: MutationContext,
  ): Promise<PipelineDto> {
    const existingRows = await this.database.db
      .select()
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Pipeline not found.');
    }

    if (input.status === EntityStatus.ACTIVE && existing.status === EntityStatus.ARCHIVED) {
      const conflict = await this.database.db
        .select({ id: pipelines.id })
        .from(pipelines)
        .where(
          and(
            eq(pipelines.projectId, existing.projectId),
            eq(pipelines.code, existing.code),
            ne(pipelines.status, EntityStatus.ARCHIVED),
            ne(pipelines.id, existing.id),
          ),
        )
        .limit(1);
      if (conflict.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DUPLICATE_RESOURCE_CODE,
          `Another active pipeline with code '${existing.code}' already exists in this project.`,
        );
      }
    }

    const project = await this.workspaceFacade.getProjectById(existing.projectId);

    const updated = await this.database.withTransaction(async (tx) => {
      const [row] = await tx.db
        .update(pipelines)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          updatedAt: new Date(),
        })
        .where(eq(pipelines.id, pipelineId))
        .returning();

      const action =
        input.status === EntityStatus.ARCHIVED && existing.status !== EntityStatus.ARCHIVED
          ? 'PIPELINE_ARCHIVED'
          : 'PIPELINE_UPDATED';

      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: existing.projectId,
          actorType: AuditActorType.USER,
          actorId: ctx.actorId,
          action,
          resourceType: 'PIPELINE',
          resourceId: pipelineId,
          beforeValue: {
            name: existing.name,
            description: existing.description,
            status: existing.status,
          },
          afterValue: {
            name: row!.name,
            description: row!.description,
            status: row!.status,
          },
          correlationId: ctx.correlationId ?? null,
        },
        tx,
      );

      return row!;
    });

    const [dto] = await this.hydratePipelines([updated]);
    return dto!;
  }

  async listTransformerNodes(pipelineId: string): Promise<TransformerNodeDto[]> {
    const pipelineExists = await this.database.db
      .select({ id: pipelines.id })
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipelineExists[0]) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Pipeline not found.');
    }

    const rows = await this.database.db
      .select({
        node: pipelineNodes,
        transformationId: transformations.id,
        latestVersionId: transformations.latestVersionId,
      })
      .from(pipelineNodes)
      .innerJoin(transformations, eq(transformations.transformerNodeId, pipelineNodes.id))
      .where(
        and(
          eq(pipelineNodes.pipelineId, pipelineId),
          eq(pipelineNodes.nodeType, PipelineNodeType.TRANSFORMER_NODE),
        ),
      )
      .orderBy(asc(pipelineNodes.createdAt), asc(pipelineNodes.id));

    const latestVersionIds = rows
      .map((r) => r.latestVersionId)
      .filter((id): id is string => id !== null);

    const versionRows =
      latestVersionIds.length > 0
        ? await this.database.db
            .select()
            .from(transformationVersions)
            .where(inArray(transformationVersions.id, latestVersionIds))
        : [];

    const versionMap = new Map<string, TransformationVersionSummaryDto>(
      versionRows.map((v) => [
        v.id,
        {
          id: v.id,
          transformationId: v.transformationId,
          versionNumber: v.versionNumber,
          runtimeImageId: v.runtimeImageId,
          runtimeImageTag: v.runtimeImageTag,
          status: v.status as EntityStatus,
          createdBy: v.createdBy,
          createdAt: v.createdAt.toISOString(),
        },
      ]),
    );

    return rows.map(({ node, transformationId, latestVersionId }) => {
      const latestVersion = latestVersionId ? (versionMap.get(latestVersionId) ?? null) : null;
      return {
        id: node.id,
        pipelineId: node.pipelineId,
        nodeKey: node.nodeKey,
        nodeType: 'TRANSFORMER_NODE',
        name: node.name,
        posX: node.posX,
        posY: node.posY,
        status: node.status as EntityStatus,
        transformationId,
        latestVersionId,
        latestVersionNumber: latestVersion?.versionNumber ?? null,
        latestVersion,
        createdAt: node.createdAt.toISOString(),
        updatedAt: node.updatedAt.toISOString(),
      };
    });
  }

  async createTransformerNode(
    pipelineId: string,
    input: CreateTransformerNodeBodyInput,
    ctx: MutationContext,
  ): Promise<TransformerNodeDto> {
    const pipelineRows = await this.database.db
      .select()
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    const pipeline = pipelineRows[0];
    if (!pipeline) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Pipeline not found.');
    }
    if (pipeline.status !== EntityStatus.ACTIVE || !pipeline.activeVersionId) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Cannot add transformer node to an archived or inactive pipeline.',
      );
    }

    const configuredMax = await this.configFacade.getEffectiveProjectConfigValue<number>(
      pipeline.projectId,
      SystemConfigKey.PIPELINE_MAX_DAG_NODES,
    );
    const maxNodes = typeof configuredMax === 'number' && configuredMax > 0 ? configuredMax : 100;

    const [activeCountRow, duplicateKeyRow, project] = await Promise.all([
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(pipelineNodes)
        .where(
          and(
            eq(pipelineNodes.pipelineId, pipelineId),
            eq(pipelineNodes.status, EntityStatus.ACTIVE),
          ),
        ),
      this.database.db
        .select({ id: pipelineNodes.id })
        .from(pipelineNodes)
        .where(and(eq(pipelineNodes.pipelineId, pipelineId), eq(pipelineNodes.nodeKey, input.nodeKey)))
        .limit(1),
      this.workspaceFacade.getProjectById(pipeline.projectId),
    ]);

    const activeCount = activeCountRow[0]?.count ?? 0;
    if (activeCount >= maxNodes) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.DAG_NODE_LIMIT_EXCEEDED,
        `Pipeline has reached the maximum allowed active nodes (${maxNodes}).`,
        { activeCount, maxNodes },
      );
    }

    if (duplicateKeyRow.length > 0) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.DUPLICATE_RESOURCE_CODE,
        `Node key '${input.nodeKey}' already exists in this pipeline.`,
      );
    }

    const activeVersionId = pipeline.activeVersionId;

    return this.database.withTransaction(async (tx) => {
      const [node] = await tx.db
        .insert(pipelineNodes)
        .values({
          pipelineId,
          nodeKey: input.nodeKey,
          nodeType: PipelineNodeType.TRANSFORMER_NODE,
          datasetId: null,
          name: input.name,
          posX: input.posX ?? 0,
          posY: input.posY ?? 0,
          status: EntityStatus.ACTIVE,
        })
        .returning();

      const [transformation] = await tx.db
        .insert(transformations)
        .values({
          transformerNodeId: node!.id,
          createdBy: ctx.actorId,
        })
        .returning();

      await tx.db.insert(pipelineVersionNodes).values({
        pipelineVersionId: activeVersionId,
        pipelineNodeId: node!.id,
        nodeType: PipelineNodeType.TRANSFORMER_NODE,
        datasetId: null,
        transformationVersionId: null,
        nodeName: input.name,
      });

      const dto: TransformerNodeDto = {
        id: node!.id,
        pipelineId: node!.pipelineId,
        nodeKey: node!.nodeKey,
        nodeType: 'TRANSFORMER_NODE',
        name: node!.name,
        posX: node!.posX,
        posY: node!.posY,
        status: node!.status as EntityStatus,
        transformationId: transformation!.id,
        latestVersionId: null,
        latestVersionNumber: null,
        latestVersion: null,
        createdAt: node!.createdAt.toISOString(),
        updatedAt: node!.updatedAt.toISOString(),
      };

      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: pipeline.projectId,
          actorType: AuditActorType.USER,
          actorId: ctx.actorId,
          action: 'TRANSFORMER_NODE_CREATED',
          resourceType: 'PIPELINE_NODE',
          resourceId: node!.id,
          afterValue: {
            pipelineId,
            nodeKey: node!.nodeKey,
            name: node!.name,
            transformationId: transformation!.id,
          },
          correlationId: ctx.correlationId ?? null,
        },
        tx,
      );

      if (ctx.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          ctx.idempotencyRecordId,
          HttpStatus.CREATED,
          { data: dto },
          tx,
        );
      }

      return dto;
    });
  }

  private async getTransformationForNodeOrThrow(nodeId: string) {
    const rows = await this.database.db
      .select({
        node: pipelineNodes,
        pipeline: pipelines,
        transformation: transformations,
      })
      .from(pipelineNodes)
      .innerJoin(pipelines, eq(pipelineNodes.pipelineId, pipelines.id))
      .innerJoin(transformations, eq(transformations.transformerNodeId, pipelineNodes.id))
      .where(
        and(
          eq(pipelineNodes.id, nodeId),
          eq(pipelineNodes.nodeType, PipelineNodeType.TRANSFORMER_NODE),
        ),
      )
      .limit(1);

    if (!rows[0]) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Transformer node not found.',
      );
    }
    return rows[0];
  }

  private toTransformationVersionDto(
    row: typeof transformationVersions.$inferSelect,
    user?: { fullName: string; email: string } | null,
  ): TransformationVersionDto {
    return {
      id: row.id,
      transformationId: row.transformationId,
      versionNumber: row.versionNumber,
      sourceCode: row.sourceCode,
      runtimeImageId: row.runtimeImageId,
      runtimeImageTag: row.runtimeImageTag,
      dependencyManifest: row.dependencyManifest as TransformationDependencyManifest,
      inputContract: row.inputContract as TransformationInputContract,
      outputContract: row.outputContract as TransformationOutputContract,
      status: row.status as EntityStatus,
      createdBy: row.createdBy,
      createdByName: user?.fullName,
      createdByEmail: user?.email,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listTransformationVersions(
    nodeId: string,
    query: ListTransformationVersionsQueryInput,
  ): Promise<{ data: TransformationVersionDto[]; meta: OffsetPaginationMeta }> {
    const { transformation } = await this.getTransformationForNodeOrThrow(nodeId);
    const limit = await this.resolvePaginationLimit(query.limit);
    const offset = (query.page - 1) * limit;

    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(transformationVersions)
        .where(eq(transformationVersions.transformationId, transformation.id))
        .orderBy(desc(transformationVersions.versionNumber))
        .limit(limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(transformationVersions)
        .where(eq(transformationVersions.transformationId, transformation.id)),
    ]);

    const userMap = await this.iamFacade.getUsersByIds(rows.map((r) => r.createdBy));
    const total = countRows[0]?.count ?? 0;

    return {
      data: rows.map((row) => this.toTransformationVersionDto(row, userMap.get(row.createdBy))),
      meta: {
        page: query.page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getTransformationVersionById(
    nodeId: string,
    versionId: string,
  ): Promise<TransformationVersionDto> {
    const { transformation } = await this.getTransformationForNodeOrThrow(nodeId);
    const rows = await this.database.db
      .select()
      .from(transformationVersions)
      .where(
        and(
          eq(transformationVersions.id, versionId),
          eq(transformationVersions.transformationId, transformation.id),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (!row) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Transformation version not found.',
      );
    }

    const user = await this.iamFacade.getUserById(row.createdBy);
    return this.toTransformationVersionDto(row, user);
  }

  async createTransformationVersion(
    nodeId: string,
    input: CreateTransformationVersionBodyInput,
    ctx: MutationContext,
  ): Promise<TransformationVersionDto> {
    const { node, pipeline, transformation } = await this.getTransformationForNodeOrThrow(nodeId);

    if (pipeline.status !== EntityStatus.ACTIVE || node.status !== EntityStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Cannot create a version on an archived pipeline or transformer node.',
      );
    }

    if (!input.sourceCode.trim()) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'sourceCode must not be empty.',
      );
    }

    const runtimeImage = await this.configFacade.getRuntimeImageById(input.runtimeImageId);
    if (!runtimeImage) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Runtime image not found.',
      );
    }
    if (runtimeImage.status !== RuntimeImageStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        ErrorCode.DISALLOWED_DEPENDENCY,
        `Runtime image '${runtimeImage.imageTag}' is not ACTIVE (status: ${runtimeImage.status}).`,
      );
    }

    assertDependencyManifestAllowed(input.dependencyManifest, runtimeImage.allowedPackages);
    assertValidContracts(input.inputContract, input.outputContract);

    // Anti-IDOR: every referenced dataset must exist in the same project
    const referencedDatasetIds = Array.from(
      new Set([
        ...Object.values(input.inputContract).map((entry) => entry.datasetId),
        ...Object.values(input.outputContract).map((entry) => entry.targetDatasetId),
      ]),
    );

    const resolvedProjects = await Promise.all(
      referencedDatasetIds.map(async (datasetId) => ({
        datasetId,
        projectId: await this.datasetFacade.resolveProjectIdForDataset(datasetId),
      })),
    );

    for (const { datasetId, projectId } of resolvedProjects) {
      if (!projectId || projectId !== pipeline.projectId) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          `Dataset '${datasetId}' was not found in this project.`,
        );
      }
    }

    const [project, actor] = await Promise.all([
      this.workspaceFacade.getProjectById(pipeline.projectId),
      this.iamFacade.getUserById(ctx.actorId),
    ]);

    return this.database.withTransaction(async (tx) => {
      await tx.db
        .select({ id: transformations.id })
        .from(transformations)
        .where(eq(transformations.id, transformation.id))
        .for('update');

      const maxRows = await tx.db
        .select({
          maxVersion: sql<number>`COALESCE(MAX(${transformationVersions.versionNumber}), 0)::int`,
        })
        .from(transformationVersions)
        .where(eq(transformationVersions.transformationId, transformation.id));
      const nextVersionNumber = (maxRows[0]?.maxVersion ?? 0) + 1;

      const [inserted] = await tx.db
        .insert(transformationVersions)
        .values({
          transformationId: transformation.id,
          versionNumber: nextVersionNumber,
          sourceCode: input.sourceCode,
          runtimeImageId: runtimeImage.id,
          runtimeImageTag: runtimeImage.imageTag,
          dependencyManifest: input.dependencyManifest,
          inputContract: input.inputContract,
          outputContract: input.outputContract,
          status: EntityStatus.ACTIVE,
          createdBy: ctx.actorId,
        })
        .returning();

      await tx.db
        .update(transformations)
        .set({
          latestVersionId: inserted!.id,
          updatedAt: new Date(),
        })
        .where(eq(transformations.id, transformation.id));

      if (pipeline.activeVersionId) {
        await tx.db
          .update(pipelineVersionNodes)
          .set({ transformationVersionId: inserted!.id })
          .where(
            and(
              eq(pipelineVersionNodes.pipelineVersionId, pipeline.activeVersionId),
              eq(pipelineVersionNodes.pipelineNodeId, node.id),
            ),
          );
      }

      const dto = this.toTransformationVersionDto(inserted!, actor);

      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: pipeline.projectId,
          actorType: AuditActorType.USER,
          actorId: ctx.actorId,
          action: 'TRANSFORMATION_VERSION_CREATED',
          resourceType: 'TRANSFORMATION_VERSION',
          resourceId: inserted!.id,
          afterValue: {
            transformationId: transformation.id,
            transformerNodeId: node.id,
            versionNumber: nextVersionNumber,
            runtimeImageId: runtimeImage.id,
            runtimeImageTag: runtimeImage.imageTag,
          },
          correlationId: ctx.correlationId ?? null,
        },
        tx,
      );

      if (ctx.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          ctx.idempotencyRecordId,
          HttpStatus.CREATED,
          { data: dto },
          tx,
        );
      }

      return dto;
    });
  }
}
