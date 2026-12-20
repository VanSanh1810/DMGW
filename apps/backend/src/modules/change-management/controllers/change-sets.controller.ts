import { Permission, RbacScope } from '@dmgw/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { type z } from 'zod';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { Idempotent } from '../../../core/infrastructure/idempotency/idempotency.module';
import {
  RequireDomainPolicy,
  RequirePermission,
} from '../../../core/security/security.decorators';
import {
  addChangeSetMembersBodySchema,
  approveActionBodySchema,
  createChangeSetBodySchema,
  listChangeSetsQuerySchema,
  rejectChangeSetMemberBodySchema,
  rejectReasonBodySchema,
} from '../dto/change-management.dto';
import { ChangeSetService } from '../services/change-set.service';

@ApiTags('Change Sets')
@ApiBearerAuth()
@Controller('change-sets')
export class ChangeSetsController {
  constructor(private readonly changeSetService: ChangeSetService) {}

  @Get()
  @RequirePermission({
    permission: Permission.CS_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
    bodyOrQueryKey: 'datasetId',
  })
  async list(
    @Query(new ZodValidationPipe(listChangeSetsQuerySchema))
    query: z.infer<typeof listChangeSetsQuerySchema>,
  ) {
    const { items, total } = await this.changeSetService.list(query);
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
    permission: Permission.CS_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
    bodyOrQueryKey: 'datasetId',
  })
  async create(
    @Body(new ZodValidationPipe(createChangeSetBodySchema))
    body: z.infer<typeof createChangeSetBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.changeSetService.create({
      datasetId: body.datasetId,
      baseDatasetVersionId: body.baseDatasetVersionId,
      changeRequestIds: body.changeRequestIds,
      bundleAllEligible: body.bundleAllEligible,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Get(':csId')
  @RequirePermission({
    permission: Permission.CS_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'changeSet',
    paramKey: 'csId',
  })
  async getById(@Param('csId') csId: string) {
    return this.changeSetService.getById(csId);
  }

  @Get(':csId/members')
  @RequirePermission({
    permission: Permission.CS_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'changeSet',
    paramKey: 'csId',
  })
  async listMembers(@Param('csId') csId: string) {
    return this.changeSetService.listMembers(csId);
  }

  @Post(':csId/members')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.CS_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'changeSet',
    paramKey: 'csId',
  })
  async addMembers(
    @Param('csId') csId: string,
    @Body(new ZodValidationPipe(addChangeSetMembersBodySchema))
    body: z.infer<typeof addChangeSetMembersBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.changeSetService.addMembers({
      csId,
      changeRequestIds: body.changeRequestIds,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Delete(':csId/members/:crId')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.CS_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'changeSet',
    paramKey: 'csId',
  })
  async removeMember(
    @Param('csId') csId: string,
    @Param('crId') crId: string,
    @Req() req: RequestWithContext,
  ) {
    return this.changeSetService.removeMember({
      csId,
      crId,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Post(':csId/validate')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission({
    permission: Permission.CS_VALIDATE,
    scope: RbacScope.PROJECT,
    resourceType: 'changeSet',
    paramKey: 'csId',
  })
  async validate(@Param('csId') csId: string, @Req() req: RequestWithContext) {
    return this.changeSetService.validate({
      csId,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Get(':csId/validation-error-report')
  @RequirePermission({
    permission: Permission.CS_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'changeSet',
    paramKey: 'csId',
  })
  async getValidationErrorReport(@Param('csId') csId: string): Promise<StreamableFile> {
    const { stream, filename } = await this.changeSetService.getValidationErrorReportStream(csId);
    return new StreamableFile(stream, {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${filename}"`,
    });
  }

  @Post(':csId/reject-member')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.CS_REJECT_MEMBER,
    scope: RbacScope.PROJECT,
    resourceType: 'changeSet',
    paramKey: 'csId',
  })
  async rejectMember(
    @Param('csId') csId: string,
    @Body(new ZodValidationPipe(rejectChangeSetMemberBodySchema))
    body: z.infer<typeof rejectChangeSetMemberBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.changeSetService.rejectMember({
      csId,
      changeRequestId: body.changeRequestId,
      reason: body.reason,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Post(':csId/approve')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission({
    permission: Permission.CS_APPROVE,
    scope: RbacScope.PROJECT,
    resourceType: 'changeSet',
    paramKey: 'csId',
  })
  @RequireDomainPolicy('ANTI_SELF_APPROVAL')
  @Idempotent({ required: true })
  async approve(
    @Param('csId') csId: string,
    @Body(new ZodValidationPipe(approveActionBodySchema))
    body: z.infer<typeof approveActionBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.changeSetService.approve({
      csId,
      reason: body.reason,
      actorId: req.actor!.userId,
      request: req,
      correlationId: req.correlationId,
      idempotencyRecordId: req.idempotencyRecordId,
    });
    if (req.idempotencyRecordId) {
      req.idempotencyFinalized = true;
    }
    return result;
  }

  @Post(':csId/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.CS_REJECT,
    scope: RbacScope.PROJECT,
    resourceType: 'changeSet',
    paramKey: 'csId',
  })
  async reject(
    @Param('csId') csId: string,
    @Body(new ZodValidationPipe(rejectReasonBodySchema))
    body: z.infer<typeof rejectReasonBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.changeSetService.reject({
      csId,
      reason: body.reason,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }
}
