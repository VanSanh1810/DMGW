'use client';

import {
  type CancelTransformationRunResponseDto,
  type CreatePipelineRequestDto,
  type CreateTransformationVersionRequestDto,
  type CreateTransformerNodeRequestDto,
  type EntityStatus,
  type ExecTestAcceptedResponseDto,
  type ExecTestTransformationRequestDto,
  type PipelineDto,
  type RuntimeImageDto,
  type TransformationRunDto,
  type TransformationRunLogsResponseDto,
  type TransformationRunMode,
  type TransformationRunStatus,
  type TransformationVersionDto,
  type TransformerNodeDto,
  type UpdatePipelineRequestDto,
} from '@dmgw/shared';
import { apiRequest, apiRequestWithMeta, generateIdempotencyKey } from '@/lib/api-client';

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
};
