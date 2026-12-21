'use client';

import {
  type CancelTransformationRunResponseDto,
  type CreatePipelineRequestDto,
  type CreateTransformationVersionRequestDto,
  type CreateTransformerNodeRequestDto,
  type EntityStatus,
  type ExecTestAcceptedResponseDto,
  type ExecTestResultDto,
  type ExecTestTransformationRequestDto,
  type ExecuteTransformationAcceptedResponseDto,
  type ExecuteTransformationRequestDto,
  type ExecutionDto,
  type ExpandLineageRequestDto,
  type ExpandLineageResponseDto,
  type InitialLineageResponseDto,
  type OffsetPaginationMeta,
  type PipelineDto,
  type PipelineGraphDto,
  type PipelineVersionSummaryDto,
  type PublishDraftRequestDto,
  type PublishDraftResponseDto,
  type QueryDraftOutputRowsResponseDto,
  type QueryVersionRowsRequestDto,
  type RejectDraftRequestDto,
  type RejectDraftResponseDto,
  type RestorePipelineVersionRequestDto,
  type RuntimeImageDto,
  type SavePipelineGraphRequestDto,
  type TransformationDraftDto,
  type TransformationRunDto,
  type TransformationRunLogsResponseDto,
  type TransformationRunMode,
  type TransformationRunStatus,
  type TransformationVersionDto,
  type TransformerNodeDto,
  type UpdatePipelineLayoutRequestDto,
  type UpdatePipelineRequestDto,
} from '@dmgw/shared';
import { apiRequest, apiRequestWithMeta, generateIdempotencyKey } from '@/lib/api-client';

export interface DraftOutputRowsPageResponse {
  data: QueryDraftOutputRowsResponseDto;
  meta: OffsetPaginationMeta;
}

export interface UpdatePipelineLayoutResponseDto {
  pipelineId: string;
  updatedCount: number;
  updatedNodeIds: string[];
}

function toQueryString(
  params?: Record<string, string | number | boolean | undefined>,
): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val === undefined || val === '') continue;
    sp.set(key, String(val));
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

function idempotencyHeader(idempotencyKey?: string): Record<string, string> {
  return { 'Idempotency-Key': idempotencyKey ?? generateIdempotencyKey() };
}

export const pipelineApi = {
  listPipelines(
    projectId: string,
    params?: { status?: EntityStatus; page?: number; limit?: number },
  ) {
    return apiRequestWithMeta<PipelineDto>(`/pipelines${toQueryString({ projectId, ...params })}`);
  },

  createPipeline(body: CreatePipelineRequestDto, idempotencyKey?: string) {
    return apiRequest<PipelineDto>('/pipelines', {
      method: 'POST',
      body,
      headers: idempotencyHeader(idempotencyKey),
    });
  },

  getPipeline(pipelineId: string) {
    return apiRequest<PipelineDto>(`/pipelines/${pipelineId}`);
  },

  updatePipeline(pipelineId: string, body: UpdatePipelineRequestDto) {
    return apiRequest<PipelineDto>(`/pipelines/${pipelineId}`, {
      method: 'PATCH',
      body,
    });
  },

  listTransformers(pipelineId: string) {
    return apiRequest<TransformerNodeDto[]>(`/pipelines/${pipelineId}/transformers`);
  },

  createTransformer(
    pipelineId: string,
    body: CreateTransformerNodeRequestDto,
    idempotencyKey?: string,
  ) {
    return apiRequest<TransformerNodeDto>(`/pipelines/${pipelineId}/transformers`, {
      method: 'POST',
      body,
      headers: idempotencyHeader(idempotencyKey),
    });
  },

  listVersions(nodeId: string, params?: { page?: number; limit?: number }) {
    return apiRequestWithMeta<TransformationVersionDto>(
      `/transformers/${nodeId}/versions${toQueryString(params)}`,
    );
  },

  getVersion(nodeId: string, versionId: string) {
    return apiRequest<TransformationVersionDto>(
      `/transformers/${nodeId}/versions/${versionId}`,
    );
  },

  createVersion(
    nodeId: string,
    body: CreateTransformationVersionRequestDto,
    idempotencyKey?: string,
  ) {
    return apiRequest<TransformationVersionDto>(`/transformers/${nodeId}/versions`, {
      method: 'POST',
      body,
      headers: idempotencyHeader(idempotencyKey),
    });
  },

  execTest(
    pipelineId: string,
    nodeId: string,
    body: ExecTestTransformationRequestDto,
    idempotencyKey?: string,
  ) {
    return apiRequest<ExecTestAcceptedResponseDto>(
      `/pipelines/${pipelineId}/transformers/${nodeId}/exec-test`,
      {
        method: 'POST',
        body,
        headers: idempotencyHeader(idempotencyKey),
      },
    );
  },

  listRuns(
    nodeId: string,
    params?: {
      status?: TransformationRunStatus;
      runMode?: TransformationRunMode;
      page?: number;
      limit?: number;
    },
  ) {
    return apiRequestWithMeta<TransformationRunDto>(
      `/transformers/${nodeId}/runs${toQueryString(params)}`,
    );
  },

  getRun(runId: string) {
    return apiRequest<TransformationRunDto>(`/runs/${runId}`);
  },

  getRunLogs(runId: string, params?: { afterOffset?: number; limit?: number }) {
    return apiRequest<TransformationRunLogsResponseDto>(
      `/runs/${runId}/logs${toQueryString(params)}`,
    );
  },

  cancelRun(runId: string) {
    return apiRequest<CancelTransformationRunResponseDto>(`/runs/${runId}/cancel`, {
      method: 'POST',
    });
  },

  listRuntimeImages() {
    return apiRequest<RuntimeImageDto[]>('/runtime-images');
  },

  // --- Phase 7: DAG Graph, Layout, Versions & Restore ---

  getPipelineGraph(pipelineId: string, versionId?: string) {
    return apiRequest<PipelineGraphDto>(
      `/pipelines/${pipelineId}/graph${toQueryString({ versionId })}`,
    );
  },

  savePipelineGraph(pipelineId: string, body: SavePipelineGraphRequestDto) {
    return apiRequest<PipelineGraphDto>(`/pipelines/${pipelineId}/graph`, {
      method: 'PUT',
      body,
    });
  },

  updatePipelineLayout(pipelineId: string, body: UpdatePipelineLayoutRequestDto) {
    return apiRequest<UpdatePipelineLayoutResponseDto>(`/pipelines/${pipelineId}/layout`, {
      method: 'PATCH',
      body,
    });
  },

  listPipelineVersions(pipelineId: string, params?: { page?: number; limit?: number }) {
    return apiRequestWithMeta<PipelineVersionSummaryDto>(
      `/pipelines/${pipelineId}/versions${toQueryString(params)}`,
    );
  },

  restorePipelineVersion(
    pipelineId: string,
    versionId: string,
    body?: RestorePipelineVersionRequestDto,
  ) {
    return apiRequest<PipelineGraphDto>(
      `/pipelines/${pipelineId}/versions/${versionId}/restore`,
      {
        method: 'POST',
        body: body ?? {},
      },
    );
  },

  // --- Phase 7: Execute, EXEC_TEST Preview & Draft Lifecycle ---

  executeTransformation(
    pipelineId: string,
    nodeId: string,
    body: ExecuteTransformationRequestDto,
    idempotencyKey?: string,
  ) {
    return apiRequest<ExecuteTransformationAcceptedResponseDto>(
      `/pipelines/${pipelineId}/transformers/${nodeId}/execute`,
      {
        method: 'POST',
        body,
        headers: idempotencyHeader(idempotencyKey),
      },
    );
  },

  getExecTestResult(runId: string) {
    return apiRequest<ExecTestResultDto>(`/runs/${runId}/test-result`);
  },

  getCurrentDraft(nodeId: string) {
    return apiRequest<TransformationDraftDto | null>(`/transformers/${nodeId}/draft`);
  },

  queryDraftOutputRows(
    nodeId: string,
    outputName: string,
    body: QueryVersionRowsRequestDto,
  ): Promise<DraftOutputRowsPageResponse> {
    return apiRequestWithMeta<never>(
      `/transformers/${nodeId}/draft/outputs/${encodeURIComponent(outputName)}/rows/query`,
      {
        method: 'POST',
        body,
      },
    ) as unknown as Promise<DraftOutputRowsPageResponse>;
  },

  publishDraft(nodeId: string, body?: PublishDraftRequestDto, idempotencyKey?: string) {
    return apiRequest<PublishDraftResponseDto>(`/transformers/${nodeId}/draft/publish`, {
      method: 'POST',
      body: body ?? {},
      headers: idempotencyHeader(idempotencyKey),
    });
  },

  rejectDraft(nodeId: string, body?: RejectDraftRequestDto) {
    return apiRequest<RejectDraftResponseDto>(`/transformers/${nodeId}/draft/reject`, {
      method: 'POST',
      body: body ?? {},
    });
  },

  // --- Phase 7: Execution History ---

  listTransformerExecutions(nodeId: string, params?: { page?: number; limit?: number }) {
    return apiRequestWithMeta<ExecutionDto>(
      `/transformers/${nodeId}/executions${toQueryString(params)}`,
    );
  },

  listExecutions(
    projectId: string,
    params?: {
      pipelineId?: string;
      transformerNodeId?: string;
      datasetId?: string;
      page?: number;
      limit?: number;
    },
  ) {
    return apiRequestWithMeta<ExecutionDto>(
      `/executions${toQueryString({ projectId, ...params })}`,
    );
  },

  getExecution(executionId: string) {
    return apiRequest<ExecutionDto>(`/executions/${executionId}`);
  },

  // --- Phase 7: Lazy Lineage ---

  getDataNodeVersionLineage(nodeId: string, versionId: string) {
    return apiRequest<InitialLineageResponseDto>(
      `/data-nodes/${nodeId}/versions/${versionId}/lineage`,
    );
  },

  getVersionLineage(versionId: string) {
    return apiRequest<InitialLineageResponseDto>(`/versions/${versionId}/lineage`);
  },

  expandLineage(body: ExpandLineageRequestDto) {
    return apiRequest<ExpandLineageResponseDto>('/lineage/expand', {
      method: 'POST',
      body,
    });
  },
};
