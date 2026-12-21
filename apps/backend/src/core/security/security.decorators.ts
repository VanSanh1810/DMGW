import { type PermissionCode, type RbacScope } from '@dmgw/shared';
import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'dmgw:is_public';
export const REQUIRE_PERMISSION_KEY = 'dmgw:require_permission';
export const REQUIRE_DOMAIN_POLICY_KEY = 'dmgw:require_domain_policy';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export type ResourceScopeType =
  | 'organization'
  | 'project'
  | 'dataset'
  | 'dataSource'
  | 'schemaVersion'
  | 'validationRule'
  | 'pipeline'
  | 'dataNode'
  | 'transformerNode'
  | 'transformationRun'
  | 'execution'
  | 'changeRequest'
  | 'changeSet'
  | 'dataBatch'
  | 'reconciliation'
  | 'datasetVersion'
  | 'delivery';

export interface PermissionRequirement {
  permission: PermissionCode;
  scope: RbacScope;
  /** Hierarchical override: e.g. SYSTEM `org:manage` on org member endpoints (CONFLICT-01 Option A) */
  orSystemPermission?: PermissionCode;
  /** Hierarchical override: e.g. ORGANIZATION `project:manage` on project endpoints (CONFLICT-01 Option A) */
  orOrgPermission?: PermissionCode;
  /** Route param name to extract target ID (defaults: orgId / projectId) */
  paramKey?: string;
  /** Query/body field name when scope ID is passed in query or body */
  bodyOrQueryKey?: string;
  /** Resource type for DB-backed anti-IDOR scope lookup */
  resourceType?: ResourceScopeType;
}

export const RequirePermission = (requirement: PermissionRequirement) =>
  SetMetadata(REQUIRE_PERMISSION_KEY, requirement);

export type DomainPolicyName = 'ANTI_SELF_APPROVAL' | 'DRAFT_PUBLISH';

export interface DomainPolicyRequirement {
  policy: DomainPolicyName;
}

export const RequireDomainPolicy = (policy: DomainPolicyName) =>
  SetMetadata(REQUIRE_DOMAIN_POLICY_KEY, { policy } satisfies DomainPolicyRequirement);
