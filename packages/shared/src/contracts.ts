import {
  AuditActorType,
  EntityStatus,
  MemberStatus,
  RbacScope,
  RuntimeImageStatus,
  UserStatus,
} from './enums';
import { ErrorCode } from './errors-and-config';
import { PermissionCode } from './permissions';

/** PostgreSQL BIGINT serialized as string to preserve precision beyond Number.MAX_SAFE_INTEGER */
export type BigIntId = string;

export interface OffsetPaginationQuery {
  page?: number;
  limit?: number;
}

export interface OffsetPaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface CursorPaginationQuery {
  cursor?: string | null;
  limit?: number;
}

export interface CursorPaginationMeta {
  nextCursor: string | null;
  hasMore: boolean;
}

export interface LogOffsetPaginationQuery {
  afterOffset?: number;
  limit?: number;
}

export interface LogOffsetPaginationResponse<TChunk = unknown> {
  chunks: TChunk[];
  nextOffset: number;
}

export interface ApiSuccessResponse<T, TMeta = Record<string, unknown>> {
  data: T;
  meta?: TMeta;
}

export interface ApiPaginatedResponse<T> {
  data: T[];
  meta: OffsetPaginationMeta;
}

export interface AsyncAcceptedPayload {
  jobId: string;
  resourceId: BigIntId;
  status: 'QUEUED' | 'APPLYING';
}

export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
  correlationId: string;
  timestamp: string;
}

export interface ApiErrorResponse {
  error: ApiErrorBody;
}

// --- IAM DTOs ---

export interface LoginRequestDto {
  email: string;
  password: string;
}

export interface AuthTokenResponseDto {
  accessToken: string;
  expiresInSeconds: number;
  user: UserSummaryDto;
}

export interface UserSummaryDto {
  id: BigIntId;
  email: string;
  fullName: string;
  status: UserStatus;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RoleDto {
  id: BigIntId;
  code: string;
  name: string;
  scope: RbacScope;
  isSystemDefined: boolean;
  description: string | null;
  permissions: PermissionCode[];
}

export interface PermissionDto {
  id: BigIntId;
  code: PermissionCode;
  scope: RbacScope;
  resource: string;
  action: string;
  description: string | null;
}

export interface AuthMeOrganizationDto {
  id: BigIntId;
  code: string;
  name: string;
  status: EntityStatus;
  roles: Array<{ id: BigIntId; code: string; name: string }>;
  permissions: PermissionCode[];
}

export interface AuthMeProjectDto {
  id: BigIntId;
  organizationId: BigIntId;
  code: string;
  name: string;
  status: EntityStatus;
  roles: Array<{ id: BigIntId; code: string; name: string }>;
  permissions: PermissionCode[];
}

export interface AuthMeResponseDto {
  user: UserSummaryDto;
  systemRoles: Array<{ id: BigIntId; code: string; name: string }>;
  systemPermissions: PermissionCode[];
  organizations: AuthMeOrganizationDto[];
  projects: AuthMeProjectDto[];
}

export interface CreateUserRequestDto {
  email: string;
  fullName: string;
  password: string;
  systemRoleIds?: BigIntId[];
}

export interface UpdateUserRequestDto {
  fullName?: string;
  status?: UserStatus;
  systemRoleIds?: BigIntId[];
}

// --- Workspace DTOs ---

export interface OrganizationDto {
  id: BigIntId;
  code: string;
  name: string;
  status: EntityStatus;
  createdBy: BigIntId;
  createdAt: string;
  updatedAt: string;
}

export interface CreateOrganizationRequestDto {
  code: string;
  name: string;
}

export interface UpdateOrganizationRequestDto {
  name?: string;
  status?: EntityStatus;
}

export interface OrganizationMemberDto {
  id: BigIntId;
  organizationId: BigIntId;
  userId: BigIntId;
  email: string;
  fullName: string;
  status: MemberStatus;
  joinedAt: string;
  updatedAt: string;
  roles: Array<{ id: BigIntId; code: string; name: string }>;
}

export interface AddMemberRequestDto {
  userId: BigIntId;
  roleIds: BigIntId[];
}

export interface UpdateMemberRequestDto {
  status?: MemberStatus;
  roleIds?: BigIntId[];
}

export interface ProjectDto {
  id: BigIntId;
  organizationId: BigIntId;
  code: string;
  name: string;
  description: string | null;
  status: EntityStatus;
  createdBy: BigIntId;
  createdAt: string;
  updatedAt: string;
  datasetCount?: number;
  pipelineCount?: number;
}

export interface CreateProjectRequestDto {
  organizationId: BigIntId;
  code: string;
  name: string;
  description?: string | null;
}

export interface UpdateProjectRequestDto {
  name?: string;
  description?: string | null;
  status?: EntityStatus;
}

export interface ProjectMemberDto {
  id: BigIntId;
  projectId: BigIntId;
  userId: BigIntId;
  email: string;
  fullName: string;
  status: MemberStatus;
  joinedAt: string;
  updatedAt: string;
  roles: Array<{ id: BigIntId; code: string; name: string }>;
}

// --- Config & Runtime Image DTOs ---

export interface SystemConfigDto {
  id: BigIntId;
  configKey: string;
  configValue: unknown;
  maxCeilingValue: unknown | null;
  isOverridableByProject: boolean;
  description: string | null;
  updatedBy: BigIntId | null;
  updatedAt: string;
}

export interface PatchSystemConfigItemDto {
  configKey: string;
  configValue: unknown;
  maxCeilingValue?: unknown | null;
  isOverridableByProject?: boolean;
}

export interface PatchSystemConfigRequestDto {
  configs: PatchSystemConfigItemDto[];
}

export interface EffectiveProjectConfigDto {
  configKey: string;
  effectiveValue: unknown;
  systemDefaultValue: unknown;
  projectOverrideValue: unknown | null;
  maxCeilingValue: unknown | null;
  isOverridableByProject: boolean;
  description: string | null;
}

export interface PatchProjectConfigItemDto {
  configKey: string;
  configValue: unknown;
}

export interface PatchProjectConfigRequestDto {
  configs: PatchProjectConfigItemDto[];
}

export interface RuntimeImageDto {
  id: BigIntId;
  imageTag: string;
  pythonVersion: string;
  allowedPackages: Record<string, string>;
  status: RuntimeImageStatus;
  isDefault: boolean;
  createdBy: BigIntId | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRuntimeImageRequestDto {
  imageTag: string;
  pythonVersion: string;
  allowedPackages: Record<string, string>;
  isDefault?: boolean;
}

export interface UpdateRuntimeImageRequestDto {
  status?: RuntimeImageStatus;
  isDefault?: boolean;
}

// --- Audit DTOs ---

export interface AuditEventDto {
  id: BigIntId;
  organizationId: BigIntId | null;
  projectId: BigIntId | null;
  actorType: AuditActorType;
  actorId: BigIntId | null;
  systemActorName: string | null;
  action: string;
  resourceType: string;
  resourceId: BigIntId | null;
  beforeValue: Record<string, unknown> | null;
  afterValue: Record<string, unknown> | null;
  reason: string | null;
  correlationId: string | null;
  createdAt: string;
}

// --- Health DTO ---

export interface ServiceCheckStatusDto {
  status: 'up' | 'down';
  latencyMs: number;
  message?: string;
}

export interface HealthResponseDto {
  status: 'ok' | 'degraded';
  timestamp: string;
  services: {
    postgres: ServiceCheckStatusDto;
    redis: ServiceCheckStatusDto;
    minio: ServiceCheckStatusDto;
    duckdb: ServiceCheckStatusDto;
  };
}
