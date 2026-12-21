'use client';

import {
  type ApiErrorResponse,
  type CreateExportRequestDto,
  type DatasetVersionChangesDto,
  type DatasetVersionDetailDto,
  type DatasetVersionDto,
  type DatasetVersionOperationType,
  type DatasetVersionStatus,
  type DeliveryDetailDto,
  type DeliveryDto,
  type DeliveryStatus,
  ErrorCode,
  type ExportAcceptedResponseDto,
  type ExportFormat,
  type OffsetPaginationMeta,
  type QueryVersionRowsRequestDto,
  type QueryVersionRowsResponseDto,
} from '@dmgw/shared';
import {
  ApiClientError,
  apiRequest,
  apiRequestWithMeta,
  generateIdempotencyKey,
  getAccessToken,
  silentRefresh,
} from '@/lib/api-client';
import { webEnv } from '@/lib/env';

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

async function parseRawErrorResponse(res: Response): Promise<ApiClientError> {
  try {
    const json = (await res.json()) as Partial<ApiErrorResponse>;
    if (json?.error?.code && json?.error?.message) {
      return new ApiClientError(res.status, json.error);
    }
  } catch {
    // fall through to generic error
  }
  return new ApiClientError(res.status, {
    code:
      res.status === 401
        ? ErrorCode.UNAUTHORIZED
        : res.status === 403
          ? ErrorCode.FORBIDDEN
          : ErrorCode.INTERNAL_SERVER_ERROR,
    message: res.statusText || `Request failed with status ${res.status}`,
    correlationId: res.headers.get('x-correlation-id') ?? '',
    timestamp: new Date().toISOString(),
  });
}

async function fetchBinaryWithAuth(path: string): Promise<Response> {
  const url = `${webEnv.NEXT_PUBLIC_API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;

  const doFetch = (): Promise<Response> => {
    const token = getAccessToken();
    const headers = new Headers();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers,
    });
  };

  let res = await doFetch();
  if (res.status === 401) {
    const refreshed = await silentRefresh();
    if (refreshed) {
      res = await doFetch();
    }
  }

  if (!res.ok) {
    throw await parseRawErrorResponse(res);
  }
  return res;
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

  createExport(
    datasetId: string,
    body: CreateExportRequestDto,
    idempotencyKey?: string,
  ): Promise<ExportAcceptedResponseDto> {
    return apiRequest<ExportAcceptedResponseDto>(`/datasets/${datasetId}/exports`, {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey ?? generateIdempotencyKey(),
      },
      body,
    });
  },

  listExports(
    datasetId: string,
    params?: {
      status?: DeliveryStatus;
      exportFormat?: ExportFormat;
      datasetVersionId?: string;
      page?: number;
      limit?: number;
    },
  ) {
    return apiRequestWithMeta<DeliveryDto>(
      `/datasets/${datasetId}/exports${toQueryString(params)}`,
    );
  },

  getDelivery(deliveryId: string) {
    return apiRequest<DeliveryDetailDto>(`/exports/${deliveryId}`);
  },

  async downloadDelivery(
    deliveryId: string,
    artifactFileName: string,
  ): Promise<{ blob: Blob; fileName: string }> {
    const res = await fetchBinaryWithAuth(`/exports/${deliveryId}/download`);
    return {
      blob: await res.blob(),
      fileName: artifactFileName,
    };
  },
};
