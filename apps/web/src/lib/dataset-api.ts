'use client';

import {
  type ActivateDatasetSchemaResponseDto,
  type CreateDataSourceRequestDto,
  type CreateDatasetRequestDto,
  type CreateDatasetSchemaRequestDto,
  type CreateValidationRuleRequestDto,
  type CreateValidationRuleVersionRequestDto,
  type DatasetDto,
  type DatasetSchemaVersionDto,
  type DatasetSchemaVersionSummaryDto,
  type DatasetStatus,
  type DataSourceDto,
  type DataSourceStatus,
  type UpdateDataSourceRequestDto,
  type UpdateDatasetRequestDto,
  type UpdateDatasetSchemaRequestDto,
  type UpdateValidationRuleRequestDto,
  type ValidationRuleDto,
  type ValidationRuleVersionDto,
} from '@dmgw/shared';
import { apiRequest, apiRequestWithMeta, generateIdempotencyKey } from '@/lib/api-client';

function toQueryString(params?: Record<string, string | number | undefined>): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== '') {
      sp.set(key, String(val));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

function idempotencyHeaders(): Record<string, string> {
  return { 'Idempotency-Key': generateIdempotencyKey() };
}

export const datasetApi = {
  // Datasets
  listDatasets(params: {
    projectId: string;
    domainType?: string;
    status?: DatasetStatus;
    page?: number;
    limit?: number;
  }) {
    return apiRequestWithMeta<DatasetDto>(`/datasets${toQueryString(params)}`);
  },
  createDataset(dto: CreateDatasetRequestDto) {
    return apiRequest<DatasetDto>('/datasets', {
      method: 'POST',
      body: dto,
      headers: idempotencyHeaders(),
    });
  },
  getDataset(datasetId: string) {
    return apiRequest<DatasetDto>(`/datasets/${datasetId}`);
  },
  updateDataset(datasetId: string, dto: UpdateDatasetRequestDto) {
    return apiRequest<DatasetDto>(`/datasets/${datasetId}`, {
      method: 'PATCH',
      body: dto,
    });
  },

  // Data Sources
  listDataSources(params: {
    projectId: string;
    status?: DataSourceStatus;
    page?: number;
    limit?: number;
  }) {
    return apiRequestWithMeta<DataSourceDto>(`/data-sources${toQueryString(params)}`);
  },
  createDataSource(dto: CreateDataSourceRequestDto) {
    return apiRequest<DataSourceDto>('/data-sources', {
      method: 'POST',
      body: dto,
      headers: idempotencyHeaders(),
    });
  },
  updateDataSource(dataSourceId: string, dto: UpdateDataSourceRequestDto) {
    return apiRequest<DataSourceDto>(`/data-sources/${dataSourceId}`, {
      method: 'PATCH',
      body: dto,
    });
  },

  // Validation Rules
  listValidationRules(datasetId: string) {
    return apiRequest<ValidationRuleDto[]>(`/datasets/${datasetId}/validation-rules`);
  },
  createValidationRule(datasetId: string, dto: CreateValidationRuleRequestDto) {
    return apiRequest<ValidationRuleDto>(`/datasets/${datasetId}/validation-rules`, {
      method: 'POST',
      body: dto,
      headers: idempotencyHeaders(),
    });
  },
  updateValidationRule(datasetId: string, ruleId: string, dto: UpdateValidationRuleRequestDto) {
    return apiRequest<ValidationRuleDto>(`/datasets/${datasetId}/validation-rules/${ruleId}`, {
      method: 'PATCH',
      body: dto,
    });
  },
  createValidationRuleVersion(
    datasetId: string,
    ruleId: string,
    dto: CreateValidationRuleVersionRequestDto,
  ) {
    return apiRequest<ValidationRuleVersionDto>(
      `/datasets/${datasetId}/validation-rules/${ruleId}/versions`,
      {
        method: 'POST',
        body: dto,
        headers: idempotencyHeaders(),
      },
    );
  },

  // Schemas
  listSchemas(datasetId: string) {
    return apiRequest<DatasetSchemaVersionSummaryDto[]>(`/datasets/${datasetId}/schemas`);
  },
  createSchema(datasetId: string, dto: CreateDatasetSchemaRequestDto) {
    return apiRequest<DatasetSchemaVersionDto>(`/datasets/${datasetId}/schemas`, {
      method: 'POST',
      body: dto,
      headers: idempotencyHeaders(),
    });
  },
  getSchema(datasetId: string, schemaVersionId: string) {
    return apiRequest<DatasetSchemaVersionDto>(
      `/datasets/${datasetId}/schemas/${schemaVersionId}`,
    );
  },
  updateSchema(datasetId: string, schemaVersionId: string, dto: UpdateDatasetSchemaRequestDto) {
    return apiRequest<DatasetSchemaVersionDto>(
      `/datasets/${datasetId}/schemas/${schemaVersionId}`,
      {
        method: 'PATCH',
        body: dto,
      },
    );
  },
  activateSchema(datasetId: string, schemaVersionId: string) {
    return apiRequest<ActivateDatasetSchemaResponseDto>(
      `/datasets/${datasetId}/schemas/${schemaVersionId}/activate`,
      {
        method: 'POST',
        headers: idempotencyHeaders(),
      },
    );
  },
};
