import {
  AuditActorType,
  type CancelTransformationRunResponseDto,
  DatasetStatus,
  DatasetVersionStatus,
  EXEC_TEST_REDIS_KEY_PREFIX,
  EntityStatus,
  ErrorCode,
  type ExecTestAcceptedResponseDto,
  type ExecTestResultDto,
  type ExecuteTransformationAcceptedResponseDto,
  type LogStreamType,
  type OffsetPaginationMeta,
  PipelineEdgeRole,
  PipelineNodeType,
  RuntimeImageStatus,
  SystemConfigKey,
  TRANSFORM_RUN_JOB,
  type TransformRunJobPayload,
  type TransformationInputContract,
  type TransformationOutputContract,
  type TransformationRunDto,
  type TransformationRunLogEntryDto,
  type TransformationRunLogsResponseDto,
  TransformationRunMode,
  TransformationRunStatus,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { type SQL, and, asc, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  pipelineNodes,
  pipelineVersionEdges,
  pipelineVersionNodes,
  pipelines,
  transformationRunLogs,
  transformationRuns,
  transformationVersions,
  transformations,
} from '../../../core/infrastructure/database/schema/pipeline.schema';
import { IdempotencyService } from '../../../core/infrastructure/idempotency/idempotency.module';
import { QueueProducerService } from '../../../core/infrastructure/queue/queue.module';
import { RedisService } from '../../../core/infrastructure/redis/redis.module';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import { VersioningFacade } from '../../versioning/facades/versioning.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import { type ExecuteTransformationBodyInput } from '../dto/pipeline-draft.dto';
import {
  type ExecTestTransformationBodyInput,
  type GetTransformationRunLogsQueryInput,
  type ListTransformationRunsQueryInput,
} from '../dto/pipeline.dto';
import { detectCycleInDirectedGraph } from './pipeline-dag.helper';
import { type MutationContext } from './pipeline.service';
import { assertExplicitInputVersionsMatchContract } from './transformation-guard.helper';

const ACTIVE_EXECUTE_STATUSES = [
  TransformationRunStatus.QUEUED,
  TransformationRunStatus.RUNNING,
  TransformationRunStatus.CANCELLING,
] as const;

@Injectable()
export class TransformationRunService {
  constructor(
    private readonly database: DatabaseService,
    private readonly auditFacade: AuditFacade,
    private readonly configFacade: ConfigFacade,
    private readonly iamFacade: IamFacade,
    private readonly idempotencyService: IdempotencyService,
    private readonly queueProducer: QueueProducerService,
    private readonly redisService: RedisService,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => VersioningFacade))
    private readonly versioningFacade: VersioningFacade,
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

  private toRunDto(
    row: typeof transformationRuns.$inferSelect,
    opts?: { triggeredByName?: string; transformationVersionNumber?: number },
  ): TransformationRunDto {
    return {
      id: row.id,
      pipelineVersionId: row.pipelineVersionId,
      transformerNodeId: row.transformerNodeId,
      transformationVersionId: row.transformationVersionId,
      transformationVersionNumber: opts?.transformationVersionNumber,
      runMode: row.runMode as TransformationRunMode,
      status: row.status as TransformationRunStatus,
      inputVersionsSnapshot: row.inputVersionsSnapshot as Record<string, string>,
      parameters: (row.parameters as Record<string, unknown> | null) ?? null,
      bullmqJobId: row.bullmqJobId,
      containerId: row.containerId,
      errorSummary: row.errorSummary,
      triggeredBy: row.triggeredBy,
      triggeredByName: opts?.triggeredByName,
      queuedAt: row.queuedAt.toISOString(),
      startedAt: row.startedAt ? row.startedAt.toISOString() : null,
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async hydrateRuns(
    rows: Array<typeof transformationRuns.$inferSelect>,
  ): Promise<TransformationRunDto[]> {
    if (rows.length === 0) return [];

    const versionIds = Array.from(new Set(rows.map((r) => r.transformationVersionId)));
    const userIds = Array.from(new Set(rows.map((r) => r.triggeredBy)));

    const [versionRows, userMap] = await Promise.all([
      this.database.db
        .select({
          id: transformationVersions.id,
          versionNumber: transformationVersions.versionNumber,
        })
        .from(transformationVersions)
        .where(inArray(transformationVersions.id, versionIds)),
      this.iamFacade.getUsersByIds(userIds),
    ]);

    const versionNumMap = new Map(versionRows.map((v) => [v.id, v.versionNumber]));

    return rows.map((row) =>
      this.toRunDto(row, {
        triggeredByName: userMap.get(row.triggeredBy)?.fullName,
        transformationVersionNumber: versionNumMap.get(row.transformationVersionId),
      }),
    );
  }

  async triggerExecTest(
    pipelineId: string,
    nodeId: string,
    input: ExecTestTransformationBodyInput,
    ctx: MutationContext,
  ): Promise<ExecTestAcceptedResponseDto> {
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
        'Pipeline must be ACTIVE with an active version to run exec-test.',
      );
    }

    const nodeRows = await this.database.db
      .select({
        node: pipelineNodes,
        transformation: transformations,
      })
      .from(pipelineNodes)
      .innerJoin(transformations, eq(transformations.transformerNodeId, pipelineNodes.id))
      .where(
        and(
          eq(pipelineNodes.id, nodeId),
          eq(pipelineNodes.pipelineId, pipelineId),
          eq(pipelineNodes.nodeType, PipelineNodeType.TRANSFORMER_NODE),
          eq(pipelineNodes.status, EntityStatus.ACTIVE),
        ),
      )
      .limit(1);

    const target = nodeRows[0];
    if (!target) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Active transformer node not found in this pipeline.',
      );
    }

    const resolvedVersionId = input.transformationVersionId ?? target.transformation.latestVersionId;
    if (!resolvedVersionId) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Transformer node has no transformation version yet.',
      );
    }

    const versionRows = await this.database.db
      .select()
      .from(transformationVersions)
      .where(
        and(
          eq(transformationVersions.id, resolvedVersionId),
          eq(transformationVersions.transformationId, target.transformation.id),
        ),
      )
      .limit(1);
    const version = versionRows[0];
    if (!version) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Transformation version not found for this transformer node.',
      );
    }

    const runtimeImage = await this.configFacade.getRuntimeImageById(version.runtimeImageId);
    if (!runtimeImage || runtimeImage.status !== RuntimeImageStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        ErrorCode.DISALLOWED_DEPENDENCY,
        'Runtime image for this transformation version is no longer ACTIVE.',
      );
    }

    const inputContract = version.inputContract as TransformationInputContract;
    assertExplicitInputVersionsMatchContract(input.inputVersions, inputContract);

    for (const [inputName, versionId] of Object.entries(input.inputVersions)) {
      const expectedDatasetId = inputContract[inputName]!.datasetId;
      const ver = await this.versioningFacade.getVersionById(versionId);
      if (
        !ver ||
        ver.datasetId !== expectedDatasetId ||
        (ver.status !== DatasetVersionStatus.PUBLISHED &&
          ver.status !== DatasetVersionStatus.SUPERSEDED)
      ) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Invalid input version '${versionId}' for input '${inputName}'. Version must exist, belong to dataset '${expectedDatasetId}', and be PUBLISHED or SUPERSEDED.`,
        );
      }

      const datasetProjectId = await this.datasetFacade.resolveProjectIdForDataset(ver.datasetId);
      if (datasetProjectId !== pipeline.projectId) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Input dataset '${ver.datasetId}' does not belong to this project.`,
        );
      }
    }

    const [project, actor] = await Promise.all([
      this.workspaceFacade.getProjectById(pipeline.projectId),
      this.iamFacade.getUserById(ctx.actorId),
    ]);
    if (!project) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
    }

    const activeVersionId = pipeline.activeVersionId;

    const accepted = await this.database.withTransaction(async (tx) => {
      const [inserted] = await tx.db
        .insert(transformationRuns)
        .values({
          pipelineVersionId: activeVersionId,
          transformerNodeId: nodeId,
          transformationVersionId: version.id,
          runMode: TransformationRunMode.EXEC_TEST,
          status: TransformationRunStatus.QUEUED,
          inputVersionsSnapshot: input.inputVersions,
          parameters: input.parameters ?? null,
          triggeredBy: ctx.actorId,
        })
        .returning();

      const jobId = `transform-run-${inserted!.id}`;
      const [updated] = await tx.db
        .update(transformationRuns)
        .set({ bullmqJobId: jobId })
        .where(eq(transformationRuns.id, inserted!.id))
        .returning();

      const runDto = this.toRunDto(updated!, {
        triggeredByName: actor?.fullName,
        transformationVersionNumber: version.versionNumber,
      });

      const response: ExecTestAcceptedResponseDto = {
        jobId,
        resourceId: updated!.id,
        status: 'QUEUED',
        run: runDto,
      };

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: pipeline.projectId,
          actorType: AuditActorType.USER,
          actorId: ctx.actorId,
          action: 'TRANSFORMATION_RUN_QUEUED',
          resourceType: 'TRANSFORMATION_RUN',
          resourceId: updated!.id,
          afterValue: {
            runId: updated!.id,
            pipelineId: pipeline.id,
            transformerNodeId: nodeId,
            transformationVersionId: version.id,
            runMode: TransformationRunMode.EXEC_TEST,
            inputVersionsSnapshot: input.inputVersions,
          },
          correlationId: ctx.correlationId ?? null,
        },
        tx,
      );

      if (ctx.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          ctx.idempotencyRecordId,
          HttpStatus.ACCEPTED,
          { data: response },
          tx,
        );
      }

      return response;
    });

    const payload: TransformRunJobPayload = {
      runId: accepted.resourceId,
      pipelineId: pipeline.id,
      pipelineVersionId: activeVersionId,
      transformerNodeId: nodeId,
      transformationVersionId: version.id,
      projectId: pipeline.projectId,
      organizationId: project.organizationId,
      triggeredBy: ctx.actorId,
      correlationId: ctx.correlationId ?? null,
    };

    try {
      await this.queueProducer.enqueueTransformExec(TRANSFORM_RUN_JOB, payload, {
        jobId: accepted.jobId,
        attempts: 2,
        backoff: { type: 'fixed', delay: 3000 },
      });
    } catch (err) {
      await this.database.db
        .update(transformationRuns)
        .set({
          status: TransformationRunStatus.SYSTEM_ERROR,
          errorSummary: 'Failed to enqueue transformation job.',
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(transformationRuns.id, accepted.resourceId));
      throw err;
    }

    return accepted;
  }

  async triggerExecute(
    pipelineId: string,
    nodeId: string,
    input: ExecuteTransformationBodyInput,
    ctx: MutationContext,
  ): Promise<ExecuteTransformationAcceptedResponseDto> {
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
        'Pipeline must be ACTIVE with an active version to run execute.',
      );
    }

    const activeVersionId = pipeline.activeVersionId;

    const [nodeRows, versionNodes, versionEdges] = await Promise.all([
      this.database.db
        .select({
          node: pipelineNodes,
          transformation: transformations,
        })
        .from(pipelineNodes)
        .innerJoin(transformations, eq(transformations.transformerNodeId, pipelineNodes.id))
        .where(
          and(
            eq(pipelineNodes.id, nodeId),
            eq(pipelineNodes.pipelineId, pipelineId),
            eq(pipelineNodes.nodeType, PipelineNodeType.TRANSFORMER_NODE),
            eq(pipelineNodes.status, EntityStatus.ACTIVE),
          ),
        )
        .limit(1),
      this.database.db
        .select()
        .from(pipelineVersionNodes)
        .where(eq(pipelineVersionNodes.pipelineVersionId, activeVersionId)),
      this.database.db
        .select()
        .from(pipelineVersionEdges)
        .where(eq(pipelineVersionEdges.pipelineVersionId, activeVersionId)),
    ]);

    const target = nodeRows[0];
    if (!target) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Active transformer node not found in this pipeline.',
      );
    }

    const versionNodeById = new Map(versionNodes.map((n) => [n.pipelineNodeId, n]));
    if (!versionNodeById.has(nodeId)) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        'Transformer node is not present in the active pipeline version.',
      );
    }

    const cycleResult = detectCycleInDirectedGraph(
      versionNodes.map((n) => n.pipelineNodeId),
      versionEdges.map((e) => ({ sourceNodeKey: e.sourceNodeId, targetNodeKey: e.targetNodeId })),
    );
    if (cycleResult.hasCycle) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.DAG_CYCLE_DETECTED,
        'Active pipeline DAG contains a cycle.',
        { cycleNodeIds: cycleResult.cycleNodeKeys },
      );
    }

    const resolvedVersionId = input.transformationVersionId ?? target.transformation.latestVersionId;
    if (!resolvedVersionId) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Transformer node has no transformation version yet.',
      );
    }

    const versionRows = await this.database.db
      .select()
      .from(transformationVersions)
      .where(
        and(
          eq(transformationVersions.id, resolvedVersionId),
          eq(transformationVersions.transformationId, target.transformation.id),
        ),
      )
      .limit(1);
    const version = versionRows[0];
    if (!version) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Transformation version not found for this transformer node.',
      );
    }

    const runtimeImage = await this.configFacade.getRuntimeImageById(version.runtimeImageId);
    if (!runtimeImage || runtimeImage.status !== RuntimeImageStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        ErrorCode.DISALLOWED_DEPENDENCY,
        'Runtime image for this transformation version is no longer ACTIVE.',
      );
    }

    const inputContract = version.inputContract as TransformationInputContract;
    const outputContract = version.outputContract as TransformationOutputContract;

    // CONFLICT-29 (EXECUTE only): verify every contract input/output dataset is wired in active DAG edges.
    const wiredInputDatasetIds = new Set<string>();
    const wiredOutputDatasetIds = new Set<string>();
    for (const edge of versionEdges) {
      if (edge.targetNodeId === nodeId && edge.edgeRole === PipelineEdgeRole.INPUT) {
        const src = versionNodeById.get(edge.sourceNodeId);
        if (src && src.nodeType === PipelineNodeType.DATA_NODE && src.datasetId) {
          wiredInputDatasetIds.add(src.datasetId);
        }
      }
      if (edge.sourceNodeId === nodeId && edge.edgeRole === PipelineEdgeRole.OUTPUT) {
        const dst = versionNodeById.get(edge.targetNodeId);
        if (dst && dst.nodeType === PipelineNodeType.DATA_NODE && dst.datasetId) {
          wiredOutputDatasetIds.add(dst.datasetId);
        }
      }
    }

    const missingInputDatasetIds = Array.from(
      new Set(
        Object.values(inputContract)
          .map((e) => e.datasetId)
          .filter((dsId) => !wiredInputDatasetIds.has(dsId)),
      ),
    );
    const missingOutputDatasetIds = Array.from(
      new Set(
        Object.values(outputContract)
          .map((e) => e.targetDatasetId)
          .filter((dsId) => !wiredOutputDatasetIds.has(dsId)),
      ),
    );
    if (missingInputDatasetIds.length > 0 || missingOutputDatasetIds.length > 0) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        ErrorCode.OUTPUT_CONTRACT_MISMATCH,
        'Transformation input/output contract datasets must match active pipeline DAG edges.',
        { missingInputDatasetIds, missingOutputDatasetIds },
      );
    }

    assertExplicitInputVersionsMatchContract(input.inputVersions, inputContract);

    for (const [inputName, versionId] of Object.entries(input.inputVersions)) {
      const expectedDatasetId = inputContract[inputName]!.datasetId;
      const ver = await this.versioningFacade.getVersionById(versionId);
      if (
        !ver ||
        ver.datasetId !== expectedDatasetId ||
        (ver.status !== DatasetVersionStatus.PUBLISHED &&
          ver.status !== DatasetVersionStatus.SUPERSEDED)
      ) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Invalid input version '${versionId}' for input '${inputName}'. Version must exist, belong to dataset '${expectedDatasetId}', and be PUBLISHED or SUPERSEDED.`,
        );
      }

      const datasetProjectId = await this.datasetFacade.resolveProjectIdForDataset(ver.datasetId);
      if (datasetProjectId !== pipeline.projectId) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Input dataset '${ver.datasetId}' does not belong to this project.`,
        );
      }
    }

    const outputEntries = Object.entries(outputContract);
    const targetDatasetIds = Array.from(new Set(outputEntries.map(([, e]) => e.targetDatasetId)));
    const [targetDatasetsMap, activeSchemasMap, project, actor] = await Promise.all([
      this.datasetFacade.getDatasetsByIds(targetDatasetIds),
      this.datasetFacade.getActiveSchemasByDatasetIds(targetDatasetIds),
      this.workspaceFacade.getProjectById(pipeline.projectId),
      this.iamFacade.getUserById(ctx.actorId),
    ]);

    if (!project) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
    }

    for (const [outputName, entry] of outputEntries) {
      const ds = targetDatasetsMap.get(entry.targetDatasetId);
      if (!ds || ds.projectId !== pipeline.projectId || ds.status !== DatasetStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Target dataset '${entry.targetDatasetId}' for output '${outputName}' must exist, be ACTIVE, and belong to this project.`,
        );
      }
      const activeSchema = activeSchemasMap.get(entry.targetDatasetId);
      if (!activeSchema) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.SCHEMA_MISMATCH,
          `Target dataset '${entry.targetDatasetId}' for output '${outputName}' does not have an ACTIVE schema version.`,
          { outputName, targetDatasetId: entry.targetDatasetId },
        );
      }
      if (entry.expectedSchemaVersionId && entry.expectedSchemaVersionId !== activeSchema.id) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.SCHEMA_MISMATCH,
          `Target dataset '${entry.targetDatasetId}' active schema '${activeSchema.id}' does not match expected schema '${entry.expectedSchemaVersionId}'.`,
          {
            outputName,
            targetDatasetId: entry.targetDatasetId,
            expectedSchemaVersionId: entry.expectedSchemaVersionId,
            currentActiveSchemaVersionId: activeSchema.id,
          },
        );
      }
    }

    const accepted = await this.database.withTransaction(async (tx) => {
      // SM-3A: serialize concurrent EXECUTE triggers per transformer node.
      await tx.db
        .select({ id: pipelineNodes.id })
        .from(pipelineNodes)
        .where(eq(pipelineNodes.id, nodeId))
        .for('update');

      const activeRunRows = await tx.db
        .select({ id: transformationRuns.id })
        .from(transformationRuns)
        .where(
          and(
            eq(transformationRuns.transformerNodeId, nodeId),
            eq(transformationRuns.runMode, TransformationRunMode.EXECUTE),
            inArray(transformationRuns.status, [...ACTIVE_EXECUTE_STATUSES]),
          ),
        )
        .limit(1);

      if (activeRunRows[0]) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.CONCURRENT_EXECUTION_EXISTS,
          'An active EXECUTE run is already in progress for this transformer node.',
          { activeRunId: activeRunRows[0].id },
        );
      }

      const [inserted] = await tx.db
        .insert(transformationRuns)
        .values({
          pipelineVersionId: activeVersionId,
          transformerNodeId: nodeId,
          transformationVersionId: version.id,
          runMode: TransformationRunMode.EXECUTE,
          status: TransformationRunStatus.QUEUED,
          inputVersionsSnapshot: input.inputVersions,
          parameters: input.parameters ?? null,
          triggeredBy: ctx.actorId,
        })
        .returning();

      const jobId = `transform-run-${inserted!.id}`;
      const [updated] = await tx.db
        .update(transformationRuns)
        .set({ bullmqJobId: jobId })
        .where(eq(transformationRuns.id, inserted!.id))
        .returning();

      const runDto = this.toRunDto(updated!, {
        triggeredByName: actor?.fullName,
        transformationVersionNumber: version.versionNumber,
      });

      const response: ExecuteTransformationAcceptedResponseDto = {
        jobId,
        resourceId: updated!.id,
        status: 'QUEUED',
        run: runDto,
      };

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: pipeline.projectId,
          actorType: AuditActorType.USER,
          actorId: ctx.actorId,
          action: 'TRANSFORMATION_RUN_QUEUED',
          resourceType: 'TRANSFORMATION_RUN',
          resourceId: updated!.id,
          afterValue: {
            runId: updated!.id,
            pipelineId: pipeline.id,
            transformerNodeId: nodeId,
            transformationVersionId: version.id,
            runMode: TransformationRunMode.EXECUTE,
            inputVersionsSnapshot: input.inputVersions,
          },
          correlationId: ctx.correlationId ?? null,
        },
        tx,
      );

      if (ctx.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          ctx.idempotencyRecordId,
          HttpStatus.ACCEPTED,
          { data: response },
          tx,
        );
      }

      return response;
    });

    const payload: TransformRunJobPayload = {
      runId: accepted.resourceId,
      pipelineId: pipeline.id,
      pipelineVersionId: activeVersionId,
      transformerNodeId: nodeId,
      transformationVersionId: version.id,
      projectId: pipeline.projectId,
      organizationId: project.organizationId,
      triggeredBy: ctx.actorId,
      correlationId: ctx.correlationId ?? null,
    };

    try {
      await this.queueProducer.enqueueTransformExec(TRANSFORM_RUN_JOB, payload, {
        jobId: accepted.jobId,
        attempts: 2,
        backoff: { type: 'fixed', delay: 3000 },
      });
    } catch (err) {
      await this.database.db
        .update(transformationRuns)
        .set({
          status: TransformationRunStatus.SYSTEM_ERROR,
          errorSummary: 'Failed to enqueue transformation job.',
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(transformationRuns.id, accepted.resourceId));
      throw err;
    }

    return accepted;
  }

  async getExecTestResult(runId: string): Promise<ExecTestResultDto> {
    const rows = await this.database.db
      .select({
        id: transformationRuns.id,
        runMode: transformationRuns.runMode,
        status: transformationRuns.status,
      })
      .from(transformationRuns)
      .where(eq(transformationRuns.id, runId))
      .limit(1);

    const run = rows[0];
    if (!run) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Transformation run not found.',
      );
    }

    if (run.runMode !== TransformationRunMode.EXEC_TEST) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Test result preview is only available for EXEC_TEST runs.',
      );
    }

    if (run.status !== TransformationRunStatus.SUCCESS) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        `Test result preview is only available when run status is SUCCESS (current: ${run.status}).`,
      );
    }

    const raw = await this.redisService.client.get(`${EXEC_TEST_REDIS_KEY_PREFIX}${runId}`);
    if (raw === null) {
      throw new AppError(
        HttpStatus.GONE,
        ErrorCode.EXEC_TEST_RESULT_EXPIRED,
        'Exec Test preview result has expired (TTL 30 minutes).',
      );
    }

    return JSON.parse(raw) as ExecTestResultDto;
  }

  async listRunsByNode(
    nodeId: string,
    query: ListTransformationRunsQueryInput,
  ): Promise<{ data: TransformationRunDto[]; meta: OffsetPaginationMeta }> {
    const nodeRows = await this.database.db
      .select({ id: pipelineNodes.id })
      .from(pipelineNodes)
      .where(
        and(
          eq(pipelineNodes.id, nodeId),
          eq(pipelineNodes.nodeType, PipelineNodeType.TRANSFORMER_NODE),
        ),
      )
      .limit(1);
    if (!nodeRows[0]) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Transformer node not found.',
      );
    }

    const limit = await this.resolvePaginationLimit(query.limit);
    const offset = (query.page - 1) * limit;

    const conditions: SQL[] = [eq(transformationRuns.transformerNodeId, nodeId)];
    if (query.status) {
      conditions.push(eq(transformationRuns.status, query.status));
    }
    if (query.runMode) {
      conditions.push(eq(transformationRuns.runMode, query.runMode));
    }
    const whereClause = and(...conditions);

    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(transformationRuns)
        .where(whereClause)
        .orderBy(desc(transformationRuns.queuedAt), desc(transformationRuns.id))
        .limit(limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(transformationRuns)
        .where(whereClause),
    ]);

    const total = countRows[0]?.count ?? 0;
    const data = await this.hydrateRuns(rows);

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

  async getRunById(runId: string): Promise<TransformationRunDto> {
    const rows = await this.database.db
      .select()
      .from(transformationRuns)
      .where(eq(transformationRuns.id, runId))
      .limit(1);
    if (!rows[0]) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Transformation run not found.',
      );
    }
    const [dto] = await this.hydrateRuns(rows);
    return dto!;
  }

  async getRunLogs(
    runId: string,
    query: GetTransformationRunLogsQueryInput,
  ): Promise<TransformationRunLogsResponseDto> {
    const runRows = await this.database.db
      .select({ id: transformationRuns.id, status: transformationRuns.status })
      .from(transformationRuns)
      .where(eq(transformationRuns.id, runId))
      .limit(1);
    const run = runRows[0];
    if (!run) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Transformation run not found.',
      );
    }

    const logRows = await this.database.db
      .select()
      .from(transformationRunLogs)
      .where(
        and(
          eq(transformationRunLogs.transformationRunId, runId),
          gt(transformationRunLogs.seqOffset, query.afterOffset),
        ),
      )
      .orderBy(asc(transformationRunLogs.seqOffset))
      .limit(query.limit + 1);

    const hasMore = logRows.length > query.limit;
    const slice = hasMore ? logRows.slice(0, query.limit) : logRows;
    const nextOffset = slice.length > 0 ? slice[slice.length - 1]!.seqOffset : query.afterOffset;

    const entries: TransformationRunLogEntryDto[] = slice.map((r) => ({
      id: r.id,
      transformationRunId: r.transformationRunId,
      seqOffset: r.seqOffset,
      streamType: r.streamType as LogStreamType,
      content: r.content,
      createdAt: r.createdAt.toISOString(),
    }));

    return {
      runId: run.id,
      status: run.status as TransformationRunStatus,
      afterOffset: query.afterOffset,
      nextOffset,
      hasMore,
      entries,
    };
  }

  async cancelRun(
    runId: string,
    ctx: MutationContext,
  ): Promise<CancelTransformationRunResponseDto> {
    const updatedRow = await this.database.withTransaction(async (tx) => {
      const rows = await tx.db
        .select()
        .from(transformationRuns)
        .where(eq(transformationRuns.id, runId))
        .for('update');
      const run = rows[0];
      if (!run) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Transformation run not found.',
        );
      }

      if (run.status === TransformationRunStatus.CANCELLING) {
        return run;
      }

      if (
        run.status !== TransformationRunStatus.QUEUED &&
        run.status !== TransformationRunStatus.RUNNING
      ) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          `Cannot cancel transformation run in terminal status '${run.status}'.`,
        );
      }

      const scopeRows = await tx.db
        .select({ projectId: pipelines.projectId })
        .from(pipelineNodes)
        .innerJoin(pipelines, eq(pipelineNodes.pipelineId, pipelines.id))
        .where(eq(pipelineNodes.id, run.transformerNodeId))
        .limit(1);
      const projectId = scopeRows[0]?.projectId ?? null;
      const project = projectId
        ? await this.workspaceFacade.getProjectById(projectId, tx)
        : null;

      const now = new Date();
      if (run.status === TransformationRunStatus.QUEUED) {
        const [cancelled] = await tx.db
          .update(transformationRuns)
          .set({
            status: TransformationRunStatus.CANCELLED,
            completedAt: now,
            updatedAt: now,
            errorSummary: 'Cancelled before execution started',
          })
          .where(eq(transformationRuns.id, runId))
          .returning();

        await this.auditFacade.recordEvent(
          {
            organizationId: project?.organizationId ?? null,
            projectId,
            actorType: AuditActorType.USER,
            actorId: ctx.actorId,
            action: 'TRANSFORMATION_RUN_CANCELLED',
            resourceType: 'TRANSFORMATION_RUN',
            resourceId: runId,
            beforeValue: { status: run.status },
            afterValue: { status: TransformationRunStatus.CANCELLED },
            correlationId: ctx.correlationId ?? null,
          },
          tx,
        );

        return cancelled!;
      }

      const [cancelling] = await tx.db
        .update(transformationRuns)
        .set({
          status: TransformationRunStatus.CANCELLING,
          updatedAt: now,
        })
        .where(eq(transformationRuns.id, runId))
        .returning();

      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId,
          actorType: AuditActorType.USER,
          actorId: ctx.actorId,
          action: 'TRANSFORMATION_RUN_CANCEL_REQUESTED',
          resourceType: 'TRANSFORMATION_RUN',
          resourceId: runId,
          beforeValue: { status: run.status },
          afterValue: { status: TransformationRunStatus.CANCELLING },
          correlationId: ctx.correlationId ?? null,
        },
        tx,
      );

      return cancelling!;
    });

    const [run] = await this.hydrateRuns([updatedRow]);
    return { run: run! };
  }
}
