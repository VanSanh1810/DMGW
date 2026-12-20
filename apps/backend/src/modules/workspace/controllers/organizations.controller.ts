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
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { RequirePermission } from '../../../core/security/security.decorators';
import { WorkspaceService } from '../services/workspace.service';

const createOrgSchema = z.object({
  code: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  name: z.string().min(1).max(255),
});

const updateOrgSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  status: z.enum([EntityStatus.ACTIVE, EntityStatus.ARCHIVED]).optional(),
});

const addMemberSchema = z.object({
  userId: z.string().regex(/^\d+$/),
  roleIds: z.array(z.string().regex(/^\d+$/)).min(1),
});

const updateMemberSchema = z.object({
  status: z.enum([MemberStatus.ACTIVE, MemberStatus.INACTIVE]).optional(),
  roleIds: z.array(z.string().regex(/^\d+$/)).optional(),
});

@ApiTags('Organizations')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly workspaceService: WorkspaceService) {}

  @Get()
  async listOrganizations(@Req() req: RequestWithContext) {
    return this.workspaceService.listOrganizations(req.actor!.userId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission({ permission: Permission.ORG_CREATE, scope: RbacScope.SYSTEM })
  async createOrganization(
    @Body(new ZodValidationPipe(createOrgSchema)) dto: z.infer<typeof createOrgSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.workspaceService.createOrganization({
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Get(':orgId')
  async getOrganization(@Param('orgId') orgId: string, @Req() req: RequestWithContext) {
    return this.workspaceService.getOrganizationDetail(orgId, req.actor!.userId);
  }

  @Patch(':orgId')
  @RequirePermission({ permission: Permission.ORG_MANAGE, scope: RbacScope.SYSTEM })
  async updateOrganization(
    @Param('orgId') orgId: string,
    @Body(new ZodValidationPipe(updateOrgSchema)) dto: z.infer<typeof updateOrgSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.workspaceService.updateOrganization({
      orgId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Get(':orgId/members')
  @RequirePermission({
    permission: Permission.ORG_MEMBER_MANAGE,
    scope: RbacScope.ORGANIZATION,
    orSystemPermission: Permission.ORG_MANAGE,
    paramKey: 'orgId',
  })
  async listOrganizationMembers(@Param('orgId') orgId: string) {
    return this.workspaceService.listOrganizationMembers(orgId);
  }

  @Post(':orgId/members')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission({
    permission: Permission.ORG_MEMBER_MANAGE,
    scope: RbacScope.ORGANIZATION,
    orSystemPermission: Permission.ORG_MANAGE,
    paramKey: 'orgId',
  })
  async addOrganizationMember(
    @Param('orgId') orgId: string,
    @Body(new ZodValidationPipe(addMemberSchema)) dto: z.infer<typeof addMemberSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.workspaceService.addOrganizationMember({
      orgId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Patch(':orgId/members/:memberId')
  @RequirePermission({
    permission: Permission.ORG_MEMBER_MANAGE,
    scope: RbacScope.ORGANIZATION,
    orSystemPermission: Permission.ORG_MANAGE,
    paramKey: 'orgId',
  })
  async updateOrganizationMember(
    @Param('orgId') orgId: string,
    @Param('memberId') memberId: string,
    @Body(new ZodValidationPipe(updateMemberSchema)) dto: z.infer<typeof updateMemberSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.workspaceService.updateOrganizationMember({
      orgId,
      memberId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }
}
