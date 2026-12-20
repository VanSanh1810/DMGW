import { Permission, RbacScope } from '@dmgw/shared';
import {
  Body,
  Controller,
  Delete,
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
import { type z } from 'zod';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { Idempotent } from '../../../core/infrastructure/idempotency/idempotency.module';
import {
  RequireDomainPolicy,
  RequirePermission,
} from '../../../core/security/security.decorators';
import {
  addChangeRequestItemsBodySchema,
  approveActionBodySchema,
  createChangeRequestBodySchema,
  decideDeleteCandidatesBodySchema,
  listChangeRequestsQuerySchema,
  queryChangeRequestItemsBodySchema,
  rejectReasonBodySchema,
  updateChangeRequestBodySchema,
} from '../dto/change-management.dto';
import { ChangeRequestService } from '../services/change-request.service';

@ApiTags('Change Requests')
@ApiBearerAuth()
@Controller('change-requests')
export class ChangeRequestsController {
  constructor(private readonly changeRequestService: ChangeRequestService) {}

  @Get()
  @RequirePermission({
    permission: Permission.CR_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
    bodyOrQueryKey: 'datasetId',
  })
  async list(
    @Query(new ZodValidationPipe(listChangeRequestsQuerySchema))
    query: z.infer<typeof listChangeRequestsQuerySchema>,
  ) {
    const { items, total } = await this.changeRequestService.list(query);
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
    permission: Permission.CR_CREATE,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
    bodyOrQueryKey: 'datasetId',
  })
  async create(
    @Body(new ZodValidationPipe(createChangeRequestBodySchema))
    body: z.infer<typeof createChangeRequestBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.changeRequestService.create({
      datasetId: body.datasetId,
      requestReason: body.requestReason,
      items: body.items,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Get(':crId')
  @RequirePermission({
    permission: Permission.CR_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'changeRequest',
    paramKey: 'crId',
  })
  async getById(@Param('crId') crId: string) {
    return this.changeRequestService.getById(crId);
  }

  @Patch(':crId')
  @RequirePermission({
    permission: Permission.CR_UPDATE,
    scope: RbacScope.PROJECT,
    resourceType: 'changeRequest',
    paramKey: 'crId',
  })
  async update(
    @Param('crId') crId: string,
    @Body(new ZodValidationPipe(updateChangeRequestBodySchema))
    body: z.infer<typeof updateChangeRequestBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.changeRequestService.update({
      crId,
      requestReason: body.requestReason,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Post(':crId/items')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.CR_UPDATE,
    scope: RbacScope.PROJECT,
    resourceType: 'changeRequest',
    paramKey: 'crId',
  })
  async upsertItems(
    @Param('crId') crId: string,
    @Body(new ZodValidationPipe(addChangeRequestItemsBodySchema))
    body: z.infer<typeof addChangeRequestItemsBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.changeRequestService.upsertItems({
      crId,
      items: body.items,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Delete(':crId/items/:itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission({
    permission: Permission.CR_UPDATE,
    scope: RbacScope.PROJECT,
    resourceType: 'changeRequest',
    paramKey: 'crId',
  })
  async deleteItem(
    @Param('crId') crId: string,
    @Param('itemId') itemId: string,
    @Req() req: RequestWithContext,
  ): Promise<void> {
    await this.changeRequestService.deleteItem({
      crId,
      itemId,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Post(':crId/items/query')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.CR_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'changeRequest',
    paramKey: 'crId',
  })
  async queryItems(
    @Param('crId') crId: string,
    @Body(new ZodValidationPipe(queryChangeRequestItemsBodySchema))
    body: z.infer<typeof queryChangeRequestItemsBodySchema>,
  ) {
    return this.changeRequestService.queryItems(crId, body);
  }

  @Post(':crId/delete-candidates/decide')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.CR_UPDATE,
    scope: RbacScope.PROJECT,
    resourceType: 'changeRequest',
    paramKey: 'crId',
  })
  async decideDeleteCandidates(
    @Param('crId') crId: string,
    @Body(new ZodValidationPipe(decideDeleteCandidatesBodySchema))
    body: z.infer<typeof decideDeleteCandidatesBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.changeRequestService.decideDeleteCandidates({
      crId,
      body,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Post(':crId/submit')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.CR_SUBMIT,
    scope: RbacScope.PROJECT,
    resourceType: 'changeRequest',
    paramKey: 'crId',
  })
  async submit(@Param('crId') crId: string, @Req() req: RequestWithContext) {
    return this.changeRequestService.submit({
      crId,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Post(':crId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.CR_CANCEL,
    scope: RbacScope.PROJECT,
    resourceType: 'changeRequest',
    paramKey: 'crId',
  })
  async cancel(@Param('crId') crId: string, @Req() req: RequestWithContext) {
    return this.changeRequestService.cancel({
      crId,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Post(':crId/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.CR_REJECT,
    scope: RbacScope.PROJECT,
    resourceType: 'changeRequest',
    paramKey: 'crId',
  })
  async reject(
    @Param('crId') crId: string,
    @Body(new ZodValidationPipe(rejectReasonBodySchema))
    body: z.infer<typeof rejectReasonBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.changeRequestService.reject({
      crId,
      reason: body.reason,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Post(':crId/approve')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission({
    permission: Permission.CR_APPROVE,
    scope: RbacScope.PROJECT,
    resourceType: 'changeRequest',
    paramKey: 'crId',
  })
  @RequireDomainPolicy('ANTI_SELF_APPROVAL')
  @Idempotent({ required: true })
  async approve(
    @Param('crId') crId: string,
    @Body(new ZodValidationPipe(approveActionBodySchema))
    body: z.infer<typeof approveActionBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.changeRequestService.approve({
      crId,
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
}
