import {
  type AddMemberRequestDto,
  AuditActorType,
  type CreateOrganizationRequestDto,
  type CreateProjectRequestDto,
  EntityStatus,
  ErrorCode,
  MemberStatus,
  type OrganizationDto,
  type OrganizationMemberDto,
  Permission,
  type ProjectDto,
  type ProjectMemberDto,
  RbacScope,
  type UpdateMemberRequestDto,
  type UpdateOrganizationRequestDto,
  type UpdateProjectRequestDto,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { type SQL, and, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  organizationMemberRoles,
  organizationMembers,
  organizations,
  projectMemberRoles,
  projectMembers,
  projects,
} from '../../../core/infrastructure/database/schema/workspace.schema';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import { PipelineFacade } from '../../pipeline/facades/pipeline.facade';
import { WorkspaceFacade } from '../facades/workspace.facade';

@Injectable()
export class WorkspaceService {
  constructor(
    private readonly database: DatabaseService,
    private readonly workspaceFacade: WorkspaceFacade,
    private readonly auditFacade: AuditFacade,
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => PipelineFacade))
    private readonly pipelineFacade: PipelineFacade,
    @Inject(forwardRef(() => IamFacade))
    private readonly iamFacade: IamFacade,
  ) {}

  // --- Organizations ---

  async listOrganizations(userId: string): Promise<OrganizationDto[]> {
    const sysRoleIds = await this.iamFacade.getUserSystemRoleIds(userId);
    const isSystemOrgAdmin = await this.iamFacade.hasPermissionForRoleIds(
      sysRoleIds,
      Permission.ORG_MANAGE,
    );

    if (isSystemOrgAdmin) {
      const rows = await this.database.db
        .select()
        .from(organizations)
        .orderBy(desc(organizations.createdAt), desc(organizations.id));
      return rows.map((o) => this.toOrgDto(o));
    }

    const rows = await this.database.db
      .select({ org: organizations })
      .from(organizationMembers)
      .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
      .where(
        and(
          eq(organizationMembers.userId, userId),
          eq(organizationMembers.status, MemberStatus.ACTIVE),
        ),
      )
      .orderBy(desc(organizations.createdAt), desc(organizations.id));
    return rows.map((r) => this.toOrgDto(r.org));
  }

  async createOrganization(params: {
    dto: CreateOrganizationRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<OrganizationDto> {
    const code = params.dto.code.trim();
    return this.database.withTransaction(async (tx) => {
      const conflict = await tx.db
        .select({ id: organizations.id })
        .from(organizations)
        .where(
          and(eq(organizations.code, code), ne(organizations.status, EntityStatus.ARCHIVED)),
        )
        .limit(1);
      if (conflict.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DUPLICATE_RESOURCE_CODE,
          `Organization code '${code}' is already in use.`,
        );
      }

      const inserted = await tx.db
        .insert(organizations)
        .values({
          code,
          name: params.dto.name.trim(),
          status: EntityStatus.ACTIVE,
          createdBy: params.actorId,
        })
        .returning();
      const org = inserted[0]!;

      await this.auditFacade.recordEvent(
        {
          organizationId: org.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'ORG_CREATED',
          resourceType: 'organization',
          resourceId: org.id,
          afterValue: { code: org.code, name: org.name, status: org.status },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return this.toOrgDto(org);
    });
  }

  async getOrganizationDetail(orgId: string, userId: string): Promise<OrganizationDto> {
    const rows = await this.database.db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const org = rows[0];
    if (!org) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Organization not found.',
      );
    }

    const sysRoleIds = await this.iamFacade.getUserSystemRoleIds(userId);
    const isSystemAdmin = await this.iamFacade.hasPermissionForRoleIds(
      sysRoleIds,
      Permission.ORG_MANAGE,
    );
    if (!isSystemAdmin) {
      const isMember = await this.workspaceFacade.isActiveOrgMember(userId, org.id);
      if (!isMember) {
        throw new AppError(
          HttpStatus.FORBIDDEN,
          ErrorCode.FORBIDDEN,
          'You do not have access to this organization.',
        );
      }
    }

    return this.toOrgDto(org);
  }

  async updateOrganization(params: {
    orgId: string;
    dto: UpdateOrganizationRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<OrganizationDto> {
    return this.database.withTransaction(async (tx) => {
      const existingRows = await tx.db
        .select()
        .from(organizations)
        .where(eq(organizations.id, params.orgId))
        .limit(1);
      const existing = existingRows[0];
      if (!existing) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Organization not found.',
        );
      }

      const nextName = params.dto.name?.trim() ?? existing.name;
      const nextStatus = params.dto.status ?? (existing.status as EntityStatus);

      // Re-activating an archived org must check code uniqueness against active orgs
      if (existing.status === EntityStatus.ARCHIVED && nextStatus === EntityStatus.ACTIVE) {
        const dup = await tx.db
          .select({ id: organizations.id })
          .from(organizations)
          .where(
            and(
              eq(organizations.code, existing.code),
              ne(organizations.status, EntityStatus.ARCHIVED),
              ne(organizations.id, existing.id),
            ),
          )
          .limit(1);
        if (dup.length > 0) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ErrorCode.DUPLICATE_RESOURCE_CODE,
            `Organization code '${existing.code}' is already active.`,
          );
        }
      }

      const updatedRows = await tx.db
        .update(organizations)
        .set({ name: nextName, status: nextStatus, updatedAt: new Date() })
        .where(eq(organizations.id, params.orgId))
        .returning();
      const updated = updatedRows[0]!;

      await this.auditFacade.recordEvent(
        {
          organizationId: updated.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'ORG_UPDATED',
          resourceType: 'organization',
          resourceId: updated.id,
          beforeValue: { name: existing.name, status: existing.status },
          afterValue: { name: updated.name, status: updated.status },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return this.toOrgDto(updated);
    });
  }

  // --- Organization Members ---

  async listOrganizationMembers(orgId: string): Promise<OrganizationMemberDto[]> {
    const members = await this.database.db
      .select()
      .from(organizationMembers)
      .where(eq(organizationMembers.organizationId, orgId))
      .orderBy(desc(organizationMembers.joinedAt));
    if (members.length === 0) return [];

    const memberIds = members.map((m) => m.id);
    const userIds = members.map((m) => m.userId);

    const [roleAssignments, usersMap] = await Promise.all([
      this.database.db
        .select()
        .from(organizationMemberRoles)
        .where(inArray(organizationMemberRoles.organizationMemberId, memberIds)),
      this.iamFacade.getUsersByIds(userIds),
    ]);

    const rolesMap = await this.iamFacade.getRolesByIds(roleAssignments.map((r) => r.roleId));
    const rolesByMember = new Map<string, Array<{ id: string; code: string; name: string }>>();
    for (const ra of roleAssignments) {
      const role = rolesMap.get(ra.roleId);
      if (!role) continue;
      const list = rolesByMember.get(ra.organizationMemberId) ?? [];
      list.push({ id: role.id, code: role.code, name: role.name });
      rolesByMember.set(ra.organizationMemberId, list);
    }

    return members.map((m) => {
      const u = usersMap.get(m.userId);
      return {
        id: m.id,
        organizationId: m.organizationId,
        userId: m.userId,
        email: u?.email ?? '',
        fullName: u?.fullName ?? '',
        status: m.status as MemberStatus,
        joinedAt: m.joinedAt.toISOString(),
        updatedAt: m.updatedAt.toISOString(),
        roles: rolesByMember.get(m.id) ?? [],
      };
    });
  }

  async addOrganizationMember(params: {
    orgId: string;
    dto: AddMemberRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<OrganizationMemberDto> {
    return this.database.withTransaction(async (tx) => {
      const user = await this.iamFacade.getUserById(params.dto.userId, tx);
      if (!user) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'User not found.');
      }

      const validatedRoles = await this.iamFacade.validateRolesForScope(
        params.dto.roleIds,
        RbacScope.ORGANIZATION,
        tx,
      );

      const existing = await tx.db
        .select()
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, params.orgId),
            eq(organizationMembers.userId, params.dto.userId),
          ),
        )
        .limit(1);
      if (existing.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DUPLICATE_RESOURCE_CODE,
          'User is already a member of this organization.',
        );
      }

      const inserted = await tx.db
        .insert(organizationMembers)
        .values({
          organizationId: params.orgId,
          userId: params.dto.userId,
          status: MemberStatus.ACTIVE,
        })
        .returning();
      const member = inserted[0]!;

      for (const r of validatedRoles) {
        await tx.db.insert(organizationMemberRoles).values({
          organizationMemberId: member.id,
          roleId: r.id,
          assignedBy: params.actorId,
        });
      }

      await this.auditFacade.recordEvent(
        {
          organizationId: params.orgId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'ORG_MEMBER_ADDED',
          resourceType: 'organization_member',
          resourceId: member.id,
          afterValue: {
            userId: member.userId,
            status: member.status,
            roleIds: validatedRoles.map((r) => r.id),
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return {
        id: member.id,
        organizationId: member.organizationId,
        userId: member.userId,
        email: user.email,
        fullName: user.fullName,
        status: member.status as MemberStatus,
        joinedAt: member.joinedAt.toISOString(),
        updatedAt: member.updatedAt.toISOString(),
        roles: validatedRoles,
      };
    });
  }

  async updateOrganizationMember(params: {
    orgId: string;
    memberId: string;
    dto: UpdateMemberRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<OrganizationMemberDto> {
    return this.database.withTransaction(async (tx) => {
      const existingRows = await tx.db
        .select()
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.id, params.memberId),
            eq(organizationMembers.organizationId, params.orgId),
          ),
        )
        .limit(1);
      const existing = existingRows[0];
      if (!existing) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Organization member not found.',
        );
      }

      let finalRoles: Array<{ id: string; code: string; name: string }>;
      if (params.dto.roleIds !== undefined) {
        finalRoles = await this.iamFacade.validateRolesForScope(
          params.dto.roleIds,
          RbacScope.ORGANIZATION,
          tx,
        );
        await tx.db
          .delete(organizationMemberRoles)
          .where(eq(organizationMemberRoles.organizationMemberId, existing.id));
        for (const r of finalRoles) {
          await tx.db.insert(organizationMemberRoles).values({
            organizationMemberId: existing.id,
            roleId: r.id,
            assignedBy: params.actorId,
          });
        }
      } else {
        const currentRoleRows = await tx.db
          .select({ roleId: organizationMemberRoles.roleId })
          .from(organizationMemberRoles)
          .where(eq(organizationMemberRoles.organizationMemberId, existing.id));
        const rolesMap = await this.iamFacade.getRolesByIds(
          currentRoleRows.map((r) => r.roleId),
          tx,
        );
        finalRoles = Array.from(rolesMap.values()).map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
        }));
      }

      const nextStatus = params.dto.status ?? (existing.status as MemberStatus);
      const updatedRows = await tx.db
        .update(organizationMembers)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(organizationMembers.id, existing.id))
        .returning();
      const updated = updatedRows[0]!;

      const user = await this.iamFacade.getUserById(updated.userId, tx);

      await this.auditFacade.recordEvent(
        {
          organizationId: params.orgId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'ORG_MEMBER_UPDATED',
          resourceType: 'organization_member',
          resourceId: updated.id,
          beforeValue: { status: existing.status },
          afterValue: { status: updated.status, roleIds: finalRoles.map((r) => r.id) },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return {
        id: updated.id,
        organizationId: updated.organizationId,
        userId: updated.userId,
        email: user?.email ?? '',
        fullName: user?.fullName ?? '',
        status: updated.status as MemberStatus,
        joinedAt: updated.joinedAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
        roles: finalRoles,
      };
    });
  }

  // --- Projects ---

  async listProjects(params: {
    userId: string;
    organizationId?: string;
    status?: EntityStatus;
    page: number;
    limit: number;
  }): Promise<{ items: ProjectDto[]; total: number }> {
    const sysRoleIds = await this.iamFacade.getUserSystemRoleIds(params.userId);
    const isSystemAdmin = await this.iamFacade.hasPermissionForRoleIds(
      sysRoleIds,
      Permission.ORG_MANAGE,
    );

    const conditions: SQL[] = [];
    if (params.organizationId) {
      conditions.push(eq(projects.organizationId, params.organizationId));
    }
    if (params.status) {
      conditions.push(eq(projects.status, params.status));
    }

    if (!isSystemAdmin) {
      const memberships = await this.workspaceFacade.getUserMemberships(params.userId);
      const managedOrgIds: string[] = [];
      for (const org of memberships.organizations) {
        if (
          await this.iamFacade.hasPermissionForRoleIds(org.roleIds, Permission.PROJECT_MANAGE)
        ) {
          managedOrgIds.push(org.id);
        }
      }
      const memberProjectIds = memberships.projects.map((p) => p.id);

      const accessFilters: SQL[] = [];
      if (managedOrgIds.length > 0) {
        accessFilters.push(inArray(projects.organizationId, managedOrgIds));
      }
      if (memberProjectIds.length > 0) {
        accessFilters.push(inArray(projects.id, memberProjectIds));
      }
      if (accessFilters.length === 0) {
        return { items: [], total: 0 };
      }
      conditions.push(accessFilters.length === 1 ? accessFilters[0]! : or(...accessFilters)!);
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const offset = (params.page - 1) * params.limit;

    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(projects)
        .where(where)
        .orderBy(desc(projects.createdAt), desc(projects.id))
        .limit(params.limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(projects)
        .where(where),
    ]);

    return {
      items: rows.map((p) => this.toProjectDto(p)),
      total: countRows[0]?.count ?? 0,
    };
  }

  async createProject(params: {
    dto: CreateProjectRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<ProjectDto> {
    const code = params.dto.code.trim();
    return this.database.withTransaction(async (tx) => {
      const conflict = await tx.db
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.organizationId, params.dto.organizationId),
            eq(projects.code, code),
            ne(projects.status, EntityStatus.ARCHIVED),
          ),
        )
        .limit(1);
      if (conflict.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DUPLICATE_RESOURCE_CODE,
          `Project code '${code}' already exists in this organization.`,
        );
      }

      const inserted = await tx.db
        .insert(projects)
        .values({
          organizationId: params.dto.organizationId,
          code,
          name: params.dto.name.trim(),
          description: params.dto.description ?? null,
          status: EntityStatus.ACTIVE,
          createdBy: params.actorId,
        })
        .returning();
      const project = inserted[0]!;

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'PROJECT_CREATED',
          resourceType: 'project',
          resourceId: project.id,
          afterValue: {
            organizationId: project.organizationId,
            code: project.code,
            name: project.name,
            status: project.status,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return this.toProjectDto(project);
    });
  }

  async getProjectDetail(projectId: string): Promise<ProjectDto> {
    const rows = await this.database.db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    const project = rows[0];
    if (!project) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
    }

    const [datasetCount, pipelineCount] = await Promise.all([
      this.datasetFacade.countByProject(project.id),
      this.pipelineFacade.countByProject(project.id),
    ]);

    return {
      ...this.toProjectDto(project),
      datasetCount,
      pipelineCount,
    };
  }

  async updateProject(params: {
    projectId: string;
    dto: UpdateProjectRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<ProjectDto> {
    return this.database.withTransaction(async (tx) => {
      const existingRows = await tx.db
        .select()
        .from(projects)
        .where(eq(projects.id, params.projectId))
        .limit(1);
      const existing = existingRows[0];
      if (!existing) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
      }

      const nextName = params.dto.name?.trim() ?? existing.name;
      const nextDesc =
        params.dto.description !== undefined ? params.dto.description : existing.description;
      const nextStatus = params.dto.status ?? (existing.status as EntityStatus);

      const updatedRows = await tx.db
        .update(projects)
        .set({
          name: nextName,
          description: nextDesc,
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(projects.id, params.projectId))
        .returning();
      const updated = updatedRows[0]!;

      await this.auditFacade.recordEvent(
        {
          organizationId: updated.organizationId,
          projectId: updated.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'PROJECT_UPDATED',
          resourceType: 'project',
          resourceId: updated.id,
          beforeValue: {
            name: existing.name,
            description: existing.description,
            status: existing.status,
          },
          afterValue: {
            name: updated.name,
            description: updated.description,
            status: updated.status,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return this.toProjectDto(updated);
    });
  }

  // --- Project Members ---

  async listProjectMembers(projectId: string): Promise<ProjectMemberDto[]> {
    const members = await this.database.db
      .select()
      .from(projectMembers)
      .where(eq(projectMembers.projectId, projectId))
      .orderBy(desc(projectMembers.joinedAt));
    if (members.length === 0) return [];

    const memberIds = members.map((m) => m.id);
    const userIds = members.map((m) => m.userId);

    const [roleAssignments, usersMap] = await Promise.all([
      this.database.db
        .select()
        .from(projectMemberRoles)
        .where(inArray(projectMemberRoles.projectMemberId, memberIds)),
      this.iamFacade.getUsersByIds(userIds),
    ]);

    const rolesMap = await this.iamFacade.getRolesByIds(roleAssignments.map((r) => r.roleId));
    const rolesByMember = new Map<string, Array<{ id: string; code: string; name: string }>>();
    for (const ra of roleAssignments) {
      const role = rolesMap.get(ra.roleId);
      if (!role) continue;
      const list = rolesByMember.get(ra.projectMemberId) ?? [];
      list.push({ id: role.id, code: role.code, name: role.name });
      rolesByMember.set(ra.projectMemberId, list);
    }

    return members.map((m) => {
      const u = usersMap.get(m.userId);
      return {
        id: m.id,
        projectId: m.projectId,
        userId: m.userId,
        email: u?.email ?? '',
        fullName: u?.fullName ?? '',
        status: m.status as MemberStatus,
        joinedAt: m.joinedAt.toISOString(),
        updatedAt: m.updatedAt.toISOString(),
        roles: rolesByMember.get(m.id) ?? [],
      };
    });
  }

  async addProjectMember(params: {
    projectId: string;
    dto: AddMemberRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<ProjectMemberDto> {
    return this.database.withTransaction(async (tx) => {
      const project = await this.workspaceFacade.getProjectById(params.projectId, tx);
      if (!project) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
      }

      // API Spec §3.2: User must be an ACTIVE member of the parent Organization
      const isOrgMember = await this.workspaceFacade.isActiveOrgMember(
        params.dto.userId,
        project.organizationId,
        tx,
      );
      if (!isOrgMember) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'User must be an ACTIVE member of the parent organization before joining a project.',
        );
      }

      const validatedRoles = await this.iamFacade.validateRolesForScope(
        params.dto.roleIds,
        RbacScope.PROJECT,
        tx,
      );

      const existing = await tx.db
        .select()
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.projectId, params.projectId),
            eq(projectMembers.userId, params.dto.userId),
          ),
        )
        .limit(1);
      if (existing.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DUPLICATE_RESOURCE_CODE,
          'User is already a member of this project.',
        );
      }

      const inserted = await tx.db
        .insert(projectMembers)
        .values({
          projectId: params.projectId,
          userId: params.dto.userId,
          status: MemberStatus.ACTIVE,
        })
        .returning();
      const member = inserted[0]!;

      for (const r of validatedRoles) {
        await tx.db.insert(projectMemberRoles).values({
          projectMemberId: member.id,
          roleId: r.id,
          assignedBy: params.actorId,
        });
      }

      const user = await this.iamFacade.getUserById(member.userId, tx);

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'PROJECT_MEMBER_ADDED',
          resourceType: 'project_member',
          resourceId: member.id,
          afterValue: {
            userId: member.userId,
            status: member.status,
            roleIds: validatedRoles.map((r) => r.id),
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return {
        id: member.id,
        projectId: member.projectId,
        userId: member.userId,
        email: user?.email ?? '',
        fullName: user?.fullName ?? '',
        status: member.status as MemberStatus,
        joinedAt: member.joinedAt.toISOString(),
        updatedAt: member.updatedAt.toISOString(),
        roles: validatedRoles,
      };
    });
  }

  async updateProjectMember(params: {
    projectId: string;
    memberId: string;
    dto: UpdateMemberRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<ProjectMemberDto> {
    return this.database.withTransaction(async (tx) => {
      const project = await this.workspaceFacade.getProjectById(params.projectId, tx);
      if (!project) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
      }

      const existingRows = await tx.db
        .select()
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.id, params.memberId),
            eq(projectMembers.projectId, params.projectId),
          ),
        )
        .limit(1);
      const existing = existingRows[0];
      if (!existing) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Project member not found.',
        );
      }

      let finalRoles: Array<{ id: string; code: string; name: string }>;
      if (params.dto.roleIds !== undefined) {
        finalRoles = await this.iamFacade.validateRolesForScope(
          params.dto.roleIds,
          RbacScope.PROJECT,
          tx,
        );
        await tx.db
          .delete(projectMemberRoles)
          .where(eq(projectMemberRoles.projectMemberId, existing.id));
        for (const r of finalRoles) {
          await tx.db.insert(projectMemberRoles).values({
            projectMemberId: existing.id,
            roleId: r.id,
            assignedBy: params.actorId,
          });
        }
      } else {
        const currentRoleRows = await tx.db
          .select({ roleId: projectMemberRoles.roleId })
          .from(projectMemberRoles)
          .where(eq(projectMemberRoles.projectMemberId, existing.id));
        const rolesMap = await this.iamFacade.getRolesByIds(
          currentRoleRows.map((r) => r.roleId),
          tx,
        );
        finalRoles = Array.from(rolesMap.values()).map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
        }));
      }

      const nextStatus = params.dto.status ?? (existing.status as MemberStatus);
      const updatedRows = await tx.db
        .update(projectMembers)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(projectMembers.id, existing.id))
        .returning();
      const updated = updatedRows[0]!;

      const user = await this.iamFacade.getUserById(updated.userId, tx);

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'PROJECT_MEMBER_UPDATED',
          resourceType: 'project_member',
          resourceId: updated.id,
          beforeValue: { status: existing.status },
          afterValue: { status: updated.status, roleIds: finalRoles.map((r) => r.id) },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return {
        id: updated.id,
        projectId: updated.projectId,
        userId: updated.userId,
        email: user?.email ?? '',
        fullName: user?.fullName ?? '',
        status: updated.status as MemberStatus,
        joinedAt: updated.joinedAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
        roles: finalRoles,
      };
    });
  }

  private toOrgDto(row: typeof organizations.$inferSelect): OrganizationDto {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      status: row.status as EntityStatus,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toProjectDto(row: typeof projects.$inferSelect): ProjectDto {
    return {
      id: row.id,
      organizationId: row.organizationId,
      code: row.code,
      name: row.name,
      description: row.description,
      status: row.status as EntityStatus,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
