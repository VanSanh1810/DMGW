import {
  ArtifactCleanupReason,
  AuditActorType,
  DatasetVersionOperationType,
  ErrorCode,
  type ExecutionDto,
  type ExecutionInputDto,
  type ExecutionOutputDto,
  type OffsetPaginationMeta,
  PipelineNodeType,
  type PublishDraftOutputResultDto,
  type PublishDraftResponseDto,
  type QueryDraftOutputRowsResponseDto,
  type RejectDraftResponseDto,
  type SchemaMismatchTargetDto,
  type StaleTargetDatasetDto,
  SystemConfigKey,
  type TransformationDependencyManifest,
  type TransformationDraftDto,
  type TransformationDraftInputDto,
  type TransformationDraftOutputDto,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  executionInputs,
  executionOutputs,
  executions,
  pipelineNodes,
  pipelineVersions,
  pipelines,
  transformationDraftInputs,
  transformationDraftOutputs,
  transformationDrafts,
  transformationVersions,
} from '../../../core/infrastructure/database/schema/pipeline.schema';
import { IdempotencyService } from '../../../core/infrastructure/idempotency/idempotency.module';
import { ArtifactCleanupService } from '../../../core/infrastructure/s3/artifact-cleanup.service';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ChangeManagementFacade } from '../../change-management/facades/change-management.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import { VersioningFacade } from '../../versioning/facades/versioning.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import {
  type PublishDraftBodyInput,
  type QueryDraftOutputRowsBodyInput,
  type RejectDraftBodyInput,
} from '../dto/pipeline-draft.dto';
import { PipelineFacade } from '../facades/pipeline.facade';
import { type MutationContext } from './pipeline.service';

@Injectable()
export class TransformationDraftService {
  constructor(
    private readonly database: DatabaseService,
    private readonly auditFacade: AuditFacade,
    private readonly configFacade: ConfigFacade,
    private readonly iamFacade: IamFacade,
    private readonly idempotencyService: IdempotencyService,
    private readonly artifactCleanupService: ArtifactCleanupService,
    private readonly pipelineFacade: PipelineFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => VersioningFacade))
    private readonly versioningFacade: VersioningFacade,
    @Inject(forwardRef(() => ChangeManagementFacade))
    private readonly changeManagementFacade: ChangeManagementFacade,
  ) {}

  private async resolveDataPaginationLimit(requestedLimit?: number): Promise<number> {
    const [maxCfg, defaultCfg] = await Promise.all([
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DATA_MAX_LIMIT),
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DATA_DEFAULT_LIMIT),
    ]);
    const maxLimit = typeof maxCfg === 'number' && maxCfg > 0 ? maxCfg : 200;
    const defaultLimit = typeof defaultCfg === 'number' && defaultCfg > 0 ? defaultCfg : 50;
    return Math.min(Math.max(1, requestedLimit ?? defaultLimit), maxLimit);
  }

  async getCurrentDraft(nodeId: string): Promise<TransformationDraftDto | null> {
    const nodeRows = await this.database.db
      .select({
        id: pipelineNodes.id,
        pipelineId: pipelineNodes.pipelineId,
      })
      .from(pipelineNodes)
      .where(
        and(
          eq(pipelineNodes.id, nodeId),
          eq(pipelineNodes.nodeType, PipelineNodeType.TRANSFORMER_NODE),
        ),
      )
      .limit(1);

    const node = nodeRows[0];
    if (!node) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Transformer node not found.',
      );
    }

    const draftRows = await this.database.db
      .select()
      .from(transformationDrafts)
      .where(eq(transformationDrafts.transformerNodeId, nodeId))
      .limit(1);

    const draft = draftRows[0];
    if (!draft) {
      return null;
    }

    const [inputRows, outputRows, tvRows, usersMap] = await Promise.all([
      this.database.db
        .select()
        .from(transformationDraftInputs)
        .where(eq(transformationDraftInputs.draftId, draft.id))
        .orderBy(asc(transformationDraftInputs.id)),
      this.database.db
        .select()
        .from(transformationDraftOutputs)
        .where(eq(transformationDraftOutputs.draftId, draft.id))
        .orderBy(asc(transformationDraftOutputs.outputName)),
      this.database.db
        .select({ versionNumber: transformationVersions.versionNumber })
        .from(transformationVersions)
        .where(eq(transformationVersions.id, draft.transformationVersionId))
        .limit(1),
      this.iamFacade.getUsersByIds([draft.createdBy]),
    ]);

    const datasetIds = Array.from(
      new Set([
        ...inputRows.map((i) => i.datasetId),
        ...outputRows.map((o) => o.targetDatasetId),
      ]),
    );
    const datasetsMap = await this.datasetFacade.getDatasetsByIds(datasetIds);

    const versionIds = Array.from(
      new Set([
        ...inputRows.map((i) => i.datasetVersionId),
        ...outputRows
          .map((o) => o.expectedBaseVersionId)
          .filter((id): id is string => id !== null),
        ...Array.from(datasetsMap.values())
          .map((ds) => ds.currentVersionId)
          .filter((id): id is string => id !== null),
      ]),
    );
    const versionsMap = await this.versioningFacade.getVersionSummariesByIds(versionIds);

    const inputs: TransformationDraftInputDto[] = inputRows.map((inp) => {
      const ds = datasetsMap.get(inp.datasetId);
      const ver = versionsMap.get(inp.datasetVersionId);
      return {
        id: inp.id,
        inputName: inp.inputName,
        datasetId: inp.datasetId,
        datasetCode: ds?.code,
        datasetName: ds?.name,
        datasetVersionId: inp.datasetVersionId,
        datasetVersionNumber: ver?.versionNumber,
        datasetVersionStatus: ver?.status,
      };
    });

    const staleTargetDatasets: StaleTargetDatasetDto[] = [];
    const schemaMismatchTargets: SchemaMismatchTargetDto[] = [];

    const outputs: TransformationDraftOutputDto[] = outputRows.map((out) => {
      const ds = datasetsMap.get(out.targetDatasetId);
      const currentTargetVersionId = ds?.currentVersionId ?? null;
      const currentActiveSchemaVersionId = ds?.activeSchemaVersionId ?? null;
      const expectedBaseVersionId = out.expectedBaseVersionId ?? null;
      const isTargetVersionChanged = expectedBaseVersionId !== currentTargetVersionId;
      const isSchemaMismatched = out.validatedSchemaVersionId !== currentActiveSchemaVersionId;

      if (isTargetVersionChanged) {
        staleTargetDatasets.push({
          outputName: out.outputName,
          targetDatasetId: out.targetDatasetId,
          targetDatasetCode: ds?.code,
          targetDatasetName: ds?.name,
          expectedBaseVersionId,
          currentVersionId: currentTargetVersionId,
        });
      }
      if (isSchemaMismatched) {
        schemaMismatchTargets.push({
          outputName: out.outputName,
          targetDatasetId: out.targetDatasetId,
          validatedSchemaVersionId: out.validatedSchemaVersionId,
          currentActiveSchemaVersionId,
        });
      }

      return {
        id: out.id,
        outputName: out.outputName,
        targetDatasetId: out.targetDatasetId,
        targetDatasetCode: ds?.code,
        targetDatasetName: ds?.name,
        expectedBaseVersionId,
        expectedBaseVersionNumber: expectedBaseVersionId
          ? (versionsMap.get(expectedBaseVersionId)?.versionNumber ?? null)
          : null,
        currentTargetVersionId,
        currentTargetVersionNumber: currentTargetVersionId
          ? (versionsMap.get(currentTargetVersionId)?.versionNumber ?? null)
          : null,
        validatedSchemaVersionId: out.validatedSchemaVersionId,
        currentActiveSchemaVersionId,
        isTargetVersionChanged,
        isSchemaMismatched,
        artifactS3Key: out.artifactS3Key,
        contentHash: out.contentHash,
        recordCount: out.recordCount,
        validationSummary: (out.validationSummary as Record<string, unknown> | null) ?? null,
      };
    });

    return {
      id: draft.id,
      transformerNodeId: draft.transformerNodeId,
      pipelineId: node.pipelineId,
      sourceRunId: draft.sourceRunId,
      pipelineVersionId: draft.pipelineVersionId,
      transformationVersionId: draft.transformationVersionId,
      transformationVersionNumber: tvRows[0]?.versionNumber,
      runtimeImageTag: draft.runtimeImageTag,
      dependencyManifest: draft.dependencyManifest as TransformationDependencyManifest,
      parameters: (draft.parameters as Record<string, unknown> | null) ?? null,
      outputValidationResult: (draft.outputValidationResult as Record<string, unknown>) ?? {},
      createdBy: draft.createdBy,
      createdByName: usersMap.get(draft.createdBy)?.fullName,
      createdAt: draft.createdAt.toISOString(),
      inputs,
      outputs,
      staleTargetDatasets,
      schemaMismatchTargets,
    };
  }

  async queryDraftOutputRows(
    nodeId: string,
    outputName: string,
    body: QueryDraftOutputRowsBodyInput,
  ): Promise<{ data: QueryDraftOutputRowsResponseDto; meta: OffsetPaginationMeta }> {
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

    const draftRows = await this.database.db
      .select({ id: transformationDrafts.id })
      .from(transformationDrafts)
      .where(eq(transformationDrafts.transformerNodeId, nodeId))
      .limit(1);
    const draft = draftRows[0];
    if (!draft) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'No active transformation draft found for this transformer node.',
      );
    }

    const outputRows = await this.database.db
      .select()
      .from(transformationDraftOutputs)
      .where(
        and(
          eq(transformationDraftOutputs.draftId, draft.id),
          eq(transformationDraftOutputs.outputName, outputName),
        ),
      )
      .limit(1);
    const out = outputRows[0];
    if (!out) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        `Draft output '${outputName}' not found.`,
      );
    }

    const [schema, limit] = await Promise.all([
      this.datasetFacade.getSchemaVersionById(out.validatedSchemaVersionId),
      this.resolveDataPaginationLimit(body.limit),
    ]);
    if (!schema) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Validated schema version for draft output not found.',
      );
    }

    const queried = await this.versioningFacade.queryParquetRowsByS3Key({
      s3Key: out.artifactS3Key,
      recordCount: out.recordCount,
      schema,
      query: body,
      page: body.page,
      limit,
    });

    return {
      data: {
        draftId: draft.id,
        outputName: out.outputName,
        targetDatasetId: out.targetDatasetId,
        schemaVersionId: out.validatedSchemaVersionId,
        businessKeyColumns: schema.businessKeyColumns,
        columns: queried.columns,
        rows: queried.rows,
      },
      meta: queried.meta,
    };
  }

  async rejectDraft(
    nodeId: string,
    body: RejectDraftBodyInput,
    ctx: MutationContext,
  ): Promise<RejectDraftResponseDto> {
    return this.database.withTransaction(async (tx) => {
      // CONFLICT-28 lock order: lock pipeline_nodes FOR UPDATE first.
      const nodeRows = await tx.db
        .select({
          id: pipelineNodes.id,
          pipelineId: pipelineNodes.pipelineId,
        })
        .from(pipelineNodes)
        .where(
          and(
            eq(pipelineNodes.id, nodeId),
            eq(pipelineNodes.nodeType, PipelineNodeType.TRANSFORMER_NODE),
          ),
        )
        .for('update');

      const node = nodeRows[0];
      if (!node) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Transformer node not found.',
        );
      }

      const draftRows = await tx.db
        .select()
        .from(transformationDrafts)
        .where(eq(transformationDrafts.transformerNodeId, nodeId))
        .limit(1);
      const draft = draftRows[0];
      if (!draft) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'No active transformation draft found for this transformer node.',
        );
      }

      if (body.expectedDraftId && body.expectedDraftId !== draft.id) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Draft has been replaced since it was loaded.',
          { expectedDraftId: body.expectedDraftId, currentDraftId: draft.id },
        );
      }

      const outputs = await tx.db
        .select({ artifactS3Key: transformationDraftOutputs.artifactS3Key })
        .from(transformationDraftOutputs)
        .where(eq(transformationDraftOutputs.draftId, draft.id));

      for (const out of outputs) {
        await this.artifactCleanupService.recordPendingCleanup(
          {
            s3Key: out.artifactS3Key,
            reasonType: ArtifactCleanupReason.DRAFT_REJECTED,
          },
          tx,
        );
      }

      await tx.db.delete(transformationDrafts).where(eq(transformationDrafts.id, draft.id));

      const pipelineRows = await tx.db
        .select({ projectId: pipelines.projectId })
        .from(pipelines)
        .where(eq(pipelines.id, node.pipelineId))
        .limit(1);
      const projectId = pipelineRows[0]?.projectId ?? null;
      const project = projectId ? await this.workspaceFacade.getProjectById(projectId, tx) : null;

      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId,
          actorType: AuditActorType.USER,
          actorId: ctx.actorId,
          action: 'TRANSFORM_DRAFT_REJECTED',
          resourceType: 'TRANSFORMATION_DRAFT',
          resourceId: draft.id,
          beforeValue: {
            draftId: draft.id,
            transformerNodeId: nodeId,
            sourceRunId: draft.sourceRunId,
            outputCount: outputs.length,
          },
          reason: body.reason ?? null,
          correlationId: ctx.correlationId ?? null,
        },
        tx,
      );

      return {
        deletedDraftId: draft.id,
        transformerNodeId: nodeId,
        queuedCleanupCount: outputs.length,
      };
    });
  }

  async publishDraft(
    nodeId: string,
    body: PublishDraftBodyInput,
    ctx: MutationContext,
  ): Promise<PublishDraftResponseDto> {
    return this.database.withTransaction(async (tx) => {
      // CONFLICT-28 mandatory lock order: lock pipeline_nodes FOR UPDATE BEFORE lockDatasetsForUpdate.
      const nodeRows = await tx.db
        .select({
          id: pipelineNodes.id,
          pipelineId: pipelineNodes.pipelineId,
          nodeKey: pipelineNodes.nodeKey,
          name: pipelineNodes.name,
        })
        .from(pipelineNodes)
        .where(
          and(
            eq(pipelineNodes.id, nodeId),
            eq(pipelineNodes.nodeType, PipelineNodeType.TRANSFORMER_NODE),
          ),
        )
        .for('update');

      const node = nodeRows[0];
      if (!node) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Transformer node not found.',
        );
      }

      const draftRows = await tx.db
        .select()
        .from(transformationDrafts)
        .where(eq(transformationDrafts.transformerNodeId, nodeId))
        .limit(1);
      const draft = draftRows[0];
      if (!draft) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'No active transformation draft found for this transformer node.',
        );
      }

      if (body.expectedDraftId && body.expectedDraftId !== draft.id) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Draft has been replaced since it was loaded.',
          { expectedDraftId: body.expectedDraftId, currentDraftId: draft.id },
        );
      }

      const [inputs, outputs] = await Promise.all([
        tx.db
          .select()
          .from(transformationDraftInputs)
          .where(eq(transformationDraftInputs.draftId, draft.id))
          .orderBy(asc(transformationDraftInputs.id)),
        tx.db
          .select()
          .from(transformationDraftOutputs)
          .where(eq(transformationDraftOutputs.draftId, draft.id))
          .orderBy(asc(transformationDraftOutputs.outputName)),
      ]);

      const uniqueTargetIds = Array.from(new Set(outputs.map((o) => o.targetDatasetId)));
      const lockedDatasets = await this.database.lockDatasetsForUpdate(uniqueTargetIds, tx);
      const lockedById = new Map(lockedDatasets.map((d) => [d.id, d]));

      if (lockedDatasets.length !== uniqueTargetIds.length) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'One or more target datasets no longer exist.',
        );
      }

      const lockedDatasetIds = lockedDatasets
        .filter((d) => d.pendingCommitId !== null)
        .map((d) => d.id);
      if (lockedDatasetIds.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DATASET_LOCKED,
          'One or more target datasets currently have a commit in progress.',
          { lockedDatasetIds },
        );
      }

      const mismatchedTargets: SchemaMismatchTargetDto[] = [];
      for (const out of outputs) {
        const locked = lockedById.get(out.targetDatasetId)!;
        if ((locked.activeSchemaVersionId ?? null) !== out.validatedSchemaVersionId) {
          mismatchedTargets.push({
            outputName: out.outputName,
            targetDatasetId: out.targetDatasetId,
            validatedSchemaVersionId: out.validatedSchemaVersionId,
            currentActiveSchemaVersionId: locked.activeSchemaVersionId ?? null,
          });
        }
      }
      if (mismatchedTargets.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.SCHEMA_MISMATCH,
          'One or more target datasets changed Active Schema since Execute. Re-execute before publishing.',
          { mismatchedTargets },
        );
      }

      // SM-3B: detect target version drift (including null -> realVersion).
      const changedTargets: StaleTargetDatasetDto[] = [];
      for (const out of outputs) {
        const locked = lockedById.get(out.targetDatasetId)!;
        const currentVersionId = locked.currentVersionId ?? null;
        const expectedBaseVersionId = out.expectedBaseVersionId ?? null;
        if (currentVersionId !== expectedBaseVersionId) {
          const acknowledged =
            body.acknowledgedTargetVersions !== undefined &&
            Object.prototype.hasOwnProperty.call(
              body.acknowledgedTargetVersions,
              out.targetDatasetId,
            ) &&
            (body.acknowledgedTargetVersions[out.targetDatasetId] ?? null) === currentVersionId;
          if (!acknowledged) {
            changedTargets.push({
              outputName: out.outputName,
              targetDatasetId: out.targetDatasetId,
              expectedBaseVersionId,
              currentVersionId,
            });
          }
        }
      }
      if (changedTargets.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.TARGET_VERSION_CHANGED,
          'One or more target datasets have a newer version since Execute. Confirm acknowledgedTargetVersions before publishing.',
          { changedTargets },
        );
      }

      const pipelineRows = await tx.db
        .select({
          id: pipelines.id,
          projectId: pipelines.projectId,
          code: pipelines.code,
          name: pipelines.name,
        })
        .from(pipelines)
        .where(eq(pipelines.id, node.pipelineId))
        .limit(1);
      const pipeline = pipelineRows[0];
      if (!pipeline) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Pipeline not found.',
        );
      }

      const project = await this.workspaceFacade.getProjectById(pipeline.projectId, tx);
      if (!project) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Project not found.',
        );
      }

      const [execution] = await tx.db
        .insert(executions)
        .values({
          pipelineVersionId: draft.pipelineVersionId,
          transformerNodeId: nodeId,
          transformationVersionId: draft.transformationVersionId,
          sourceRunId: draft.sourceRunId,
          runtimeImageTag: draft.runtimeImageTag,
          dependencyManifest: draft.dependencyManifest,
          parameters: draft.parameters,
          publishedBy: ctx.actorId,
        })
        .returning();

      if (!execution) {
        throw new AppError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          ErrorCode.INTERNAL_SERVER_ERROR,
          'Failed to create execution record.',
        );
      }

      const insertedInputs =
        inputs.length > 0
          ? await tx.db
              .insert(executionInputs)
              .values(
                inputs.map((inp) => ({
                  executionId: execution.id,
                  inputName: inp.inputName,
                  datasetId: inp.datasetId,
                  datasetVersionId: inp.datasetVersionId,
                })),
              )
              .returning()
          : [];

      const publishedOutputs: PublishDraftOutputResultDto[] = [];
      const insertedOutputs: Array<typeof executionOutputs.$inferSelect> = [];

      for (const out of outputs) {
        const locked = lockedById.get(out.targetDatasetId)!;
        const published = await this.versioningFacade.publishVersion(
          {
            datasetId: out.targetDatasetId,
            parentVersionId: locked.currentVersionId,
            schemaVersionId: out.validatedSchemaVersionId,
            operationType: DatasetVersionOperationType.TRANSFORMATION_PUBLISH,
            sourceExecutionId: execution.id,
            transformationVersionId: draft.transformationVersionId,
            s3Key: out.artifactS3Key,
            contentHash: out.contentHash,
            recordCount: out.recordCount,
            changeSummary: {
              outputName: out.outputName,
              sourceExecutionId: execution.id,
              recordCount: out.recordCount,
            },
            createdBy: ctx.actorId,
          },
          tx,
        );

        const [execOut] = await tx.db
          .insert(executionOutputs)
          .values({
            executionId: execution.id,
            outputName: out.outputName,
            datasetId: out.targetDatasetId,
            datasetVersionId: published.version.id,
          })
          .returning();
        if (execOut) {
          insertedOutputs.push(execOut);
        }

        await this.datasetFacade.finalizePublishedVersionOnDataset(
          {
            datasetId: out.targetDatasetId,
            newVersionId: published.version.id,
          },
          tx,
        );

        const unavailable =
          await this.changeManagementFacade.markOpenItemsUnavailableByVersionChange(
            {
              datasetId: out.targetDatasetId,
              organizationId: project.organizationId,
              projectId: pipeline.projectId,
              newVersionId: published.version.id,
              actorId: ctx.actorId,
              systemActorName: 'TRANSFORM_PUBLISH',
              correlationId: ctx.correlationId ?? null,
            },
            tx,
          );

        let outdatedDownstreamCount = 0;
        if (published.supersededVersionId !== null) {
          const downstreamIds = await this.pipelineFacade.findDirectDownstreamOutputVersionIds(
            published.supersededVersionId,
            tx,
          );
          outdatedDownstreamCount = await this.versioningFacade.markVersionsOutdated(
            downstreamIds,
            tx,
          );
        }

        publishedOutputs.push({
          outputName: out.outputName,
          datasetId: out.targetDatasetId,
          datasetVersionId: published.version.id,
          versionNumber: published.version.versionNumber,
          supersededVersionId: published.supersededVersionId,
          unavailableChangeRequestCount: unavailable.unavailableChangeRequestCount,
          unavailableChangeSetCount: unavailable.unavailableChangeSetCount,
          outdatedDownstreamCount,
        });
      }

      // Delete draft row only — artifactS3Key is now owned by published dataset_versions (never enqueue cleanup).
      await tx.db.delete(transformationDrafts).where(eq(transformationDrafts.id, draft.id));

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: pipeline.projectId,
          actorType: AuditActorType.USER,
          actorId: ctx.actorId,
          action: 'TRANSFORM_DRAFT_PUBLISHED',
          resourceType: 'EXECUTION',
          resourceId: execution.id,
          afterValue: {
            executionId: execution.id,
            draftId: draft.id,
            publishedOutputs,
          },
          correlationId: ctx.correlationId ?? null,
        },
        tx,
      );

      const executionDto = await this.hydrateExecutionInTx(
        {
          execution,
          pipeline,
          node,
          inputRows: insertedInputs,
          outputRows: insertedOutputs,
        },
        tx,
      );

      const response: PublishDraftResponseDto = {
        execution: executionDto,
        publishedOutputs,
      };

      if (ctx.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          ctx.idempotencyRecordId,
          HttpStatus.OK,
          { data: response },
          tx,
        );
      }

      return response;
    });
  }

  private async hydrateExecutionInTx(
    params: {
      execution: typeof executions.$inferSelect;
      pipeline: { id: string; code: string; name: string };
      node: { id: string; nodeKey: string; name: string };
      inputRows: Array<typeof executionInputs.$inferSelect>;
      outputRows: Array<typeof executionOutputs.$inferSelect>;
    },
    tx: TransactionContext,
  ): Promise<ExecutionDto> {
    const { execution, pipeline, node, inputRows, outputRows } = params;

    const datasetIds = Array.from(
      new Set([...inputRows.map((i) => i.datasetId), ...outputRows.map((o) => o.datasetId)]),
    );
    const versionIds = Array.from(
      new Set([
        ...inputRows.map((i) => i.datasetVersionId),
        ...outputRows.map((o) => o.datasetVersionId),
      ]),
    );

    const [pvRows, tvRows, datasetsMap, versionsMap, usersMap] = await Promise.all([
      tx.db
        .select({ versionNumber: pipelineVersions.versionNumber })
        .from(pipelineVersions)
        .where(eq(pipelineVersions.id, execution.pipelineVersionId))
        .limit(1),
      tx.db
        .select({ versionNumber: transformationVersions.versionNumber })
        .from(transformationVersions)
        .where(eq(transformationVersions.id, execution.transformationVersionId))
        .limit(1),
      this.datasetFacade.getDatasetsByIds(datasetIds, tx),
      this.versioningFacade.getVersionSummariesByIds(versionIds, tx),
      this.iamFacade.getUsersByIds([execution.publishedBy], tx),
    ]);

    const publisher = usersMap.get(execution.publishedBy);

    const execInputs: ExecutionInputDto[] = inputRows.map((inp) => {
      const ds = datasetsMap.get(inp.datasetId);
      const ver = versionsMap.get(inp.datasetVersionId);
      return {
        id: inp.id,
        inputName: inp.inputName,
        datasetId: inp.datasetId,
        datasetCode: ds?.code,
        datasetName: ds?.name,
        datasetVersionId: inp.datasetVersionId,
        datasetVersionNumber: ver?.versionNumber,
        datasetVersionStatus: ver?.status,
        isOutdated: ver?.isOutdated,
      };
    });

    const execOutputs: ExecutionOutputDto[] = outputRows.map((out) => {
      const ds = datasetsMap.get(out.datasetId);
      const ver = versionsMap.get(out.datasetVersionId);
      return {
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
      };
    });

    return {
      id: execution.id,
      pipelineId: pipeline.id,
      pipelineCode: pipeline.code,
      pipelineName: pipeline.name,
      pipelineVersionId: execution.pipelineVersionId,
      pipelineVersionNumber: pvRows[0]?.versionNumber,
      transformerNodeId: execution.transformerNodeId,
      transformerNodeKey: node.nodeKey,
      transformerNodeName: node.name,
      transformationVersionId: execution.transformationVersionId,
      transformationVersionNumber: tvRows[0]?.versionNumber,
      sourceRunId: execution.sourceRunId,
      runtimeImageTag: execution.runtimeImageTag,
      dependencyManifest: execution.dependencyManifest as TransformationDependencyManifest,
      parameters: (execution.parameters as Record<string, unknown> | null) ?? null,
      publishedBy: execution.publishedBy,
      publishedByName: publisher?.fullName,
      publishedByEmail: publisher?.email,
      publishedAt: execution.publishedAt.toISOString(),
      inputs: execInputs,
      outputs: execOutputs,
    };
  }
}
