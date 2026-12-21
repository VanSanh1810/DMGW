import {
  AuditActorType,
  DatasetStatus,
  EntityStatus,
  ErrorCode,
  type OffsetPaginationMeta,
  type PipelineEdgeRole,
  type PipelineGraphDto,
  type PipelineGraphEdgeDto,
  type PipelineGraphNodeDto,
  PipelineNodeType,
  type PipelineVersionSummaryDto,
  SystemConfigKey,
  TransformationRunStatus,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  pipelineNodes,
  pipelineVersionEdges,
  pipelineVersionNodes,
  pipelineVersions,
  pipelines,
  transformationDrafts,
  transformationRuns,
  transformationVersions,
  transformations,
} from '../../../core/infrastructure/database/schema/pipeline.schema';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import {
  type ListPipelineVersionsQueryInput,
  type RestorePipelineVersionBodyInput,
  type SavePipelineGraphBodyInput,
  type UpdatePipelineLayoutBodyInput,
} from '../dto/pipeline-dag-lineage.dto';
import {
  detectCycleInDirectedGraph,
  validatePipelineGraphStructure,
} from './pipeline-dag.helper';
import { type MutationContext } from './pipeline.service';

const ACTIVE_RUN_STATUSES = [
  TransformationRunStatus.QUEUED,
  TransformationRunStatus.RUNNING,
  TransformationRunStatus.CANCELLING,
] as const;

@Injectable()
export class PipelineGraphService {
  constructor(
    private readonly database: DatabaseService,
    private readonly auditFacade: AuditFacade,
    private readonly configFacade: ConfigFacade,
    private readonly iamFacade: IamFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
  ) {}

  private async resolveMaxDagNodes(projectId: string, tx?: TransactionContext): Promise<number> {
    const val = await this.configFacade.getEffectiveProjectConfigValue<number>(
      projectId,
      SystemConfigKey.PIPELINE_MAX_DAG_NODES,
      tx,
    );
    return typeof val === 'number' && val > 0 ? val : 100;
  }

  private async resolvePaginationLimit(requestedLimit?: number): Promise<number> {
    const [maxCfg, defaultCfg] = await Promise.all([
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_MAX_LIMIT),
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DEFAULT_LIMIT),
    ]);
    const maxLimit = typeof maxCfg === 'number' && maxCfg > 0 ? maxCfg : 100;
    const defaultLimit = typeof defaultCfg === 'number' && defaultCfg > 0 ? defaultCfg : 20;
    return Math.min(Math.max(1, requestedLimit ?? defaultLimit), maxLimit);
  }

  private async assertNoActiveRunsOnArchivedTransformers(
    transformerNodeIds: string[],
    tx: TransactionContext,
  ): Promise<void> {
    if (transformerNodeIds.length === 0) return;

    const activeRuns = await tx.db
      .select({ transformerNodeId: transformationRuns.transformerNodeId })
      .from(transformationRuns)
      .where(
        and(
          inArray(transformationRuns.transformerNodeId, transformerNodeIds),
          inArray(transformationRuns.status, [...ACTIVE_RUN_STATUSES]),
        ),
      );

    if (activeRuns.length > 0) {
      const activeNodeIds = Array.from(new Set(activeRuns.map((r) => r.transformerNodeId)));
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.CONCURRENT_EXECUTION_EXISTS,
        'Cannot archive transformer node with an active queued/running/cancelling run.',
        { activeNodeIds },
      );
    }
  }

  async getGraph(pipelineId: string, versionId?: string): Promise<PipelineGraphDto> {
    const [pipeline] = await this.database.db
      .select()
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipeline) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Pipeline not found.');
    }

    const targetVersionId = versionId ?? pipeline.activeVersionId;
    if (!targetVersionId) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Pipeline has no active version.',
      );
    }

    const [version] = await this.database.db
      .select()
      .from(pipelineVersions)
      .where(
        and(eq(pipelineVersions.id, targetVersionId), eq(pipelineVersions.pipelineId, pipelineId)),
      )
      .limit(1);
    if (!version) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Pipeline version not found.',
      );
    }

    const [versionNodes, versionEdges, maxDagNodes, usersMap] = await Promise.all([
      this.database.db
        .select()
        .from(pipelineVersionNodes)
        .where(eq(pipelineVersionNodes.pipelineVersionId, version.id))
        .orderBy(asc(pipelineVersionNodes.id)),
      this.database.db
        .select()
        .from(pipelineVersionEdges)
        .where(eq(pipelineVersionEdges.pipelineVersionId, version.id))
        .orderBy(asc(pipelineVersionEdges.id)),
      this.resolveMaxDagNodes(pipeline.projectId),
      this.iamFacade.getUsersByIds([version.createdBy]),
    ]);

    const nodeIds = versionNodes.map((vn) => vn.pipelineNodeId);
    const datasetIds = versionNodes
      .filter((vn) => vn.nodeType === PipelineNodeType.DATA_NODE && vn.datasetId !== null)
      .map((vn) => vn.datasetId!);
    const transformerNodeIds = versionNodes
      .filter((vn) => vn.nodeType === PipelineNodeType.TRANSFORMER_NODE)
      .map((vn) => vn.pipelineNodeId);

    const [nodeRows, datasetsMap, transRows, draftRows] = await Promise.all([
      nodeIds.length > 0
        ? this.database.db.select().from(pipelineNodes).where(inArray(pipelineNodes.id, nodeIds))
        : Promise.resolve([]),
      this.datasetFacade.getDatasetsByIds(datasetIds),
      transformerNodeIds.length > 0
        ? this.database.db
            .select()
            .from(transformations)
            .where(inArray(transformations.transformerNodeId, transformerNodeIds))
        : Promise.resolve([]),
      transformerNodeIds.length > 0
        ? this.database.db
            .select({ transformerNodeId: transformationDrafts.transformerNodeId })
            .from(transformationDrafts)
            .where(inArray(transformationDrafts.transformerNodeId, transformerNodeIds))
        : Promise.resolve([]),
    ]);

    const latestTransVersionIds = transRows
      .map((t) => t.latestVersionId)
      .filter((id): id is string => id !== null);
    const latestTransVersionRows =
      latestTransVersionIds.length > 0
        ? await this.database.db
            .select({
              id: transformationVersions.id,
              versionNumber: transformationVersions.versionNumber,
            })
            .from(transformationVersions)
            .where(inArray(transformationVersions.id, latestTransVersionIds))
        : [];

    const nodeById = new Map(nodeRows.map((n) => [n.id, n]));
    const transByNodeId = new Map(transRows.map((t) => [t.transformerNodeId, t]));
    const latestVerNumById = new Map(latestTransVersionRows.map((v) => [v.id, v.versionNumber]));
    const draftNodeIds = new Set(draftRows.map((d) => d.transformerNodeId));

    const nodes: PipelineGraphNodeDto[] = versionNodes.map((vn) => {
      const node = nodeById.get(vn.pipelineNodeId);
      const base: PipelineGraphNodeDto = {
        id: vn.pipelineNodeId,
        nodeKey: node?.nodeKey ?? vn.pipelineNodeId,
        nodeType: vn.nodeType as PipelineNodeType,
        name: vn.nodeName,
        posX: node?.posX ?? 0,
        posY: node?.posY ?? 0,
        status: (node?.status as EntityStatus) ?? EntityStatus.ACTIVE,
        datasetId: vn.datasetId,
        configSnapshot: (vn.configSnapshot as Record<string, unknown> | null) ?? null,
      };

      if (vn.nodeType === PipelineNodeType.DATA_NODE && vn.datasetId) {
        const ds = datasetsMap.get(vn.datasetId);
        base.datasetCode = ds?.code ?? null;
        base.datasetName = ds?.name ?? null;
        base.datasetCurrentVersionId = ds?.currentVersionId ?? null;
        base.datasetCurrentVersionNumber = ds?.currentVersion?.versionNumber ?? null;
        base.isOutdated = ds?.isOutdated ?? false;
      } else if (vn.nodeType === PipelineNodeType.TRANSFORMER_NODE) {
        const trans = transByNodeId.get(vn.pipelineNodeId);
        base.transformationId = trans?.id ?? null;
        base.transformationVersionId = vn.transformationVersionId;
        base.latestVersionId = trans?.latestVersionId ?? null;
        base.latestVersionNumber = trans?.latestVersionId
          ? (latestVerNumById.get(trans.latestVersionId) ?? null)
          : null;
        base.hasDraft = draftNodeIds.has(vn.pipelineNodeId);
      }

      return base;
    });

    const edges: PipelineGraphEdgeDto[] = versionEdges.map((ve) => ({
      id: ve.id,
      sourceNodeId: ve.sourceNodeId,
      sourceNodeKey: nodeById.get(ve.sourceNodeId)?.nodeKey ?? ve.sourceNodeId,
      targetNodeId: ve.targetNodeId,
      targetNodeKey: nodeById.get(ve.targetNodeId)?.nodeKey ?? ve.targetNodeId,
      edgeRole: ve.edgeRole as PipelineEdgeRole,
      contractKey: ve.contractKey,
    }));

    return {
      pipelineId: pipeline.id,
      version: {
        id: version.id,
        pipelineId: version.pipelineId,
        versionNumber: version.versionNumber,
        status: version.status as EntityStatus,
        restoredFromVersionId: version.restoredFromVersionId,
        changeNote: version.changeNote,
        nodeCount: nodes.length,
        edgeCount: edges.length,
        createdBy: version.createdBy,
        createdByName: usersMap.get(version.createdBy)?.fullName,
        createdAt: version.createdAt.toISOString(),
      },
      maxDagNodes,
      nodes,
      edges,
    };
  }

  async saveGraph(
    pipelineId: string,
    input: SavePipelineGraphBodyInput,
    ctx: MutationContext,
  ): Promise<PipelineGraphDto> {
    const [pipeline] = await this.database.db
      .select()
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipeline) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Pipeline not found.');
    }
    if (pipeline.status !== EntityStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Cannot save graph on an archived pipeline.',
      );
    }

    const maxDagNodes = await this.resolveMaxDagNodes(pipeline.projectId);
    const { normalizedEdges } = validatePipelineGraphStructure({
      nodes: input.nodes,
      edges: input.edges,
      maxDagNodes,
    });

    const datasetIds = input.nodes
      .filter((n) => n.nodeType === PipelineNodeType.DATA_NODE && n.datasetId)
      .map((n) => n.datasetId!);
    const datasetsMap = await this.datasetFacade.getDatasetsByIds(datasetIds);
    for (const dsId of datasetIds) {
      const ds = datasetsMap.get(dsId);
      if (!ds || ds.projectId !== pipeline.projectId || ds.status !== DatasetStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Dataset '${dsId}' must exist, be ACTIVE, and belong to the pipeline's project.`,
          { datasetId: dsId },
        );
      }
    }

    const project = await this.workspaceFacade.getProjectById(pipeline.projectId);

    const newVersionId = await this.database.withTransaction(async (tx) => {
      const [lockedPipeline] = await tx.db
        .select()
        .from(pipelines)
        .where(eq(pipelines.id, pipelineId))
        .for('update');
      if (!lockedPipeline || lockedPipeline.status !== EntityStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Pipeline is not active.',
        );
      }

      const existingNodes = await tx.db
        .select()
        .from(pipelineNodes)
        .where(eq(pipelineNodes.pipelineId, pipelineId));
      const existingByKey = new Map(existingNodes.map((n) => [n.nodeKey, n]));
      const incomingKeys = new Set(input.nodes.map((n) => n.nodeKey));

      const omittedActiveNodes = existingNodes.filter(
        (n) => n.status === EntityStatus.ACTIVE && !incomingKeys.has(n.nodeKey),
      );
      const omittedActiveTransformerIds = omittedActiveNodes
        .filter((n) => n.nodeType === PipelineNodeType.TRANSFORMER_NODE)
        .map((n) => n.id);

      await this.assertNoActiveRunsOnArchivedTransformers(omittedActiveTransformerIds, tx);

      const now = new Date();
      const resolvedNodeIdByKey = new Map<string, string>();
      const transformerNodeIds: string[] = [];

      for (const node of input.nodes) {
        const existing = existingByKey.get(node.nodeKey);
        if (existing) {
          const incomingDatasetId = node.datasetId ?? null;
          if (existing.nodeType !== node.nodeType || existing.datasetId !== incomingDatasetId) {
            throw new AppError(
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
              `Cannot change nodeType or datasetId for existing nodeKey '${node.nodeKey}'.`,
              { nodeKey: node.nodeKey },
            );
          }

          await tx.db
            .update(pipelineNodes)
            .set({
              name: node.name,
              posX: node.posX ?? existing.posX,
              posY: node.posY ?? existing.posY,
              status: EntityStatus.ACTIVE,
              updatedAt: now,
            })
            .where(eq(pipelineNodes.id, existing.id));

          resolvedNodeIdByKey.set(node.nodeKey, existing.id);
          if (node.nodeType === PipelineNodeType.TRANSFORMER_NODE) {
            transformerNodeIds.push(existing.id);
          }
        } else {
          const [inserted] = await tx.db
            .insert(pipelineNodes)
            .values({
              pipelineId,
              nodeKey: node.nodeKey,
              nodeType: node.nodeType,
              datasetId: node.nodeType === PipelineNodeType.DATA_NODE ? node.datasetId! : null,
              name: node.name,
              posX: node.posX ?? 0,
              posY: node.posY ?? 0,
              status: EntityStatus.ACTIVE,
            })
            .returning();

          if (!inserted) {
            throw new AppError(
              HttpStatus.INTERNAL_SERVER_ERROR,
              ErrorCode.INTERNAL_SERVER_ERROR,
              'Failed to create pipeline node.',
            );
          }

          resolvedNodeIdByKey.set(node.nodeKey, inserted.id);
          if (node.nodeType === PipelineNodeType.TRANSFORMER_NODE) {
            transformerNodeIds.push(inserted.id);
            await tx.db.insert(transformations).values({
              transformerNodeId: inserted.id,
              createdBy: ctx.actorId,
            });
          }
        }
      }

      if (omittedActiveNodes.length > 0) {
        await tx.db
          .update(pipelineNodes)
          .set({ status: EntityStatus.ARCHIVED, updatedAt: now })
          .where(
            inArray(
              pipelineNodes.id,
              omittedActiveNodes.map((n) => n.id),
            ),
          );
      }

      await tx.db
        .update(pipelineVersions)
        .set({ status: EntityStatus.ARCHIVED })
        .where(
          and(
            eq(pipelineVersions.pipelineId, pipelineId),
            eq(pipelineVersions.status, EntityStatus.ACTIVE),
          ),
        );

      const [maxRow] = await tx.db
        .select({
          maxVer: sql<number>`COALESCE(MAX(${pipelineVersions.versionNumber}), 0)::int`,
        })
        .from(pipelineVersions)
        .where(eq(pipelineVersions.pipelineId, pipelineId));
      const nextVersionNumber = (maxRow?.maxVer ?? 0) + 1;

      const [newVersion] = await tx.db
        .insert(pipelineVersions)
        .values({
          pipelineId,
          versionNumber: nextVersionNumber,
          status: EntityStatus.ACTIVE,
          changeNote: input.changeNote ?? null,
          createdBy: ctx.actorId,
        })
        .returning();

      if (!newVersion) {
        throw new AppError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          ErrorCode.INTERNAL_SERVER_ERROR,
          'Failed to create pipeline version.',
        );
      }

      await tx.db
        .update(pipelines)
        .set({ activeVersionId: newVersion.id, updatedAt: now })
        .where(eq(pipelines.id, pipelineId));

      const transRows =
        transformerNodeIds.length > 0
          ? await tx.db
              .select()
              .from(transformations)
              .where(inArray(transformations.transformerNodeId, transformerNodeIds))
          : [];
      const transByNodeId = new Map(transRows.map((t) => [t.transformerNodeId, t]));

      const requestedTransVerIds = input.nodes
        .filter((n) => n.nodeType === PipelineNodeType.TRANSFORMER_NODE && n.transformationVersionId)
        .map((n) => n.transformationVersionId!);
      const transVerRows =
        requestedTransVerIds.length > 0
          ? await tx.db
              .select({
                id: transformationVersions.id,
                transformationId: transformationVersions.transformationId,
              })
              .from(transformationVersions)
              .where(inArray(transformationVersions.id, requestedTransVerIds))
          : [];
      const transVerById = new Map(transVerRows.map((v) => [v.id, v]));

      if (input.nodes.length > 0) {
        const versionNodeValues = input.nodes.map((node) => {
          const nodeId = resolvedNodeIdByKey.get(node.nodeKey)!;
          let transformationVersionId: string | null = null;
          if (node.nodeType === PipelineNodeType.TRANSFORMER_NODE) {
            const trans = transByNodeId.get(nodeId);
            if (node.transformationVersionId) {
              const tv = transVerById.get(node.transformationVersionId);
              if (!tv || !trans || tv.transformationId !== trans.id) {
                throw new AppError(
                  HttpStatus.BAD_REQUEST,
                  ErrorCode.VALIDATION_ERROR,
                  `transformationVersionId '${node.transformationVersionId}' does not belong to transformer '${node.nodeKey}'.`,
                  { nodeKey: node.nodeKey, transformationVersionId: node.transformationVersionId },
                );
              }
              transformationVersionId = tv.id;
            } else {
              transformationVersionId = trans?.latestVersionId ?? null;
            }
          }

          return {
            pipelineVersionId: newVersion.id,
            pipelineNodeId: nodeId,
            nodeType: node.nodeType,
            datasetId: node.nodeType === PipelineNodeType.DATA_NODE ? node.datasetId! : null,
            transformationVersionId,
            nodeName: node.name,
            configSnapshot: node.configSnapshot ?? null,
          };
        });

        await tx.db.insert(pipelineVersionNodes).values(versionNodeValues);
      }

      if (normalizedEdges.length > 0) {
        await tx.db.insert(pipelineVersionEdges).values(
          normalizedEdges.map((edge) => ({
            pipelineVersionId: newVersion.id,
            sourceNodeId: resolvedNodeIdByKey.get(edge.sourceNodeKey)!,
            targetNodeId: resolvedNodeIdByKey.get(edge.targetNodeKey)!,
            edgeRole: edge.edgeRole,
            contractKey: edge.contractKey,
          })),
        );
      }

      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: pipeline.projectId,
          actorType: AuditActorType.USER,
          actorId: ctx.actorId,
          action: 'PIPELINE_VERSION_CREATED',
          resourceType: 'PIPELINE_VERSION',
          resourceId: newVersion.id,
          afterValue: {
            pipelineId,
            versionNumber: newVersion.versionNumber,
            nodeCount: input.nodes.length,
            edgeCount: normalizedEdges.length,
            changeNote: newVersion.changeNote,
          },
          correlationId: ctx.correlationId ?? null,
        },
        tx,
      );

      return newVersion.id;
    });

    return this.getGraph(pipelineId, newVersionId);
  }

  async updateLayout(
    pipelineId: string,
    input: UpdatePipelineLayoutBodyInput,
  ): Promise<{ pipelineId: string; updatedCount: number; updatedNodeIds: string[] }> {
    const [pipeline] = await this.database.db
      .select({ id: pipelines.id })
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipeline) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Pipeline not found.');
    }

    const existingNodes = await this.database.db
      .select({ id: pipelineNodes.id, nodeKey: pipelineNodes.nodeKey })
      .from(pipelineNodes)
      .where(eq(pipelineNodes.pipelineId, pipelineId));

    const byId = new Map(existingNodes.map((n) => [n.id, n]));
    const byKey = new Map(existingNodes.map((n) => [n.nodeKey, n]));

    const updatesByNodeId = new Map<string, { posX: number; posY: number }>();
    for (const pos of input.positions) {
      const node = pos.nodeId ? byId.get(pos.nodeId) : byKey.get(pos.nodeKey!);
      if (!node || (pos.nodeId && pos.nodeKey && node.nodeKey !== pos.nodeKey)) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          `Pipeline node '${pos.nodeId ?? pos.nodeKey}' not found in pipeline '${pipelineId}'.`,
        );
      }
      updatesByNodeId.set(node.id, { posX: pos.posX, posY: pos.posY });
    }

    const now = new Date();
    await this.database.withTransaction(async (tx) => {
      for (const [nodeId, coords] of updatesByNodeId.entries()) {
        await tx.db
          .update(pipelineNodes)
          .set({ posX: coords.posX, posY: coords.posY, updatedAt: now })
          .where(and(eq(pipelineNodes.id, nodeId), eq(pipelineNodes.pipelineId, pipelineId)));
      }
    });

    const updatedNodeIds = Array.from(updatesByNodeId.keys());
    return {
      pipelineId,
      updatedCount: updatedNodeIds.length,
      updatedNodeIds,
    };
  }

  async listVersions(
    pipelineId: string,
    query: ListPipelineVersionsQueryInput,
  ): Promise<{ data: PipelineVersionSummaryDto[]; meta: OffsetPaginationMeta }> {
    const [pipeline] = await this.database.db
      .select({ id: pipelines.id })
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipeline) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Pipeline not found.');
    }

    const limit = await this.resolvePaginationLimit(query.limit);
    const offset = (query.page - 1) * limit;

    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(pipelineVersions)
        .where(eq(pipelineVersions.pipelineId, pipelineId))
        .orderBy(desc(pipelineVersions.versionNumber))
        .limit(limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(pipelineVersions)
        .where(eq(pipelineVersions.pipelineId, pipelineId)),
    ]);

    const versionIds = rows.map((r) => r.id);
    const [nodeCounts, edgeCounts, usersMap] = await Promise.all([
      versionIds.length > 0
        ? this.database.db
            .select({
              pipelineVersionId: pipelineVersionNodes.pipelineVersionId,
              count: sql<number>`count(*)::int`,
            })
            .from(pipelineVersionNodes)
            .where(inArray(pipelineVersionNodes.pipelineVersionId, versionIds))
            .groupBy(pipelineVersionNodes.pipelineVersionId)
        : Promise.resolve([]),
      versionIds.length > 0
        ? this.database.db
            .select({
              pipelineVersionId: pipelineVersionEdges.pipelineVersionId,
              count: sql<number>`count(*)::int`,
            })
            .from(pipelineVersionEdges)
            .where(inArray(pipelineVersionEdges.pipelineVersionId, versionIds))
            .groupBy(pipelineVersionEdges.pipelineVersionId)
        : Promise.resolve([]),
      this.iamFacade.getUsersByIds(rows.map((r) => r.createdBy)),
    ]);

    const nodeCountByVer = new Map(nodeCounts.map((c) => [c.pipelineVersionId, c.count]));
    const edgeCountByVer = new Map(edgeCounts.map((c) => [c.pipelineVersionId, c.count]));

    const total = countRows[0]?.count ?? 0;
    return {
      data: rows.map((row) => ({
        id: row.id,
        pipelineId: row.pipelineId,
        versionNumber: row.versionNumber,
        status: row.status as EntityStatus,
        restoredFromVersionId: row.restoredFromVersionId,
        changeNote: row.changeNote,
        nodeCount: nodeCountByVer.get(row.id) ?? 0,
        edgeCount: edgeCountByVer.get(row.id) ?? 0,
        createdBy: row.createdBy,
        createdByName: usersMap.get(row.createdBy)?.fullName,
        createdAt: row.createdAt.toISOString(),
      })),
      meta: {
        page: query.page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async restoreVersion(
    pipelineId: string,
    versionId: string,
    input: RestorePipelineVersionBodyInput,
    ctx: MutationContext,
  ): Promise<PipelineGraphDto> {
    const [pipeline] = await this.database.db
      .select()
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    if (!pipeline) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Pipeline not found.');
    }
    if (pipeline.status !== EntityStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Cannot restore version on an archived pipeline.',
      );
    }

    const [targetVersion] = await this.database.db
      .select()
      .from(pipelineVersions)
      .where(and(eq(pipelineVersions.id, versionId), eq(pipelineVersions.pipelineId, pipelineId)))
      .limit(1);
    if (!targetVersion) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Target pipeline version not found.',
      );
    }

    const [targetNodes, targetEdges, maxDagNodes, project] = await Promise.all([
      this.database.db
        .select()
        .from(pipelineVersionNodes)
        .where(eq(pipelineVersionNodes.pipelineVersionId, targetVersion.id)),
      this.database.db
        .select()
        .from(pipelineVersionEdges)
        .where(eq(pipelineVersionEdges.pipelineVersionId, targetVersion.id)),
      this.resolveMaxDagNodes(pipeline.projectId),
      this.workspaceFacade.getProjectById(pipeline.projectId),
    ]);

    if (targetNodes.length > maxDagNodes) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.DAG_NODE_LIMIT_EXCEEDED,
        `Restored pipeline DAG exceeds maximum allowed nodes (${maxDagNodes}).`,
        { nodeCount: targetNodes.length, maxDagNodes },
      );
    }

    const cycle = detectCycleInDirectedGraph(
      targetNodes.map((n) => n.pipelineNodeId),
      targetEdges.map((e) => ({ sourceNodeKey: e.sourceNodeId, targetNodeKey: e.targetNodeId })),
    );
    if (cycle.hasCycle) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.DAG_CYCLE_DETECTED,
        'Restored pipeline DAG contains a cycle.',
        { cycleNodeKeys: cycle.cycleNodeKeys },
      );
    }

    const newVersionId = await this.database.withTransaction(async (tx) => {
      const [lockedPipeline] = await tx.db
        .select()
        .from(pipelines)
        .where(eq(pipelines.id, pipelineId))
        .for('update');
      if (!lockedPipeline || lockedPipeline.status !== EntityStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Pipeline is not active.',
        );
      }

      const existingNodes = await tx.db
        .select()
        .from(pipelineNodes)
        .where(eq(pipelineNodes.pipelineId, pipelineId));

      const restoredNodeIds = new Set(targetNodes.map((n) => n.pipelineNodeId));
      const omittedActiveNodes = existingNodes.filter(
        (n) => n.status === EntityStatus.ACTIVE && !restoredNodeIds.has(n.id),
      );
      const omittedActiveTransformerIds = omittedActiveNodes
        .filter((n) => n.nodeType === PipelineNodeType.TRANSFORMER_NODE)
        .map((n) => n.id);

      await this.assertNoActiveRunsOnArchivedTransformers(omittedActiveTransformerIds, tx);

      const now = new Date();
      if (restoredNodeIds.size > 0) {
        await tx.db
          .update(pipelineNodes)
          .set({ status: EntityStatus.ACTIVE, updatedAt: now })
          .where(inArray(pipelineNodes.id, Array.from(restoredNodeIds)));
      }
      if (omittedActiveNodes.length > 0) {
        await tx.db
          .update(pipelineNodes)
          .set({ status: EntityStatus.ARCHIVED, updatedAt: now })
          .where(
            inArray(
              pipelineNodes.id,
              omittedActiveNodes.map((n) => n.id),
            ),
          );
      }

      await tx.db
        .update(pipelineVersions)
        .set({ status: EntityStatus.ARCHIVED })
        .where(
          and(
            eq(pipelineVersions.pipelineId, pipelineId),
            eq(pipelineVersions.status, EntityStatus.ACTIVE),
          ),
        );

      const [maxRow] = await tx.db
        .select({
          maxVer: sql<number>`COALESCE(MAX(${pipelineVersions.versionNumber}), 0)::int`,
        })
        .from(pipelineVersions)
        .where(eq(pipelineVersions.pipelineId, pipelineId));
      const nextVersionNumber = (maxRow?.maxVer ?? 0) + 1;

      const [newVersion] = await tx.db
        .insert(pipelineVersions)
        .values({
          pipelineId,
          versionNumber: nextVersionNumber,
          status: EntityStatus.ACTIVE,
          restoredFromVersionId: targetVersion.id,
          changeNote: input.changeNote ?? null,
          createdBy: ctx.actorId,
        })
        .returning();

      if (!newVersion) {
        throw new AppError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          ErrorCode.INTERNAL_SERVER_ERROR,
          'Failed to restore pipeline version.',
        );
      }

      if (targetNodes.length > 0) {
        await tx.db.insert(pipelineVersionNodes).values(
          targetNodes.map((n) => ({
            pipelineVersionId: newVersion.id,
            pipelineNodeId: n.pipelineNodeId,
            nodeType: n.nodeType,
            datasetId: n.datasetId,
            transformationVersionId: n.transformationVersionId,
            nodeName: n.nodeName,
            configSnapshot: n.configSnapshot,
          })),
        );
      }

      if (targetEdges.length > 0) {
        await tx.db.insert(pipelineVersionEdges).values(
          targetEdges.map((e) => ({
            pipelineVersionId: newVersion.id,
            sourceNodeId: e.sourceNodeId,
            targetNodeId: e.targetNodeId,
            edgeRole: e.edgeRole,
            contractKey: e.contractKey,
          })),
        );
      }

      await tx.db
        .update(pipelines)
        .set({ activeVersionId: newVersion.id, updatedAt: now })
        .where(eq(pipelines.id, pipelineId));

      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: pipeline.projectId,
          actorType: AuditActorType.USER,
          actorId: ctx.actorId,
          action: 'PIPELINE_VERSION_RESTORED',
          resourceType: 'PIPELINE_VERSION',
          resourceId: newVersion.id,
          afterValue: {
            pipelineId,
            versionNumber: newVersion.versionNumber,
            restoredFromVersionId: targetVersion.id,
            restoredFromVersionNumber: targetVersion.versionNumber,
            changeNote: newVersion.changeNote,
          },
          correlationId: ctx.correlationId ?? null,
        },
        tx,
      );

      return newVersion.id;
    });

    return this.getGraph(pipelineId, newVersionId);
  }
}
