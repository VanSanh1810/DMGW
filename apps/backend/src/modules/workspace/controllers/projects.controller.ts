import { EntityStatus, MemberStatus, Permission, RbacScope } from '@dmgw/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { RequirePermission } from '../../../core/security/security.decorators';
import { WorkspaceService } from '../services/workspace.service';

const listProjectsQuerySchema = z.object({
  organizationId: z.string().regex(/^\d+$/).optional(),
  status: z.enum([EntityStatus.ACTIVE, EntityStatus.ARCHIVED]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const createProjectSchema = z.object({
  organizationId: z.string().regex(/^\d+$/),
  code: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  name: z.string().min(1).max(255),
  description: z.string().max(2000).nullable().optional(),
});

const updateProjectSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(2000).nullable().optional(),
  status: z.enum([EntityStatus.ACTIVE, EntityStatus.ARCHIVED]).optional(),
});

const addProjectMemberSchema = z.object({
  userId: z.string().regex(/^\d+$/),
  roleIds: z.array(z.string().regex(/^\d+$/)).min(1),
});

const updateProjectMemberSchema = z.object({
  status: z.enum([MemberStatus.ACTIVE, MemberStatus.INACTIVE]).optional(),
  roleIds: z.array(z.string().regex(/^\d+$/)).optional(),
});

@ApiTags('Projects')
@ApiBearerAuth()
@Controller('projects')
export class ProjectsController {
  constructor(private readonly workspaceService: WorkspaceService) {}

  @Get()
  async listProjects(
    @Query(new ZodValidationPipe(listProjectsQuerySchema))
    query: z.infer<typeof listProjectsQuerySchema>,
    @Req() req: RequestWithContext,
  ) {
    const { items, total } = await this.workspaceService.listProjects({
      userId: req.actor!.userId,
      organizationId: query.organizationId,
      status: query.status,
      page: query.page,
      limit: query.limit,
    });
    return {
      data: items,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission({
    permission: Permission.PROJECT_CREATE,
    scope: RbacScope.ORGANIZATION,
    bodyOrQueryKey: 'organizationId',
  })
  async createProject(
    @Body(new ZodValidationPipe(createProjectSchema)) dto: z.infer<typeof createProjectSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.workspaceService.createProject({
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Get(':projectId')
  @RequirePermission({
    permission: Permission.PROJECT_READ,
    scope: RbacScope.PROJECT,
    orOrgPermission: Permission.PROJECT_MANAGE,
    paramKey: 'projectId',
  })
  async getProject(@Param('projectId') projectId: string) {
    return this.workspaceService.getProjectDetail(projectId);
  }

  @Patch(':projectId')
  @RequirePermission({
    permission: Permission.PROJECT_UPDATE,
    scope: RbacScope.PROJECT,
    orOrgPermission: Permission.PROJECT_MANAGE,
    paramKey: 'projectId',
  })
  async updateProject(
    @Param('projectId') projectId: string,
    @Body(new ZodValidationPipe(updateProjectSchema)) dto: z.infer<typeof updateProjectSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.workspaceService.updateProject({
      projectId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Get(':projectId/members')
  @RequirePermission({
    permission: Permission.PROJECT_READ,
    scope: RbacScope.PROJECT,
    orOrgPermission: Permission.PROJECT_MANAGE,
    paramKey: 'projectId',
  })
  async listProjectMembers(@Param('projectId') projectId: string) {
    return this.workspaceService.listProjectMembers(projectId);
  }

  @Post(':projectId/members')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission({
    permission: Permission.PROJECT_MEMBER_MANAGE,
    scope: RbacScope.PROJECT,
    orOrgPermission: Permission.PROJECT_MANAGE,
    paramKey: 'projectId',
  })
  async addProjectMember(
    @Param('projectId') projectId: string,
    @Body(new ZodValidationPipe(addProjectMemberSchema))
    dto: z.infer<typeof addProjectMemberSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.workspaceService.addProjectMember({
      projectId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Patch(':projectId/members/:memberId')
  @RequirePermission({
    permission: Permission.PROJECT_MEMBER_MANAGE,
    scope: RbacScope.PROJECT,
    orOrgPermission: Permission.PROJECT_MANAGE,
    paramKey: 'projectId',
  })
  async updateProjectMember(
    @Param('projectId') projectId: string,
    @Param('memberId') memberId: string,
    @Body(new ZodValidationPipe(updateProjectMemberSchema))
    dto: z.infer<typeof updateProjectMemberSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.workspaceService.updateProjectMember({
      projectId,
      memberId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }
}
