'use client';

import {
  type AddMemberRequestDto,
  type ApiErrorBody,
  type ApiErrorResponse,
  type ApiPaginatedResponse,
  type ApiSuccessResponse,
  type AuthMeResponseDto,
  type AuthTokenResponseDto,
  type CreateOrganizationRequestDto,
  type CreateProjectRequestDto,
  type CreateRuntimeImageRequestDto,
  type CreateUserRequestDto,
  type EffectiveProjectConfigDto,
  type EntityStatus,
  ErrorCode,
  type HealthResponseDto,
  type LoginRequestDto,
  type OrganizationDto,
  type OrganizationMemberDto,
  type PatchProjectConfigRequestDto,
  type PatchSystemConfigRequestDto,
  type PermissionDto,
  type ProjectDto,
  type ProjectMemberDto,
  type RbacScope,
  type RoleDto,
  type RuntimeImageDto,
  type SystemConfigDto,
  type UpdateMemberRequestDto,
  type UpdateOrganizationRequestDto,
  type UpdateProjectRequestDto,
  type UpdateRuntimeImageRequestDto,
  type UpdateUserRequestDto,
  type UserStatus,
  type UserSummaryDto,
} from '@dmgw/shared';
import { webEnv } from './env';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;
  readonly correlationId: string;
  readonly timestamp: string;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = body.code;
    this.details = body.details;
    this.correlationId = body.correlationId;
    this.timestamp = body.timestamp;
  }
}

let inMemoryAccessToken: string | null = null;
let inflightRefreshPromise: Promise<AuthTokenResponseDto | null> | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `dmgw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function parseErrorResponse(res: Response): Promise<ApiClientError> {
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

/**
 * Single-flight silent refresh: concurrent 401 callers await the exact same refresh request
 * so Refresh Token Rotation never triggers Reuse Detection.
 */
export async function silentRefresh(): Promise<AuthTokenResponseDto | null> {
  if (inflightRefreshPromise) {
    return inflightRefreshPromise;
  }

  inflightRefreshPromise = (async () => {
    try {
      const res = await fetch(`${webEnv.NEXT_PUBLIC_API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const json = (await res.json()) as ApiSuccessResponse<AuthTokenResponseDto>;
      setAccessToken(json.data.accessToken);
      return json.data;
    } catch {
      setAccessToken(null);
      return null;
    } finally {
      inflightRefreshPromise = null;
    }
  })();

  return inflightRefreshPromise;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  skipAuthRefresh?: boolean;
}

async function executeApiFetch(path: string, options: ApiRequestOptions = {}): Promise<Response> {
  const url = `${webEnv.NEXT_PUBLIC_API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;

  const doFetch = async (): Promise<Response> => {
    const headers: Record<string, string> = {
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(inMemoryAccessToken ? { Authorization: `Bearer ${inMemoryAccessToken}` } : {}),
      ...options.headers,
    };

    return fetch(url, {
      method: options.method ?? 'GET',
      credentials: 'include',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  };

  let res = await doFetch();

  if (res.status === 401 && !options.skipAuthRefresh && !path.startsWith('/auth/')) {
    const refreshed = await silentRefresh();
    if (refreshed) {
      res = await doFetch();
    }
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  return res;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const res = await executeApiFetch(path, options);
  if (res.status === 204) {
    return undefined as T;
  }
  const envelope = (await res.json()) as ApiSuccessResponse<T>;
  return envelope.data;
}

export async function apiRequestWithMeta<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<ApiPaginatedResponse<T>> {
  const res = await executeApiFetch(path, options);
  return (await res.json()) as ApiPaginatedResponse<T>;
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

export const dmgwApi = {
  async login(dto: LoginRequestDto): Promise<AuthTokenResponseDto> {
    const data = await apiRequest<AuthTokenResponseDto>('/auth/login', {
      method: 'POST',
      body: dto,
      skipAuthRefresh: true,
    });
    setAccessToken(data.accessToken);
    return data;
  },

  async logout(): Promise<void> {
    try {
      await apiRequest<void>('/auth/logout', {
        method: 'POST',
        skipAuthRefresh: true,
      });
    } finally {
      setAccessToken(null);
    }
  },

  async getMe(): Promise<AuthMeResponseDto> {
    return apiRequest<AuthMeResponseDto>('/auth/me');
  },

  async getHealth(): Promise<HealthResponseDto> {
    return apiRequest<HealthResponseDto>('/health', { skipAuthRefresh: true });
  },
};

export const adminApi = {
  // Organizations
  listOrganizations(params?: { page?: number; limit?: number; status?: EntityStatus }) {
    return apiRequestWithMeta<OrganizationDto>(`/organizations${toQueryString(params)}`);
  },
  createOrganization(dto: CreateOrganizationRequestDto) {
    return apiRequest<OrganizationDto>('/organizations', { method: 'POST', body: dto });
  },
  getOrganization(orgId: string) {
    return apiRequest<OrganizationDto>(`/organizations/${orgId}`);
  },
  updateOrganization(orgId: string, dto: UpdateOrganizationRequestDto) {
    return apiRequest<OrganizationDto>(`/organizations/${orgId}`, { method: 'PATCH', body: dto });
  },
  listOrgMembers(orgId: string, params?: { page?: number; limit?: number }) {
    return apiRequestWithMeta<OrganizationMemberDto>(
      `/organizations/${orgId}/members${toQueryString(params)}`,
    );
  },
  addOrgMember(orgId: string, dto: AddMemberRequestDto) {
    return apiRequest<OrganizationMemberDto>(`/organizations/${orgId}/members`, {
      method: 'POST',
      body: dto,
    });
  },
  updateOrgMember(orgId: string, memberId: string, dto: UpdateMemberRequestDto) {
    return apiRequest<OrganizationMemberDto>(`/organizations/${orgId}/members/${memberId}`, {
      method: 'PATCH',
      body: dto,
    });
  },

  // Projects
  listProjects(params?: {
    organizationId?: string;
    status?: EntityStatus;
    page?: number;
    limit?: number;
  }) {
    return apiRequestWithMeta<ProjectDto>(`/projects${toQueryString(params)}`);
  },
  createProject(dto: CreateProjectRequestDto) {
    return apiRequest<ProjectDto>('/projects', { method: 'POST', body: dto });
  },
  getProject(projectId: string) {
    return apiRequest<ProjectDto>(`/projects/${projectId}`);
  },
  updateProject(projectId: string, dto: UpdateProjectRequestDto) {
    return apiRequest<ProjectDto>(`/projects/${projectId}`, { method: 'PATCH', body: dto });
  },
  listProjectMembers(projectId: string, params?: { page?: number; limit?: number }) {
    return apiRequestWithMeta<ProjectMemberDto>(
      `/projects/${projectId}/members${toQueryString(params)}`,
    );
  },
  addProjectMember(projectId: string, dto: AddMemberRequestDto) {
    return apiRequest<ProjectMemberDto>(`/projects/${projectId}/members`, {
      method: 'POST',
      body: dto,
    });
  },
  updateProjectMember(projectId: string, memberId: string, dto: UpdateMemberRequestDto) {
    return apiRequest<ProjectMemberDto>(`/projects/${projectId}/members/${memberId}`, {
      method: 'PATCH',
      body: dto,
    });
  },

  // Config
  getSystemConfig() {
    return apiRequest<SystemConfigDto[]>('/system/config');
  },
  patchSystemConfig(dto: PatchSystemConfigRequestDto) {
    return apiRequest<SystemConfigDto[]>('/system/config', { method: 'PATCH', body: dto });
  },
  getProjectConfig(projectId: string) {
    return apiRequest<EffectiveProjectConfigDto[]>(`/projects/${projectId}/config`);
  },
  patchProjectConfig(projectId: string, dto: PatchProjectConfigRequestDto) {
    return apiRequest<EffectiveProjectConfigDto[]>(`/projects/${projectId}/config`, {
      method: 'PATCH',
      body: dto,
    });
  },

  // Users, Roles, Permissions
  listUsers(params?: { page?: number; limit?: number; status?: UserStatus; search?: string }) {
    return apiRequestWithMeta<UserSummaryDto>(`/users${toQueryString(params)}`);
  },
  createUser(dto: CreateUserRequestDto) {
    return apiRequest<UserSummaryDto>('/users', { method: 'POST', body: dto });
  },
  updateUser(userId: string, dto: UpdateUserRequestDto) {
    return apiRequest<UserSummaryDto>(`/users/${userId}`, { method: 'PATCH', body: dto });
  },
  listRoles(scope?: RbacScope) {
    return apiRequest<RoleDto[]>(`/roles${toQueryString({ scope })}`);
  },
  listPermissions() {
    return apiRequest<PermissionDto[]>('/permissions');
  },

  // Runtime Images
  listRuntimeImages() {
    return apiRequest<RuntimeImageDto[]>('/runtime-images');
  },
  createRuntimeImage(dto: CreateRuntimeImageRequestDto) {
    return apiRequest<RuntimeImageDto>('/system/runtime-images', { method: 'POST', body: dto });
  },
  updateRuntimeImage(imageId: string, dto: UpdateRuntimeImageRequestDto) {
    return apiRequest<RuntimeImageDto>(`/system/runtime-images/${imageId}`, {
      method: 'PATCH',
      body: dto,
    });
  },
};
