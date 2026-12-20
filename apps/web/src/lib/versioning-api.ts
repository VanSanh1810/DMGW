'use client';

import {
  type DatasetVersionChangesDto,
  type DatasetVersionDetailDto,
  type DatasetVersionDto,
  type DatasetVersionOperationType,
  type DatasetVersionStatus,
  type OffsetPaginationMeta,
  type QueryVersionRowsRequestDto,
  type QueryVersionRowsResponseDto,
} from '@dmgw/shared';
import { apiRequest, apiRequestWithMeta } from '@/lib/api-client';

export interface VersionRowsPageResponse {
  data: QueryVersionRowsResponseDto;
  meta: OffsetPaginationMeta;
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

export const versioningApi = {
  listVersions(
    datasetId: string,
    params?: {
      status?: DatasetVersionStatus;
      operationType?: DatasetVersionOperationType;
      isOutdated?: boolean;
      page?: number;
      limit?: number;
    },
  ) {
    return apiRequestWithMeta<DatasetVersionDto>(
      `/datasets/${datasetId}/versions${toQueryString(params)}`,
    );
  },

  getVersion(versionId: string) {
    return apiRequest<DatasetVersionDetailDto>(`/versions/${versionId}`);
  },

  getVersionChanges(versionId: string) {
    return apiRequest<DatasetVersionChangesDto>(`/versions/${versionId}/changes`);
  },

  queryVersionRows(
    versionId: string,
    body: QueryVersionRowsRequestDto,
  ): Promise<VersionRowsPageResponse> {
    return apiRequestWithMeta<never>(`/versions/${versionId}/rows/query`, {
      method: 'POST',
      body,
    }) as unknown as Promise<VersionRowsPageResponse>;
  },
};
