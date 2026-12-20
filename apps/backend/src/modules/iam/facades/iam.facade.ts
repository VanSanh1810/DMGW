/**
 * Module ownership: iam (6 tables)
 * Tables: users, refresh_tokens, roles, permissions, role_permissions, user_system_roles
 * Exported Facade for cross-module read/validation without exposing IAM tables.
 */
import {
  ErrorCode,
  type PermissionCode,
  type PermissionDto,
  type RbacScope,
  type RoleDto,
  type UserStatus,
  type UserSummaryDto,
} from '@dmgw/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  permissions,
  rolePermissions,
  roles,
  userSystemRoles,
  users,
} from '../../../core/infrastructure/database/schema/iam.schema';

@Injectable()
export class IamFacade {
  constructor(private readonly database: DatabaseService) {}

  async getUserById(userId: string, tx?: TransactionContext): Promise<UserSummaryDto | null> {
    const db = this.database.executor(tx);
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const row = rows[0];
    return row ? this.toUserSummary(row) : null;
  }

  async getUsersByIds(
    userIds: string[],
    tx?: TransactionContext,
  ): Promise<Map<string, UserSummaryDto>> {
    const result = new Map<string, UserSummaryDto>();
    if (userIds.length === 0) return result;
    const uniqueIds = Array.from(new Set(userIds));
    const db = this.database.executor(tx);
    const rows = await db.select().from(users).where(inArray(users.id, uniqueIds));
    for (const row of rows) {
      result.set(row.id, this.toUserSummary(row));
    }
    return result;
  }

  async getUserSystemRoleIds(userId: string, tx?: TransactionContext): Promise<string[]> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ roleId: userSystemRoles.roleId })
      .from(userSystemRoles)
      .where(eq(userSystemRoles.userId, userId));
    return rows.map((r) => r.roleId);
  }

  /**
   * Direct PostgreSQL query (zero cache in MVP per HLD-6D) resolving Multi-Role Union permissions.
   */
  async getPermissionsForRoleIds(
    roleIds: string[],
    tx?: TransactionContext,
  ): Promise<PermissionCode[]> {
    if (roleIds.length === 0) return [];
    const uniqueRoleIds = Array.from(new Set(roleIds));
    const db = this.database.executor(tx);
    const rows = await db
      .selectDistinct({ code: permissions.code })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(inArray(rolePermissions.roleId, uniqueRoleIds))
      .orderBy(asc(permissions.code));
    return rows.map((r) => r.code as PermissionCode);
  }

  async hasPermissionForRoleIds(
    roleIds: string[],
    permissionCode: PermissionCode,
    tx?: TransactionContext,
  ): Promise<boolean> {
    if (roleIds.length === 0) return false;
    const uniqueRoleIds = Array.from(new Set(roleIds));
    const db = this.database.executor(tx);
    const rows = await db
      .select({ id: permissions.id })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(
        and(inArray(rolePermissions.roleId, uniqueRoleIds), eq(permissions.code, permissionCode)),
      )
      .limit(1);
    return rows.length > 0;
  }

  async getRolesByIds(
    roleIds: string[],
    tx?: TransactionContext,
  ): Promise<Map<string, { id: string; code: string; name: string; scope: RbacScope }>> {
    const map = new Map<string, { id: string; code: string; name: string; scope: RbacScope }>();
    if (roleIds.length === 0) return map;
    const uniqueIds = Array.from(new Set(roleIds));
    const db = this.database.executor(tx);
    const rows = await db.select().from(roles).where(inArray(roles.id, uniqueIds));
    for (const r of rows) {
      map.set(r.id, { id: r.id, code: r.code, name: r.name, scope: r.scope as RbacScope });
    }
    return map;
  }

  async validateRolesForScope(
    roleIds: string[],
    expectedScope: RbacScope,
    tx?: TransactionContext,
  ): Promise<Array<{ id: string; code: string; name: string }>> {
    const uniqueIds = Array.from(new Set(roleIds));
    if (uniqueIds.length === 0) return [];
    const db = this.database.executor(tx);
    const rows = await db.select().from(roles).where(inArray(roles.id, uniqueIds));
    if (rows.length !== uniqueIds.length) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'One or more specified roleIds do not exist.',
      );
    }
    const mismatched = rows.filter((r) => r.scope !== expectedScope);
    if (mismatched.length > 0) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `Roles must belong to scope ${expectedScope}.`,
        { invalidRoleCodes: mismatched.map((r) => r.code) },
      );
    }
    return rows.map((r) => ({ id: r.id, code: r.code, name: r.name }));
  }

  async listPermissions(tx?: TransactionContext): Promise<PermissionDto[]> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(permissions)
      .orderBy(asc(permissions.scope), asc(permissions.code));
    return rows.map((p) => ({
      id: p.id,
      code: p.code as PermissionCode,
      scope: p.scope as RbacScope,
      resource: p.resource,
      action: p.action,
      description: p.description,
    }));
  }

  async listRoles(scope?: RbacScope, tx?: TransactionContext): Promise<RoleDto[]> {
    const db = this.database.executor(tx);
    const roleRows = scope
      ? await db.select().from(roles).where(eq(roles.scope, scope)).orderBy(asc(roles.id))
      : await db.select().from(roles).orderBy(asc(roles.id));

    if (roleRows.length === 0) return [];

    const roleIds = roleRows.map((r) => r.id);
    const mappings = await db
      .select({ roleId: rolePermissions.roleId, permCode: permissions.code })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(inArray(rolePermissions.roleId, roleIds))
      .orderBy(asc(permissions.code));

    const permsByRole = new Map<string, PermissionCode[]>();
    for (const m of mappings) {
      const list = permsByRole.get(m.roleId) ?? [];
      list.push(m.permCode as PermissionCode);
      permsByRole.set(m.roleId, list);
    }

    return roleRows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      scope: r.scope as RbacScope,
      isSystemDefined: r.isSystemDefined,
      description: r.description,
      permissions: permsByRole.get(r.id) ?? [],
    }));
  }

  toUserSummary(row: typeof users.$inferSelect): UserSummaryDto {
    return {
      id: row.id,
      email: row.email,
      fullName: row.fullName,
      status: row.status as UserStatus,
      lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
