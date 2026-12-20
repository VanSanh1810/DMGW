'use client';

import {
  type ApiErrorBody,
  type ApiErrorResponse,
  type ApiSuccessResponse,
  type AuthMeResponseDto,
  type AuthTokenResponseDto,
  ErrorCode,
  type HealthResponseDto,
  type LoginRequestDto,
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

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const url = `${webEnv.NEXT_PUBLIC_API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;

  const executeFetch = async (): Promise<Response> => {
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

  let res = await executeFetch();

  if (res.status === 401 && !options.skipAuthRefresh && !path.startsWith('/auth/')) {
    const refreshed = await silentRefresh();
    if (refreshed) {
      res = await executeFetch();
    }
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const envelope = (await res.json()) as ApiSuccessResponse<T>;
  return envelope.data;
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
