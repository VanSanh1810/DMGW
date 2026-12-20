/**
 * Layer 1 RBAC Guard (HLD-6B, CONFLICT-01 Option A).
 * - Resolves organizationId / projectId from the target resource in DB (anti-IDOR).
 * - Retrieves active role IDs via WorkspaceFacade (Multi-Role Union).
 * - Queries PostgreSQL role_permissions JOIN permissions directly (zero cache in MVP for instant revocation).
 */
import { ErrorCode, RbacScope } from '@dmgw/shared';
import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  forwardRef,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IamFacade } from '../../modules/iam/facades/iam.facade';
import { WorkspaceFacade } from '../../modules/workspace/facades/workspace.facade';
import { AppError } from '../common/app-error';
import { type RequestWithContext } from '../common/correlation-id.middleware';
import {
  type PermissionRequirement,
  REQUIRE_PERMISSION_KEY,
  type ResourceScopeType,
} from './security.decorators';

export interface ResolvedResourceScope {
  organizationId?: string;
  projectId?: string;
}

export type ResourceScopeResolverFn = (
  resourceId: string,
) => Promise<ResolvedResourceScope | null>;

@Injectable()
export class ResourceScopeRegistry {
  private readonly resolvers = new Map<ResourceScopeType, ResourceScopeResolverFn>();

  register(type: ResourceScopeType, fn: ResourceScopeResolverFn): void {
    this.resolvers.set(type, fn);
  }

  get(type: ResourceScopeType): ResourceScopeResolverFn | undefined {
    return this.resolvers.get(type);
  }
}

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(forwardRef(() => IamFacade))
    private readonly iamFacade: IamFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
    private readonly scopeRegistry: ResourceScopeRegistry,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const reqMeta = this.reflector.getAllAndOverride<PermissionRequirement>(
      REQUIRE_PERMISSION_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!reqMeta) {
      return true;
    }

    const req = context.switchToHttp().getRequest<RequestWithContext>();
    const userId = req.actor?.userId;
    if (!userId) {
      throw new AppError(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'Authentication required.');
    }

    // Check optional hierarchical SYSTEM override first (CONFLICT-01 Option A)
    if (reqMeta.orSystemPermission) {
      const sysRoleIds = await this.iamFacade.getUserSystemRoleIds(userId);
      if (await this.iamFacade.hasPermissionForRoleIds(sysRoleIds, reqMeta.orSystemPermission)) {
        // Still verify target resource exists to prevent probing invalid IDs silently
        await this.resolveScope(req, reqMeta);
        return true;
      }
    }

    if (reqMeta.scope === RbacScope.SYSTEM) {
      const sysRoleIds = await this.iamFacade.getUserSystemRoleIds(userId);
      const allowed = await this.iamFacade.hasPermissionForRoleIds(sysRoleIds, reqMeta.permission);
      if (!allowed) {
        throw new AppError(
          HttpStatus.FORBIDDEN,
          ErrorCode.FORBIDDEN,
          `Missing required system permission: ${reqMeta.permission}`,
        );
      }
      return true;
    }

    const resolved = await this.resolveScope(req, reqMeta);

    if (reqMeta.scope === RbacScope.ORGANIZATION) {
      if (!resolved.organizationId) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Missing organization scope identifier.',
        );
      }
      const orgRoleIds = await this.workspaceFacade.getActiveOrgRoleIds(
        userId,
        resolved.organizationId,
      );
      const allowed = await this.iamFacade.hasPermissionForRoleIds(orgRoleIds, reqMeta.permission);
      if (!allowed) {
        throw new AppError(
          HttpStatus.FORBIDDEN,
          ErrorCode.FORBIDDEN,
          `Missing required organization permission: ${reqMeta.permission}`,
        );
      }
      return true;
    }

    // Scope === PROJECT
    if (!resolved.projectId) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Missing project scope identifier.',
      );
    }

    // Check optional hierarchical ORGANIZATION override (e.g. `project:manage` per CONFLICT-01 Option A)
    if (reqMeta.orOrgPermission && resolved.organizationId) {
      const orgRoleIds = await this.workspaceFacade.getActiveOrgRoleIds(
        userId,
        resolved.organizationId,
      );
      if (await this.iamFacade.hasPermissionForRoleIds(orgRoleIds, reqMeta.orOrgPermission)) {
        return true;
      }
    }

    // Direct Multi-Role Union lookup on PostgreSQL (zero cache)
    const projectRoleIds = await this.workspaceFacade.getActiveProjectRoleIds(
      userId,
      resolved.projectId,
    );
    const allowed = await this.iamFacade.hasPermissionForRoleIds(
      projectRoleIds,
      reqMeta.permission,
    );
    if (!allowed) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        `Missing required project permission: ${reqMeta.permission}`,
      );
    }
    return true;
  }

  private async resolveScope(
    req: RequestWithContext,
    reqMeta: PermissionRequirement,
  ): Promise<ResolvedResourceScope> {
    if (reqMeta.scope === RbacScope.SYSTEM) {
      return {};
    }

    // Custom resource resolver (for datasets, pipelines, CRs, CSs in Phase 1-8)
    if (reqMeta.resourceType && reqMeta.resourceType !== 'organization' && reqMeta.resourceType !== 'project') {
      const paramKey = reqMeta.paramKey ?? 'id';
      const resourceId = this.extractId(req, paramKey, reqMeta.bodyOrQueryKey);
      if (!resourceId) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Missing target resource identifier (${paramKey}).`,
        );
      }
      const resolver = this.scopeRegistry.get(reqMeta.resourceType);
      if (!resolver) {
        throw new Error(`No ResourceScopeResolver registered for ${reqMeta.resourceType}`);
      }
      const scope = await resolver(resourceId);
      if (!scope) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Resource not found.');
      }
      return scope;
    }

    if (reqMeta.scope === RbacScope.ORGANIZATION) {
      const orgId = this.extractId(
        req,
        reqMeta.paramKey ?? 'orgId',
        reqMeta.bodyOrQueryKey ?? 'organizationId',
      );
      if (!orgId) return {};
      const org = await this.workspaceFacade.getOrganizationById(orgId);
      if (!org) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Organization not found.',
        );
      }
      return { organizationId: org.id };
    }

    // PROJECT scope: resolve project directly from DB to verify existence & obtain canonical organizationId
    const projectId = this.extractId(
      req,
      reqMeta.paramKey ?? 'projectId',
      reqMeta.bodyOrQueryKey ?? 'projectId',
    );
    if (!projectId) return {};
    const project = await this.workspaceFacade.getProjectById(projectId);
    if (!project) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
    }
    return { projectId: project.id, organizationId: project.organizationId };
  }

  private extractId(
    req: RequestWithContext,
    paramKey: string,
    bodyOrQueryKey?: string,
  ): string | undefined {
    const paramVal = req.params?.[paramKey];
    if (typeof paramVal === 'string' && /^\d+$/.test(paramVal)) {
      return paramVal;
    }
    const key = bodyOrQueryKey ?? paramKey;
    const queryVal = req.query?.[key];
    if (typeof queryVal === 'string' && /^\d+$/.test(queryVal)) {
      return queryVal;
    }
    const bodyObj = req.body as Record<string, unknown> | undefined;
    const bodyVal = bodyObj?.[key];
    if (typeof bodyVal === 'string' && /^\d+$/.test(bodyVal)) {
      return bodyVal;
    }
    return undefined;
  }
}
