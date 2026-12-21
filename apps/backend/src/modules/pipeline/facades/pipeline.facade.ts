/**
 * Module ownership: pipeline (15 tables — Database Design §2)
 * Owned tables:
 *   - pipelines
 *   - pipeline_versions
 *   - pipeline_nodes
 *   - transformations
 *   - transformation_versions
 *   - pipeline_version_nodes
 *   - pipeline_version_edges
 *   - transformation_runs
 *   - transformation_run_logs
 *   - transformation_drafts
 *   - transformation_draft_inputs
 *   - transformation_draft_outputs
 *   - executions
 *   - execution_inputs
 *   - execution_outputs
 *
 * STRICT FACADE BOUNDARY: Other modules MUST NOT import tables from pipeline.schema.ts directly.
 * All cross-module reads/writes go through PipelineFacade with optional TransactionContext.
 */
import { PipelineNodeType, TransformationRunStatus } from '@dmgw/shared';
import { Injectable } from '@nestjs/common';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  executionInputs,
  executionOutputs,
  executions,
  pipelineNodes,
  pipelines,
  transformationRunLogs,
  transformationRuns,
} from '../../../core/infrastructure/database/schema/pipeline.schema';

export interface RawExecutionProvenance {
  id: string;
  pipelineVersionId: string | null;
  transformerNodeId: string | null;
  transformationVersionId: string | null;
  executedBy: string | null;
  executedAt: string | null;
}

@Injectable()
export class PipelineFacade {
  constructor(private readonly database: DatabaseService) {}

  async countByProject(projectId: string, tx?: TransactionContext): Promise<number> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(pipelines)
      .where(eq(pipelines.projectId, projectId));
    return rows[0]?.count ?? 0;
  }

  async findDirectDownstreamOutputVersionIds(
    supersededInputVersionId: string,
    tx?: TransactionContext,
  ): Promise<string[]> {
    const db = this.database.executor(tx);
    const rows = await db
      .selectDistinct({ datasetVersionId: executionOutputs.datasetVersionId })
      .from(executionInputs)
      .innerJoin(
        executionOutputs,
        eq(executionInputs.executionId, executionOutputs.executionId),
      )
      .where(eq(executionInputs.datasetVersionId, supersededInputVersionId));
    return rows.map((r) => r.datasetVersionId);
  }

  async getExecutionProvenanceById(
    executionId: string,
    tx?: TransactionContext,
  ): Promise<RawExecutionProvenance | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({
        id: executions.id,
        pipelineVersionId: executions.pipelineVersionId,
        transformerNodeId: executions.transformerNodeId,
        transformationVersionId: executions.transformationVersionId,
        publishedBy: executions.publishedBy,
        publishedAt: executions.publishedAt,
      })
      .from(executions)
      .where(eq(executions.id, executionId))
      .limit(1);

    const row = rows[0];
    if (!row) return null;

    return {
      id: row.id,
      pipelineVersionId: row.pipelineVersionId,
      transformerNodeId: row.transformerNodeId,
      transformationVersionId: row.transformationVersionId,
      executedBy: row.publishedBy,
      executedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    };
  }

  async resolveProjectIdForPipeline(
    pipelineId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ projectId: pipelines.projectId })
      .from(pipelines)
      .where(eq(pipelines.id, pipelineId))
      .limit(1);
    return rows[0]?.projectId ?? null;
  }

  async resolveProjectIdForTransformerNode(
    nodeId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ projectId: pipelines.projectId })
      .from(pipelineNodes)
      .innerJoin(pipelines, eq(pipelineNodes.pipelineId, pipelines.id))
      .where(
        and(
          eq(pipelineNodes.id, nodeId),
          eq(pipelineNodes.nodeType, PipelineNodeType.TRANSFORMER_NODE),
        ),
      )
      .limit(1);
    return rows[0]?.projectId ?? null;
  }

  async resolveProjectIdForTransformationRun(
    runId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ projectId: pipelines.projectId })
      .from(transformationRuns)
      .innerJoin(pipelineNodes, eq(transformationRuns.transformerNodeId, pipelineNodes.id))
      .innerJoin(pipelines, eq(pipelineNodes.pipelineId, pipelines.id))
      .where(eq(transformationRuns.id, runId))
      .limit(1);
    return rows[0]?.projectId ?? null;
  }

  async resolveProjectIdForDataNode(
    nodeId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ projectId: pipelines.projectId })
      .from(pipelineNodes)
      .innerJoin(pipelines, eq(pipelineNodes.pipelineId, pipelines.id))
      .where(
        and(
          eq(pipelineNodes.id, nodeId),
          eq(pipelineNodes.nodeType, PipelineNodeType.DATA_NODE),
        ),
      )
      .limit(1);
    return rows[0]?.projectId ?? null;
  }

  async resolveProjectIdForExecution(
    executionId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ projectId: pipelines.projectId })
      .from(executions)
      .innerJoin(pipelineNodes, eq(executions.transformerNodeId, pipelineNodes.id))
      .innerJoin(pipelines, eq(pipelineNodes.pipelineId, pipelines.id))
      .where(eq(executions.id, executionId))
      .limit(1);
    return rows[0]?.projectId ?? null;
  }

  async deleteExpiredTransformationRunLogs(
    projectId: string,
    cutoffDate: Date,
    tx?: TransactionContext,
  ): Promise<number> {
    const db = this.database.executor(tx);
    const runRows = await db
      .select({ id: transformationRuns.id })
      .from(transformationRuns)
      .innerJoin(pipelineNodes, eq(transformationRuns.transformerNodeId, pipelineNodes.id))
      .innerJoin(pipelines, eq(pipelineNodes.pipelineId, pipelines.id))
      .where(
        and(
          eq(pipelines.projectId, projectId),
          inArray(transformationRuns.status, [
            TransformationRunStatus.SUCCESS,
            TransformationRunStatus.FAILED,
            TransformationRunStatus.TIMEOUT,
            TransformationRunStatus.CANCELLED,
            TransformationRunStatus.SYSTEM_ERROR,
          ]),
        ),
      );

    if (runRows.length === 0) return 0;

    const runIds = runRows.map((r) => r.id);
    const deleted = await db
      .delete(transformationRunLogs)
      .where(
        and(
          inArray(transformationRunLogs.transformationRunId, runIds),
          lt(transformationRunLogs.createdAt, cutoffDate),
        ),
      )
      .returning({ id: transformationRunLogs.id });

    return deleted.length;
  }
}
