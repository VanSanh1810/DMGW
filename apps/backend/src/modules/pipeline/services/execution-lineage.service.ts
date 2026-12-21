import {
  ChangeRequestSourceType,
  DatasetVersionOperationType,
  ErrorCode,
  type ExecutionDto,
  type ExecutionInputDto,
  type ExecutionOutputDto,
  type ExpandLineageResponseDto,
  type InitialLineageResponseDto,
  type LineageDirection,
  type LineageDownstreamEdgeDto,
  type LineageExecutionSummaryDto,
  type LineageNodeDto,
  type LineageOriginType,
  type LineageSourceProvenanceDto,
  type OffsetPaginationMeta,
  PipelineNodeType,
  SystemConfigKey,
  type TransformationDependencyManifest,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { type SQL, and, asc, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  executionInputs,
  executionOutputs,
  executions,
  pipelineNodes,
  pipelineVersions,
  pipelines,
  transformationVersions,
} from '../../../core/infrastructure/database/schema/pipeline.schema';
import { ChangeManagementFacade } from '../../change-management/facades/change-management.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import {
  type DatasetVersionMetadataRow,
  VersioningFacade,
} from '../../versioning/facades/versioning.facade';
import {
  type ExpandLineageBodyInput,
  type ListExecutionsQueryInput,
  type ListTransformerExecutionsQueryInput,
} from '../dto/pipeline-dag-lineage.dto';

const NUMERIC_ID_REGEX = /^\d+$/;

export function encodeLineageCursor(payload: { lastId: string }): string {
  return Buffer.from(JSON.stringify({ lastId: payload.lastId }), 'utf8').toString('base64url');
}

export function decodeLineageCursor(cursor: string): { lastId: string } {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw) as { lastId?: unknown };
    if (typeof parsed?.lastId !== 'string' || !NUMERIC_ID_REGEX.test(parsed.lastId)) {
      throw new Error('Invalid lastId');
    }
    return { lastId: parsed.lastId };
  } catch {
    throw new AppError(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_ERROR, 'Invalid lineage cursor.');
  }
}

export function assertLineageExpandGuards(params: {
  currentDepth: number;
  maxDepth: number;
  limit: number;
  maxExpandNodes: number;
}): void {
  const { currentDepth, maxDepth, limit, maxExpandNodes } = params;
  if (currentDepth >= maxDepth) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.VALIDATION_ERROR,
      `Lineage expansion depth ${currentDepth} reached maximum allowed depth (${maxDepth}).`,
      { currentDepth, maxDepth },
    );
  }
  if (limit > maxExpandNodes) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.VALIDATION_ERROR,
      `Lineage expansion limit ${limit} exceeds maximum allowed nodes (${maxExpandNodes}).`,
      { limit, maxExpandNodes },
    );
  }
}

export function isVersionDeduplicated(
  datasetVersionId: string,
  visitedSet: ReadonlySet<string>,
): boolean {
  return visitedSet.has(datasetVersionId);
}

@Injectable()
export class ExecutionLineageService {
  constructor(
    private readonly database: DatabaseService,
    private readonly configFacade: ConfigFacade,
    private readonly iamFacade: IamFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => VersioningFacade))
    private readonly versioningFacade: VersioningFacade,
    @Inject(forwardRef(() => ChangeManagementFacade))
    private readonly changeManagementFacade: ChangeManagementFacade,
  ) {}

  private async resolvePaginationLimit(requestedLimit?: number): Promise<number> {
    const [maxCfg, defaultCfg] = await Promise.all([
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_MAX_LIMIT),
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DEFAULT_LIMIT),
    ]);
    const maxLimit = typeof maxCfg === 'number' && maxCfg > 0 ? maxCfg : 100;
    const defaultLimit = typeof defaultCfg === 'number' && defaultCfg > 0 ? defaultCfg : 20;
    return Math.min(Math.max(1, requestedLimit ?? defaultLimit), maxLimit);
  }

  private async resolveLineageLimits(): Promise<{ maxExpandNodes: number; maxDepth: number }> {
    const [maxNodesCfg, maxDepthCfg] = await Promise.all([
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.LINEAGE_MAX_EXPAND_NODES),
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.LINEAGE_MAX_DEPTH),
    ]);
    return {
      maxExpandNodes: typeof maxNodesCfg === 'number' && maxNodesCfg > 0 ? maxNodesCfg : 50,
      maxDepth: typeof maxDepthCfg === 'number' && maxDepthCfg > 0 ? maxDepthCfg : 50,
    };
  }

  private async hydrateExecutions(
    rows: Array<typeof executions.$inferSelect>,
  ): Promise<ExecutionDto[]> {
    if (rows.length === 0) return [];

    const execIds = rows.map((r) => r.id);
    const pipelineVersionIds = Array.from(new Set(rows.map((r) => r.pipelineVersionId)));
    const transformerNodeIds = Array.from(new Set(rows.map((r) => r.transformerNodeId)));
    const transVersionIds = Array.from(new Set(rows.map((r) => r.transformationVersionId)));
    const publisherIds = Array.from(new Set(rows.map((r) => r.publishedBy)));

    const [pvRows, nodeRows, tvRows, inputRows, outputRows, usersMap] = await Promise.all([
      this.database.db
        .select({
          id: pipelineVersions.id,
          pipelineId: pipelineVersions.pipelineId,
          versionNumber: pipelineVersions.versionNumber,
        })
        .from(pipelineVersions)
        .where(inArray(pipelineVersions.id, pipelineVersionIds)),
      this.database.db
        .select({
          id: pipelineNodes.id,
          nodeKey: pipelineNodes.nodeKey,
          name: pipelineNodes.name,
        })
        .from(pipelineNodes)
        .where(inArray(pipelineNodes.id, transformerNodeIds)),
      this.database.db
        .select({
          id: transformationVersions.id,
          versionNumber: transformationVersions.versionNumber,
        })
        .from(transformationVersions)
        .where(inArray(transformationVersions.id, transVersionIds)),
      this.database.db
        .select()
        .from(executionInputs)
        .where(inArray(executionInputs.executionId, execIds))
        .orderBy(asc(executionInputs.id)),
      this.database.db
        .select()
        .from(executionOutputs)
        .where(inArray(executionOutputs.executionId, execIds))
        .orderBy(asc(executionOutputs.id)),
      this.iamFacade.getUsersByIds(publisherIds),
    ]);

    const pipelineIds = Array.from(new Set(pvRows.map((pv) => pv.pipelineId)));
    const datasetIds = Array.from(
      new Set([...inputRows.map((i) => i.datasetId), ...outputRows.map((o) => o.datasetId)]),
    );
    const versionIds = Array.from(
      new Set([
        ...inputRows.map((i) => i.datasetVersionId),
        ...outputRows.map((o) => o.datasetVersionId),
      ]),
    );

    const [pipelineRows, datasetsMap, versionsMap] = await Promise.all([
      pipelineIds.length > 0
        ? this.database.db
            .select({ id: pipelines.id, code: pipelines.code, name: pipelines.name })
            .from(pipelines)
            .where(inArray(pipelines.id, pipelineIds))
        : Promise.resolve([]),
      this.datasetFacade.getDatasetsByIds(datasetIds),
      this.versioningFacade.getVersionSummariesByIds(versionIds),
    ]);

    const pvById = new Map(pvRows.map((pv) => [pv.id, pv]));
    const pipelineById = new Map(pipelineRows.map((p) => [p.id, p]));
    const nodeById = new Map(nodeRows.map((n) => [n.id, n]));
    const tvById = new Map(tvRows.map((tv) => [tv.id, tv]));

    const inputsByExecId = new Map<string, ExecutionInputDto[]>();
    for (const inp of inputRows) {
      const ds = datasetsMap.get(inp.datasetId);
      const ver = versionsMap.get(inp.datasetVersionId);
      const list = inputsByExecId.get(inp.executionId) ?? [];
      list.push({
        id: inp.id,
        inputName: inp.inputName,
        datasetId: inp.datasetId,
        datasetCode: ds?.code,
        datasetName: ds?.name,
        datasetVersionId: inp.datasetVersionId,
        datasetVersionNumber: ver?.versionNumber,
        datasetVersionStatus: ver?.status,
        isOutdated: ver?.isOutdated,
      });
      inputsByExecId.set(inp.executionId, list);
    }

    const outputsByExecId = new Map<string, ExecutionOutputDto[]>();
    for (const out of outputRows) {
      const ds = datasetsMap.get(out.datasetId);
      const ver = versionsMap.get(out.datasetVersionId);
      const list = outputsByExecId.get(out.executionId) ?? [];
      list.push({
        id: out.id,
        outputName: out.outputName,
        datasetId: out.datasetId,
        datasetCode: ds?.code,
        datasetName: ds?.name,
        datasetVersionId: out.datasetVersionId,
        datasetVersionNumber: ver?.versionNumber,
        datasetVersionStatus: ver?.status,
        isOutdated: ver?.isOutdated,
        recordCount: ver?.recordCount,
      });
      outputsByExecId.set(out.executionId, list);
    }

    return rows.map((row) => {
      const pv = pvById.get(row.pipelineVersionId);
      const pipe = pv ? pipelineById.get(pv.pipelineId) : undefined;
      const node = nodeById.get(row.transformerNodeId);
      const tv = tvById.get(row.transformationVersionId);
      const user = usersMap.get(row.publishedBy);

      return {
        id: row.id,
        pipelineId: pv?.pipelineId,
        pipelineCode: pipe?.code,
        pipelineName: pipe?.name,
        pipelineVersionId: row.pipelineVersionId,
        pipelineVersionNumber: pv?.versionNumber,
        transformerNodeId: row.transformerNodeId,
        transformerNodeKey: node?.nodeKey,
        transformerNodeName: node?.name,
        transformationVersionId: row.transformationVersionId,
        transformationVersionNumber: tv?.versionNumber,
        sourceRunId: row.sourceRunId,
        runtimeImageTag: row.runtimeImageTag,
        dependencyManifest: row.dependencyManifest as TransformationDependencyManifest,
        parameters: (row.parameters as Record<string, unknown> | null) ?? null,
        publishedBy: row.publishedBy,
        publishedByName: user?.fullName,
        publishedByEmail: user?.email,
        publishedAt: row.publishedAt.toISOString(),
        inputs: inputsByExecId.get(row.id) ?? [],
        outputs: outputsByExecId.get(row.id) ?? [],
      };
    });
  }

  private async hydrateExecutionSummaries(
    rows: Array<typeof executions.$inferSelect>,
  ): Promise<Map<string, LineageExecutionSummaryDto>> {
    const result = new Map<string, LineageExecutionSummaryDto>();
    if (rows.length === 0) return result;

    const pvIds = Array.from(new Set(rows.map((r) => r.pipelineVersionId)));
    const nodeIds = Array.from(new Set(rows.map((r) => r.transformerNodeId)));
    const tvIds = Array.from(new Set(rows.map((r) => r.transformationVersionId)));
    const userIds = Array.from(new Set(rows.map((r) => r.publishedBy)));

    const [pvRows, nodeRows, tvRows, usersMap] = await Promise.all([
      this.database.db
        .select({ id: pipelineVersions.id, pipelineId: pipelineVersions.pipelineId })
        .from(pipelineVersions)
        .where(inArray(pipelineVersions.id, pvIds)),
      this.database.db
        .select({ id: pipelineNodes.id, name: pipelineNodes.name })
        .from(pipelineNodes)
        .where(inArray(pipelineNodes.id, nodeIds)),
      this.database.db
        .select({ id: transformationVersions.id, versionNumber: transformationVersions.versionNumber })
        .from(transformationVersions)
        .where(inArray(transformationVersions.id, tvIds)),
      this.iamFacade.getUsersByIds(userIds),
    ]);

    const pvById = new Map(pvRows.map((pv) => [pv.id, pv]));
    const nodeById = new Map(nodeRows.map((n) => [n.id, n]));
    const tvById = new Map(tvRows.map((tv) => [tv.id, tv]));

    for (const row of rows) {
      result.set(row.id, {
        id: row.id,
        pipelineId: pvById.get(row.pipelineVersionId)?.pipelineId,
        pipelineVersionId: row.pipelineVersionId,
        transformerNodeId: row.transformerNodeId,
        transformerNodeName: nodeById.get(row.transformerNodeId)?.name,
        transformationVersionId: row.transformationVersionId,
        transformationVersionNumber: tvById.get(row.transformationVersionId)?.versionNumber,
        runtimeImageTag: row.runtimeImageTag,
        publishedBy: row.publishedBy,
        publishedByName: usersMap.get(row.publishedBy)?.fullName,
        publishedAt: row.publishedAt.toISOString(),
      });
    }

    return result;
  }

  private resolveOriginAndBatch(
    version: DatasetVersionMetadataRow,
    crMap: Map<string, { sourceType: ChangeRequestSourceType; sourceBatchId: string | null }>,
  ): { originType: LineageOriginType; sourceBatchId: string | null } {
    if (version.operationType === DatasetVersionOperationType.TRANSFORMATION_PUBLISH) {
      return { originType: 'TRANSFORMATION', sourceBatchId: null };
    }
    if (version.operationType === DatasetVersionOperationType.CS_APPLY) {
      return { originType: 'CHANGE_SET', sourceBatchId: null };
    }
    const cr = version.sourceChangeRequestId
      ? crMap.get(version.sourceChangeRequestId)
      : undefined;
    return {
      originType: cr?.sourceType === ChangeRequestSourceType.IMPORT ? 'IMPORT_CR' : 'MANUAL_CR',
      sourceBatchId: cr?.sourceBatchId ?? null,
    };
  }

  private async findVersionsWithUpstreamInputs(versionIds: string[]): Promise<Set<string>> {
    if (versionIds.length === 0) return new Set();
    const rows = await this.database.db
      .select({ datasetVersionId: executionOutputs.datasetVersionId })
      .from(executionOutputs)
      .innerJoin(executionInputs, eq(executionInputs.executionId, executionOutputs.executionId))
      .where(inArray(executionOutputs.datasetVersionId, Array.from(new Set(versionIds))));
    return new Set(rows.map((r) => r.datasetVersionId));
  }

  private async findVersionsWithDownstreamOutputs(versionIds: string[]): Promise<Set<string>> {
    if (versionIds.length === 0) return new Set();
    const rows = await this.database.db
      .select({ datasetVersionId: executionInputs.datasetVersionId })
      .from(executionInputs)
      .innerJoin(executionOutputs, eq(executionOutputs.executionId, executionInputs.executionId))
      .where(inArray(executionInputs.datasetVersionId, Array.from(new Set(versionIds))));
    return new Set(rows.map((r) => r.datasetVersionId));
  }

  private async buildRootLineageNode(version: DatasetVersionMetadataRow): Promise<LineageNodeDto> {
    const crIds = version.sourceChangeRequestId ? [version.sourceChangeRequestId] : [];
    const [datasetsMap, crMap, withUpstream, withDownstream] = await Promise.all([
      this.datasetFacade.getDatasetsByIds([version.datasetId]),
      this.changeManagementFacade.getChangeRequestProvenanceByIds(crIds),
      version.operationType === DatasetVersionOperationType.TRANSFORMATION_PUBLISH
        ? this.findVersionsWithUpstreamInputs([version.id])
        : Promise.resolve(new Set<string>()),
      this.findVersionsWithDownstreamOutputs([version.id]),
    ]);

    const ds = datasetsMap.get(version.datasetId);
    const { originType, sourceBatchId } = this.resolveOriginAndBatch(version, crMap);

    return {
      datasetId: version.datasetId,
      datasetCode: ds?.code,
      datasetName: ds?.name,
      datasetVersionId: version.id,
      versionNumber: version.versionNumber,
      status: version.status,
      isOutdated: version.isOutdated,
      outdatedAt: version.outdatedAt,
      originType,
      operationType: version.operationType,
      parentVersionId: version.parentVersionId,
      sourceChangeRequestId: version.sourceChangeRequestId,
      sourceChangeSetId: version.sourceChangeSetId,
      sourceExecutionId: version.sourceExecutionId,
      sourceBatchId,
      hasMoreUpstream: withUpstream.has(version.id),
      hasMoreDownstream: withDownstream.has(version.id),
      isDeduplicated: false,
    };
  }

  async listTransformerExecutions(
    nodeId: string,
    query: ListTransformerExecutionsQueryInput,
  ): Promise<{ data: ExecutionDto[]; meta: OffsetPaginationMeta }> {
    const [node] = await this.database.db
      .select({ id: pipelineNodes.id, nodeType: pipelineNodes.nodeType })
      .from(pipelineNodes)
      .where(eq(pipelineNodes.id, nodeId))
      .limit(1);
    if (!node || node.nodeType !== PipelineNodeType.TRANSFORMER_NODE) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Transformer node not found.',
      );
    }

    const limit = await this.resolvePaginationLimit(query.limit);
    const offset = (query.page - 1) * limit;

    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(executions)
        .where(eq(executions.transformerNodeId, nodeId))
        .orderBy(desc(executions.publishedAt), desc(executions.id))
        .limit(limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(executions)
        .where(eq(executions.transformerNodeId, nodeId)),
    ]);

    const total = countRows[0]?.count ?? 0;
    return {
      data: await this.hydrateExecutions(rows),
      meta: {
        page: query.page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async listExecutions(
    query: ListExecutionsQueryInput,
  ): Promise<{ data: ExecutionDto[]; meta: OffsetPaginationMeta }> {
    const limit = await this.resolvePaginationLimit(query.limit);
    const offset = (query.page - 1) * limit;

    const conditions: SQL[] = [eq(pipelines.projectId, query.projectId)];
    if (query.pipelineId) {
      conditions.push(eq(pipelines.id, query.pipelineId));
    }
    if (query.transformerNodeId) {
      conditions.push(eq(executions.transformerNodeId, query.transformerNodeId));
    }
    if (query.datasetId) {
      const [inputExecs, outputExecs] = await Promise.all([
        this.database.db
          .select({ executionId: executionInputs.executionId })
          .from(executionInputs)
          .where(eq(executionInputs.datasetId, query.datasetId)),
        this.database.db
          .select({ executionId: executionOutputs.executionId })
          .from(executionOutputs)
          .where(eq(executionOutputs.datasetId, query.datasetId)),
      ]);
      const matchingIds = Array.from(
        new Set([...inputExecs.map((r) => r.executionId), ...outputExecs.map((r) => r.executionId)]),
      );
      if (matchingIds.length === 0) {
        return {
          data: [],
          meta: { page: query.page, limit, total: 0, totalPages: 0 },
        };
      }
      conditions.push(inArray(executions.id, matchingIds));
    }

    const whereClause = and(...conditions);

    const [joinedRows, countRows] = await Promise.all([
      this.database.db
        .select({ execution: executions })
        .from(executions)
        .innerJoin(pipelineVersions, eq(executions.pipelineVersionId, pipelineVersions.id))
        .innerJoin(pipelines, eq(pipelineVersions.pipelineId, pipelines.id))
        .where(whereClause)
        .orderBy(desc(executions.publishedAt), desc(executions.id))
        .limit(limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(executions)
        .innerJoin(pipelineVersions, eq(executions.pipelineVersionId, pipelineVersions.id))
        .innerJoin(pipelines, eq(pipelineVersions.pipelineId, pipelines.id))
        .where(whereClause),
    ]);

    const total = countRows[0]?.count ?? 0;
    return {
      data: await this.hydrateExecutions(joinedRows.map((r) => r.execution)),
      meta: {
        page: query.page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getExecutionById(executionId: string): Promise<ExecutionDto> {
    const [row] = await this.database.db
      .select()
      .from(executions)
      .where(eq(executions.id, executionId))
      .limit(1);
    if (!row) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Execution not found.');
    }
    const [hydrated] = await this.hydrateExecutions([row]);
    return hydrated!;
  }

  async getDataNodeVersionLineage(
    nodeId: string,
    versionId: string,
  ): Promise<InitialLineageResponseDto> {
    const [node] = await this.database.db
      .select()
      .from(pipelineNodes)
      .where(eq(pipelineNodes.id, nodeId))
      .limit(1);
    if (!node || node.nodeType !== PipelineNodeType.DATA_NODE) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Data node not found.');
    }

    const versionsMap = await this.versioningFacade.getVersionsWithMetadataByIds([versionId]);
    const version = versionsMap.get(versionId);
    if (!version) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Dataset version not found.',
      );
    }
    if (version.datasetId !== node.datasetId) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Dataset version does not belong to the specified data node dataset.',
        { nodeId, nodeDatasetId: node.datasetId, versionDatasetId: version.datasetId },
      );
    }

    const [root, initialExpansion] = await Promise.all([
      this.buildRootLineageNode(version),
      this.expandLineage({
        datasetVersionId: versionId,
        direction: 'UPSTREAM',
        currentDepth: 0,
        visitedVersionIds: [versionId],
      }),
    ]);

    return {
      root,
      dataNode: {
        id: node.id,
        pipelineId: node.pipelineId,
        nodeKey: node.nodeKey,
        name: node.name,
      },
      initialExpansion,
    };
  }

  async getVersionLineage(versionId: string): Promise<InitialLineageResponseDto> {
    const versionsMap = await this.versioningFacade.getVersionsWithMetadataByIds([versionId]);
    const version = versionsMap.get(versionId);
    if (!version) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Dataset version not found.',
      );
    }

    const [root, initialExpansion] = await Promise.all([
      this.buildRootLineageNode(version),
      this.expandLineage({
        datasetVersionId: versionId,
        direction: 'UPSTREAM',
        currentDepth: 0,
        visitedVersionIds: [versionId],
      }),
    ]);

    return {
      root,
      dataNode: null,
      initialExpansion,
    };
  }

  async expandLineage(input: ExpandLineageBodyInput): Promise<ExpandLineageResponseDto> {
    const { maxExpandNodes, maxDepth } = await this.resolveLineageLimits();
    const direction: LineageDirection = input.direction ?? 'UPSTREAM';
    const currentDepth = input.currentDepth ?? 0;
    const effectiveLimit = input.limit ?? maxExpandNodes;

    assertLineageExpandGuards({
      currentDepth,
      maxDepth,
      limit: effectiveLimit,
      maxExpandNodes,
    });

    const cursorLastId = input.cursor ? decodeLineageCursor(input.cursor).lastId : null;

    const versionsMap = await this.versioningFacade.getVersionsWithMetadataByIds([
      input.datasetVersionId,
    ]);
    const version = versionsMap.get(input.datasetVersionId);
    if (!version) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Dataset version not found.',
      );
    }

    const visitedSet = new Set(input.visitedVersionIds ?? []);

    let executionSummary: LineageExecutionSummaryDto | null = null;
    let sourceProvenance: LineageSourceProvenanceDto | null = null;
    const upstreamNodes: LineageNodeDto[] = [];
    const downstreamEdges: LineageDownstreamEdgeDto[] = [];
    let nextCursor: string | null = null;
    let hasMore = false;

    if (direction === 'UPSTREAM' || direction === 'BOTH') {
      const [execOut] = await this.database.db
        .select()
        .from(executionOutputs)
        .where(eq(executionOutputs.datasetVersionId, version.id))
        .limit(1);

      const isNonTransformation =
        version.operationType === DatasetVersionOperationType.CR_APPLY ||
        version.operationType === DatasetVersionOperationType.CS_APPLY ||
        !execOut;

      if (isNonTransformation) {
        const crIds = version.sourceChangeRequestId ? [version.sourceChangeRequestId] : [];
        const crMap = await this.changeManagementFacade.getChangeRequestProvenanceByIds(crIds);
        const { originType, sourceBatchId } = this.resolveOriginAndBatch(version, crMap);
        sourceProvenance = {
          operationType: version.operationType,
          parentVersionId: version.parentVersionId,
          sourceChangeRequestId: version.sourceChangeRequestId,
          sourceChangeSetId: version.sourceChangeSetId,
          sourceBatchId,
          originType,
        };
      } else {
        const [execRow] = await this.database.db
          .select()
          .from(executions)
          .where(eq(executions.id, execOut.executionId))
          .limit(1);

        if (execRow) {
          const summaries = await this.hydrateExecutionSummaries([execRow]);
          executionSummary = summaries.get(execRow.id) ?? null;

          const inputConditions: SQL[] = [eq(executionInputs.executionId, execRow.id)];
          if (direction === 'UPSTREAM' && cursorLastId) {
            inputConditions.push(gt(executionInputs.id, cursorLastId));
          }

          const rawInputs = await this.database.db
            .select()
            .from(executionInputs)
            .where(and(...inputConditions))
            .orderBy(asc(executionInputs.id))
            .limit(effectiveLimit + 1);

          const hasMoreUpstreamPage = rawInputs.length > effectiveLimit;
          const pageInputs = hasMoreUpstreamPage ? rawInputs.slice(0, effectiveLimit) : rawInputs;

          if (hasMoreUpstreamPage) {
            hasMore = true;
            if (direction === 'UPSTREAM' && pageInputs.length > 0) {
              nextCursor = encodeLineageCursor({ lastId: pageInputs[pageInputs.length - 1]!.id });
            }
          }

          if (pageInputs.length > 0) {
            const inputDatasetIds = pageInputs.map((i) => i.datasetId);
            const inputVersionIds = pageInputs.map((i) => i.datasetVersionId);
            const [dsMap, verMap] = await Promise.all([
              this.datasetFacade.getDatasetsByIds(inputDatasetIds),
              this.versioningFacade.getVersionsWithMetadataByIds(inputVersionIds),
            ]);

            const crIds = Array.from(verMap.values())
              .map((v) => v.sourceChangeRequestId)
              .filter((id): id is string => id !== null);
            const nonDedupTransVersionIds = pageInputs
              .filter((i) => {
                if (isVersionDeduplicated(i.datasetVersionId, visitedSet)) return false;
                const v = verMap.get(i.datasetVersionId);
                return v?.operationType === DatasetVersionOperationType.TRANSFORMATION_PUBLISH;
              })
              .map((i) => i.datasetVersionId);

            const [crMap, versionsWithInputs] = await Promise.all([
              this.changeManagementFacade.getChangeRequestProvenanceByIds(crIds),
              this.findVersionsWithUpstreamInputs(nonDedupTransVersionIds),
            ]);

            for (const inp of pageInputs) {
              const ds = dsMap.get(inp.datasetId);
              const ver = verMap.get(inp.datasetVersionId);
              const deduplicated = isVersionDeduplicated(inp.datasetVersionId, visitedSet);
              const { originType, sourceBatchId } = ver
                ? this.resolveOriginAndBatch(ver, crMap)
                : { originType: 'MANUAL_CR' as LineageOriginType, sourceBatchId: null };

              upstreamNodes.push({
                datasetId: inp.datasetId,
                datasetCode: ds?.code,
                datasetName: ds?.name,
                datasetVersionId: inp.datasetVersionId,
                versionNumber: ver?.versionNumber,
                status: ver?.status,
                isOutdated: ver?.isOutdated,
                outdatedAt: ver?.outdatedAt ?? null,
                inputName: inp.inputName,
                originType,
                operationType: ver?.operationType,
                parentVersionId: ver?.parentVersionId ?? null,
                sourceChangeRequestId: ver?.sourceChangeRequestId ?? null,
                sourceChangeSetId: ver?.sourceChangeSetId ?? null,
                sourceExecutionId: ver?.sourceExecutionId ?? null,
                sourceBatchId,
                hasMoreUpstream: !deduplicated && versionsWithInputs.has(inp.datasetVersionId),
                isDeduplicated: deduplicated,
              });
            }
          }
        }
      }
    }

    if (direction === 'DOWNSTREAM' || direction === 'BOTH') {
      const remainingBudget =
        direction === 'BOTH' ? Math.max(0, effectiveLimit - upstreamNodes.length) : effectiveLimit;

      if (remainingBudget > 0) {
        const downConditions: SQL[] = [eq(executionInputs.datasetVersionId, version.id)];
        if (direction === 'DOWNSTREAM' && cursorLastId) {
          downConditions.push(gt(executionOutputs.id, cursorLastId));
        }

        const rawDownRows = await this.database.db
          .select({
            inputName: executionInputs.inputName,
            execution: executions,
            output: executionOutputs,
          })
          .from(executionInputs)
          .innerJoin(executions, eq(executionInputs.executionId, executions.id))
          .innerJoin(executionOutputs, eq(executionOutputs.executionId, executions.id))
          .where(and(...downConditions))
          .orderBy(asc(executionOutputs.id))
          .limit(remainingBudget + 1);

        const hasMoreDownPage = rawDownRows.length > remainingBudget;
        const pageDownRows = hasMoreDownPage ? rawDownRows.slice(0, remainingBudget) : rawDownRows;

        if (hasMoreDownPage) {
          hasMore = true;
          if (direction === 'DOWNSTREAM' && pageDownRows.length > 0) {
            nextCursor = encodeLineageCursor({
              lastId: pageDownRows[pageDownRows.length - 1]!.output.id,
            });
          }
        }

        if (pageDownRows.length > 0) {
          const uniqueExecs = Array.from(
            new Map(pageDownRows.map((r) => [r.execution.id, r.execution])).values(),
          );
          const targetDatasetIds = pageDownRows.map((r) => r.output.datasetId);
          const targetVersionIds = pageDownRows.map((r) => r.output.datasetVersionId);
          const nonDedupTargetIds = targetVersionIds.filter(
            (id) => !isVersionDeduplicated(id, visitedSet),
          );

          const [execSummaries, dsMap, verMap, versionsWithDownstream] = await Promise.all([
            this.hydrateExecutionSummaries(uniqueExecs),
            this.datasetFacade.getDatasetsByIds(targetDatasetIds),
            this.versioningFacade.getVersionsWithMetadataByIds(targetVersionIds),
            this.findVersionsWithDownstreamOutputs(nonDedupTargetIds),
          ]);

          for (const row of pageDownRows) {
            const execSum = execSummaries.get(row.execution.id);
            if (!execSum) continue;
            const ds = dsMap.get(row.output.datasetId);
            const ver = verMap.get(row.output.datasetVersionId);
            const deduplicated = isVersionDeduplicated(row.output.datasetVersionId, visitedSet);

            downstreamEdges.push({
              execution: execSum,
              inputName: row.inputName,
              outputName: row.output.outputName,
              targetNode: {
                datasetId: row.output.datasetId,
                datasetCode: ds?.code,
                datasetName: ds?.name,
                datasetVersionId: row.output.datasetVersionId,
                versionNumber: ver?.versionNumber,
                status: ver?.status,
                isOutdated: ver?.isOutdated,
                outdatedAt: ver?.outdatedAt ?? null,
                outputName: row.output.outputName,
                originType: 'TRANSFORMATION',
                operationType: ver?.operationType ?? DatasetVersionOperationType.TRANSFORMATION_PUBLISH,
                parentVersionId: ver?.parentVersionId ?? null,
                sourceChangeRequestId: ver?.sourceChangeRequestId ?? null,
                sourceChangeSetId: ver?.sourceChangeSetId ?? null,
                sourceExecutionId: ver?.sourceExecutionId ?? row.execution.id,
                sourceBatchId: null,
                hasMoreUpstream: !deduplicated,
                hasMoreDownstream:
                  !deduplicated && versionsWithDownstream.has(row.output.datasetVersionId),
                isDeduplicated: deduplicated,
              },
            });
          }
        }
      } else if (direction === 'BOTH') {
        const [anyDown] = await this.database.db
          .select({ id: executionOutputs.id })
          .from(executionInputs)
          .innerJoin(executionOutputs, eq(executionOutputs.executionId, executionInputs.executionId))
          .where(eq(executionInputs.datasetVersionId, version.id))
          .limit(1);
        if (anyDown) {
          hasMore = true;
        }
      }
    }

    return {
      datasetVersionId: version.id,
      direction,
      currentDepth,
      maxDepth,
      maxExpandNodes,
      execution: executionSummary,
      sourceProvenance,
      upstreamNodes,
      downstreamEdges,
      nextCursor,
      hasMore,
    };
  }
}
