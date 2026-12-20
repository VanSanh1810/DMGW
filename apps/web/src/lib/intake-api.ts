'use client';

import {
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type DataBatchDto,
  type DataBatchProfileDto,
  type DataBatchStatus,
  ErrorCode,
  type ImportAcceptedResponseDto,
  type ImportMode,
  type SourceScopeDto,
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

async function fetchWithAuth(path: string, init: RequestInit): Promise<Response> {
  const url = `${webEnv.NEXT_PUBLIC_API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;

  const doFetch = (): Promise<Response> => {
    const token = getAccessToken();
    const headers = new Headers(init.headers);
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return fetch(url, {
      ...init,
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

export const intakeApi = {
  async uploadImport(
    datasetId: string,
    payload: {
      file: File;
      dataSourceId: string;
      importMode: ImportMode;
      sourceScope?: SourceScopeDto | null;
    },
    idempotencyKey?: string,
  ): Promise<ImportAcceptedResponseDto> {
    const formData = new FormData();
    formData.append('file', payload.file);
    formData.append('dataSourceId', payload.dataSourceId);
    formData.append('importMode', payload.importMode);
    if (payload.sourceScope !== undefined && payload.sourceScope !== null) {
      formData.append('sourceScope', JSON.stringify(payload.sourceScope));
    }

    // Omit Content-Type so the browser sets the multipart boundary automatically.
    const res = await fetchWithAuth(`/datasets/${datasetId}/imports`, {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey ?? generateIdempotencyKey(),
      },
      body: formData,
    });
    const envelope = (await res.json()) as ApiSuccessResponse<ImportAcceptedResponseDto>;
    return envelope.data;
  },

  listImports(
    datasetId: string,
    params?: {
      page?: number;
      limit?: number;
      status?: DataBatchStatus;
      importMode?: ImportMode;
    },
  ) {
    return apiRequestWithMeta<DataBatchDto>(
      `/datasets/${datasetId}/imports${toQueryString(params)}`,
    );
  },

  getImport(batchId: string) {
    return apiRequest<DataBatchDto>(`/imports/${batchId}`);
  },

  getImportProfiling(batchId: string) {
    return apiRequest<DataBatchProfileDto | null>(`/imports/${batchId}/profiling`);
  },

  async downloadErrorReport(batchId: string): Promise<{ filename: string; sizeBytes: number }> {
    const res = await fetchWithAuth(`/imports/${batchId}/error-report`, {
      method: 'GET',
    });
    const blob = await res.blob();
    const filename = `batch-${batchId}-errors.csv`;
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
    return { filename, sizeBytes: blob.size };
  },
};
