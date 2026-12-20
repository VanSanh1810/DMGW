import { type AuthMeResponseDto, Permission, type PermissionCode } from '@dmgw/shared';

export function hasSystemPermission(
  me: AuthMeResponseDto | null | undefined,
  perm: PermissionCode,
): boolean {
  if (!me) return false;
  return me.systemPermissions.includes(perm);
}

export function hasOrgPermission(
  me: AuthMeResponseDto | null | undefined,
  orgId: string | null | undefined,
  perm: PermissionCode,
): boolean {
  if (!me || !orgId) return false;

  // CONFLICT-01: SYSTEM org:manage overrides ORGANIZATION org_member:manage
  if (perm === Permission.ORG_MEMBER_MANAGE && hasSystemPermission(me, Permission.ORG_MANAGE)) {
    return true;
  }

  const org = me.organizations.find((o) => o.id === orgId);
  return org ? org.permissions.includes(perm) : false;
}

const ORG_PROJECT_MANAGE_OVERRIDABLE = new Set<PermissionCode>([
  Permission.PROJECT_READ,
  Permission.PROJECT_UPDATE,
  Permission.PROJECT_MEMBER_MANAGE,
]);

export function hasProjectPermission(
  me: AuthMeResponseDto | null | undefined,
  projectId: string | null | undefined,
  perm: PermissionCode,
  orgId?: string | null,
): boolean {
  if (!me || !projectId) return false;

  const project = me.projects.find((p) => p.id === projectId);
  if (project?.permissions.includes(perm)) {
    return true;
  }

  // CONFLICT-01: ORGANIZATION project:manage overrides project:read, project:update, project_member:manage
  const resolvedOrgId = orgId ?? project?.organizationId;
  if (resolvedOrgId && ORG_PROJECT_MANAGE_OVERRIDABLE.has(perm)) {
    return hasOrgPermission(me, resolvedOrgId, Permission.PROJECT_MANAGE);
  }

  return false;
}
