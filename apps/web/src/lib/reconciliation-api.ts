'use client';

import {
  type ApiErrorResponse,
  ErrorCode,
  type OffsetPaginationMeta,
  type QueryReconciliationItemsRequestDto,
  type QueryReconciliationItemsResponseDto,
  type ReconciliationAcceptedResponseDto,
  type ReconciliationConflictDto,
  type ReconciliationConflictStatus,
  type ReconciliationDto,
  type ReconciliationStatus,
  type ResolveConflictsRequestDto,
  type ResolveConflictsResponseDto,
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

export interface ReconciliationItemsPageResponse {
  data: QueryReconciliationItemsResponseDto;
  meta: OffsetPaginationMeta;
}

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

async function postJsonEnvelope<T>(path: string, body: unknown): Promise<T> {
  const url = `${webEnv.NEXT_PUBLIC_API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;

  const doFetch = (): Promise<Response> => {
    const token = getAccessToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    return fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(body),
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
  return (await res.json()) as T;
}

export const reconciliationApi = {
  triggerReconciliation(
    batchId: string,
    idempotencyKey?: string,
  ): Promise<ReconciliationAcceptedResponseDto> {
    return apiRequest<ReconciliationAcceptedResponseDto>(`/imports/${batchId}/reconciliations`, {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey ?? generateIdempotencyKey(),
      },
      body: {},
    });
  },

  listBatchReconciliations(batchId: string, params?: { page?: number; limit?: number }) {
    return apiRequestWithMeta<ReconciliationDto>(
      `/imports/${batchId}/reconciliations${toQueryString(params)}`,
    );
  },

  listDatasetReconciliations(
    datasetId: string,
    params?: { page?: number; limit?: number; status?: ReconciliationStatus },
  ) {
    return apiRequestWithMeta<ReconciliationDto>(
      `/datasets/${datasetId}/reconciliations${toQueryString(params)}`,
    );
  },

  getReconciliation(reconciliationId: string) {
    return apiRequest<ReconciliationDto>(`/reconciliations/${reconciliationId}`);
  },

  queryItems(
    reconciliationId: string,
    body: QueryReconciliationItemsRequestDto,
  ): Promise<ReconciliationItemsPageResponse> {
    return postJsonEnvelope<ReconciliationItemsPageResponse>(
      `/reconciliations/${reconciliationId}/items/query`,
      body,
    );
  },

  listConflicts(
    reconciliationId: string,
    params?: { status?: ReconciliationConflictStatus; page?: number; limit?: number },
  ) {
    return apiRequestWithMeta<ReconciliationConflictDto>(
      `/reconciliations/${reconciliationId}/conflicts${toQueryString(params)}`,
    );
  },

  resolveConflicts(reconciliationId: string, body: ResolveConflictsRequestDto) {
    return apiRequest<ResolveConflictsResponseDto>(
      `/reconciliations/${reconciliationId}/resolve-conflicts`,
      {
        method: 'POST',
        body,
      },
    );
  },
};
