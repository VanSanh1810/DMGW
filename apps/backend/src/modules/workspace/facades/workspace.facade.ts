/**
 * Module ownership: workspace (6 tables — Database Design §2)
 * Owned tables:
 *   - organizations
 *   - organization_members
 *   - organization_member_roles
 *   - projects
 *   - project_members
 *   - project_member_roles
 *
 * Exported Facade used by iam and PermissionGuard so no other module queries workspace tables directly.
 */
import { type EntityStatus, MemberStatus } from '@dmgw/shared';
import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  organizationMemberRoles,
  organizationMembers,
  organizations,
  projectMemberRoles,
  projectMembers,
  projects,
} from '../../../core/infrastructure/database/schema/workspace.schema';

export interface WorkspaceOrganizationRef {
  id: string;
  code: string;
  name: string;
  status: EntityStatus;
}

export interface WorkspaceProjectRef {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  status: EntityStatus;
}

export interface UserWorkspaceMemberships {
  organizations: Array<WorkspaceOrganizationRef & { roleIds: string[] }>;
  projects: Array<WorkspaceProjectRef & { roleIds: string[] }>;
}

@Injectable()
export class WorkspaceFacade {
  constructor(private readonly database: DatabaseService) {}

  async getOrganizationById(
    orgId: string,
    tx?: TransactionContext,
  ): Promise<WorkspaceOrganizationRef | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({
        id: organizations.id,
        code: organizations.code,
        name: organizations.name,
        status: organizations.status,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const row = rows[0];
    return row ? { ...row, status: row.status as EntityStatus } : null;
  }

  async getProjectById(
    projectId: string,
    tx?: TransactionContext,
  ): Promise<WorkspaceProjectRef | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({
        id: projects.id,
        organizationId: projects.organizationId,
        code: projects.code,
        name: projects.name,
        status: projects.status,
      })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    const row = rows[0];
    return row ? { ...row, status: row.status as EntityStatus } : null;
  }

  async listAllProjects(tx?: TransactionContext): Promise<WorkspaceProjectRef[]> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({
        id: projects.id,
        organizationId: projects.organizationId,
        code: projects.code,
        name: projects.name,
        status: projects.status,
      })
      .from(projects)
      .orderBy(asc(projects.id));
    return rows.map((row) => ({ ...row, status: row.status as EntityStatus }));
  }

  async isActiveOrgMember(
    userId: string,
    organizationId: string,
    tx?: TransactionContext,
  ): Promise<boolean> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ id: organizationMembers.id })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, organizationId),
          eq(organizationMembers.userId, userId),
          eq(organizationMembers.status, MemberStatus.ACTIVE),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async getActiveOrgRoleIds(
    userId: string,
    organizationId: string,
    tx?: TransactionContext,
  ): Promise<string[]> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ roleId: organizationMemberRoles.roleId })
      .from(organizationMembers)
      .innerJoin(
        organizationMemberRoles,
        eq(organizationMemberRoles.organizationMemberId, organizationMembers.id),
      )
      .where(
        and(
          eq(organizationMembers.userId, userId),
          eq(organizationMembers.organizationId, organizationId),
          eq(organizationMembers.status, MemberStatus.ACTIVE),
        ),
      );
    return rows.map((r) => r.roleId);
  }

  /**
   * Direct PostgreSQL query returning all active roleIds assigned to a user in a project (Multi-Role Union).
   */
  async getActiveProjectRoleIds(
    userId: string,
    projectId: string,
    tx?: TransactionContext,
  ): Promise<string[]> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ roleId: projectMemberRoles.roleId })
      .from(projectMembers)
      .innerJoin(
        projectMemberRoles,
        eq(projectMemberRoles.projectMemberId, projectMembers.id),
      )
      .where(
        and(
          eq(projectMembers.userId, userId),
          eq(projectMembers.projectId, projectId),
          eq(projectMembers.status, MemberStatus.ACTIVE),
        ),
      );
    return rows.map((r) => r.roleId);
  }

  async getUserMemberships(
    userId: string,
    tx?: TransactionContext,
  ): Promise<UserWorkspaceMemberships> {
    const db = this.database.executor(tx);

    const orgRows = await db
      .select({
        memberId: organizationMembers.id,
        id: organizations.id,
        code: organizations.code,
        name: organizations.name,
        status: organizations.status,
      })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
      .where(
        and(
          eq(organizationMembers.userId, userId),
          eq(organizationMembers.status, MemberStatus.ACTIVE),
        ),
      );

    const orgMemberIds = orgRows.map((o) => o.memberId);
    const orgRoleRows =
      orgMemberIds.length > 0
        ? await db
            .select()
            .from(organizationMemberRoles)
            .where(inArray(organizationMemberRoles.organizationMemberId, orgMemberIds))
        : [];
    const orgRolesByMember = new Map<string, string[]>();
    for (const r of orgRoleRows) {
      const list = orgRolesByMember.get(r.organizationMemberId) ?? [];
      list.push(r.roleId);
      orgRolesByMember.set(r.organizationMemberId, list);
    }

    const projRows = await db
      .select({
        memberId: projectMembers.id,
        id: projects.id,
        organizationId: projects.organizationId,
        code: projects.code,
        name: projects.name,
        status: projects.status,
      })
      .from(projectMembers)
      .innerJoin(projects, eq(projectMembers.projectId, projects.id))
      .where(
        and(eq(projectMembers.userId, userId), eq(projectMembers.status, MemberStatus.ACTIVE)),
      );

    const projMemberIds = projRows.map((p) => p.memberId);
    const projRoleRows =
      projMemberIds.length > 0
        ? await db
            .select()
            .from(projectMemberRoles)
            .where(inArray(projectMemberRoles.projectMemberId, projMemberIds))
        : [];
    const projRolesByMember = new Map<string, string[]>();
    for (const r of projRoleRows) {
      const list = projRolesByMember.get(r.projectMemberId) ?? [];
      list.push(r.roleId);
      projRolesByMember.set(r.projectMemberId, list);
    }

    return {
      organizations: orgRows.map((o) => ({
        id: o.id,
        code: o.code,
        name: o.name,
        status: o.status as EntityStatus,
        roleIds: orgRolesByMember.get(o.memberId) ?? [],
      })),
      projects: projRows.map((p) => ({
        id: p.id,
        organizationId: p.organizationId,
        code: p.code,
        name: p.name,
        status: p.status as EntityStatus,
        roleIds: projRolesByMember.get(p.memberId) ?? [],
      })),
    };
  }
}
