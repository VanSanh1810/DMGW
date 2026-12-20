'use client';

import {
  type AddChangeRequestItemsDto,
  type AddChangeSetMembersRequestDto,
  type ApiErrorResponse,
  type ApproveActionRequestDto,
  type ChangeRequestApproveAcceptedDto,
  type ChangeRequestDto,
  type ChangeRequestSourceType,
  type ChangeRequestStatus,
  type ChangeSetApproveAcceptedDto,
  type ChangeSetDto,
  type ChangeSetMemberDto,
  type ChangeSetStatus,
  type ChangeSetValidateAcceptedDto,
  type CreateChangeRequestDto,
  type CreateChangeSetRequestDto,
  type DecideDeleteCandidatesRequestDto,
  ErrorCode,
  type ManualChangeRequestItemDto,
  type OffsetPaginationMeta,
  type QueryChangeRequestItemsRequestDto,
  type QueryChangeRequestItemsResponseDto,
  type RejectChangeSetMemberRequestDto,
  type RejectReasonRequestDto,
  type SubmitChangeRequestMetaDto,
  type UpdateChangeRequestDto,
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

export interface ChangeRequestItemsPageResponse {
  data: QueryChangeRequestItemsResponseDto;
  meta: OffsetPaginationMeta;
}

export interface SubmitChangeRequestResponse {
  data: ChangeRequestDto;
  meta?: SubmitChangeRequestMetaDto;
}

function toQueryString(params?: Record<string, string | number | null | undefined>): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val === undefined || val === '') continue;
    sp.set(key, val === null ? 'null' : String(val));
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

async function postJsonEnvelope<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetchWithAuth(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return (await res.json()) as T;
}

export const changeManagementApi = {
  // Change Requests
  listChangeRequests(params: {
    datasetId: string;
    baseDatasetVersionId?: string | null;
    status?: ChangeRequestStatus;
    sourceType?: ChangeRequestSourceType;
    requesterId?: string;
    page?: number;
    limit?: number;
  }) {
    return apiRequestWithMeta<ChangeRequestDto>(`/change-requests${toQueryString(params)}`);
  },

  createChangeRequest(dto: CreateChangeRequestDto) {
    return apiRequest<ChangeRequestDto>('/change-requests', {
      method: 'POST',
      body: dto,
    });
  },

  getChangeRequest(crId: string) {
    return apiRequest<ChangeRequestDto>(`/change-requests/${crId}`);
  },

  updateChangeRequest(crId: string, dto: UpdateChangeRequestDto) {
    return apiRequest<ChangeRequestDto>(`/change-requests/${crId}`, {
      method: 'PATCH',
      body: dto,
    });
  },

  addChangeRequestItems(crId: string, dto: AddChangeRequestItemsDto) {
    return apiRequest<ManualChangeRequestItemDto[]>(`/change-requests/${crId}/items`, {
      method: 'POST',
      body: dto,
    });
  },

  deleteChangeRequestItem(crId: string, itemId: string) {
    return apiRequest<void>(`/change-requests/${crId}/items/${itemId}`, {
      method: 'DELETE',
    });
  },

  queryChangeRequestItems(
    crId: string,
    body: QueryChangeRequestItemsRequestDto,
  ): Promise<ChangeRequestItemsPageResponse> {
    return postJsonEnvelope<ChangeRequestItemsPageResponse>(
      `/change-requests/${crId}/items/query`,
      body,
    );
  },

  decideDeleteCandidates(crId: string, dto: DecideDeleteCandidatesRequestDto) {
    return apiRequest<ChangeRequestDto>(`/change-requests/${crId}/delete-candidates/decide`, {
      method: 'POST',
      body: dto,
    });
  },

  submitChangeRequest(crId: string): Promise<SubmitChangeRequestResponse> {
    return postJsonEnvelope<SubmitChangeRequestResponse>(`/change-requests/${crId}/submit`);
  },

  cancelChangeRequest(crId: string) {
    return apiRequest<ChangeRequestDto>(`/change-requests/${crId}/cancel`, {
      method: 'POST',
      body: {},
    });
  },

  rejectChangeRequest(crId: string, dto: RejectReasonRequestDto) {
    return apiRequest<ChangeRequestDto>(`/change-requests/${crId}/reject`, {
      method: 'POST',
      body: dto,
    });
  },

  approveChangeRequest(
    crId: string,
    dto?: ApproveActionRequestDto,
    idempotencyKey?: string,
  ): Promise<ChangeRequestApproveAcceptedDto> {
    return apiRequest<ChangeRequestApproveAcceptedDto>(`/change-requests/${crId}/approve`, {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey ?? generateIdempotencyKey(),
      },
      body: dto ?? {},
    });
  },

  // Change Sets
  listChangeSets(params: {
    datasetId: string;
    baseDatasetVersionId?: string | null;
    status?: ChangeSetStatus;
    page?: number;
    limit?: number;
  }) {
    return apiRequestWithMeta<ChangeSetDto>(`/change-sets${toQueryString(params)}`);
  },

  createChangeSet(dto: CreateChangeSetRequestDto) {
    return apiRequest<ChangeSetDto>('/change-sets', {
      method: 'POST',
      body: dto,
    });
  },

  getChangeSet(csId: string) {
    return apiRequest<ChangeSetDto>(`/change-sets/${csId}`);
  },

  listChangeSetMembers(csId: string) {
    return apiRequest<ChangeSetMemberDto[]>(`/change-sets/${csId}/members`);
  },

  addChangeSetMembers(csId: string, dto: AddChangeSetMembersRequestDto) {
    return apiRequest<ChangeSetDto>(`/change-sets/${csId}/members`, {
      method: 'POST',
      body: dto,
    });
  },

  removeChangeSetMember(csId: string, crId: string) {
    return apiRequest<ChangeSetDto>(`/change-sets/${csId}/members/${crId}`, {
      method: 'DELETE',
    });
  },

  validateChangeSet(csId: string) {
    return apiRequest<ChangeSetValidateAcceptedDto>(`/change-sets/${csId}/validate`, {
      method: 'POST',
      body: {},
    });
  },

  async downloadValidationErrorReport(
    csId: string,
  ): Promise<{ filename: string; sizeBytes: number }> {
    const res = await fetchWithAuth(`/change-sets/${csId}/validation-error-report`, {
      method: 'GET',
    });
    const blob = await res.blob();
    const filename = `change-set-${csId}-validation-errors.csv`;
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

  rejectChangeSetMember(csId: string, dto: RejectChangeSetMemberRequestDto) {
    return apiRequest<ChangeSetDto>(`/change-sets/${csId}/reject-member`, {
      method: 'POST',
      body: dto,
    });
  },

  approveChangeSet(
    csId: string,
    dto?: ApproveActionRequestDto,
    idempotencyKey?: string,
  ): Promise<ChangeSetApproveAcceptedDto> {
    return apiRequest<ChangeSetApproveAcceptedDto>(`/change-sets/${csId}/approve`, {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey ?? generateIdempotencyKey(),
      },
      body: dto ?? {},
    });
  },

  rejectChangeSet(csId: string, dto: RejectReasonRequestDto) {
    return apiRequest<ChangeSetDto>(`/change-sets/${csId}/reject`, {
      method: 'POST',
      body: dto,
    });
  },
};
