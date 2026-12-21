import { Permission, RbacScope } from '@dmgw/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { Idempotent } from '../../../core/infrastructure/idempotency/idempotency.module';
import {
  RequireDomainPolicy,
  RequirePermission,
} from '../../../core/security/security.decorators';
import {
  type PublishDraftBodyInput,
  type QueryDraftOutputRowsBodyInput,
  type RejectDraftBodyInput,
  publishDraftBodySchema,
  queryDraftOutputRowsBodySchema,
  rejectDraftBodySchema,
} from '../dto/pipeline-draft.dto';
import { TransformationDraftService } from '../services/transformation-draft.service';

@ApiTags('Transformation Drafts')
@ApiBearerAuth()
@Controller()
export class TransformationDraftController {
  constructor(private readonly transformationDraftService: TransformationDraftService) {}

  @Get('transformers/:nodeId/draft')
  @RequirePermission({
    permission: Permission.TRANSFORM_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'transformerNode',
    paramKey: 'nodeId',
  })
  async getCurrentDraft(@Param('nodeId') nodeId: string) {
    return this.transformationDraftService.getCurrentDraft(nodeId);
  }

  @Post('transformers/:nodeId/draft/outputs/:outputName/rows/query')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.TRANSFORM_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'transformerNode',
    paramKey: 'nodeId',
  })
  async queryDraftOutputRows(
    @Param('nodeId') nodeId: string,
    @Param('outputName') outputName: string,
    @Body(new ZodValidationPipe(queryDraftOutputRowsBodySchema))
    body: QueryDraftOutputRowsBodyInput,
  ) {
    return this.transformationDraftService.queryDraftOutputRows(nodeId, outputName, body);
  }

  @Post('transformers/:nodeId/draft/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.TRANSFORM_REJECT_DRAFT,
    scope: RbacScope.PROJECT,
    resourceType: 'transformerNode',
    paramKey: 'nodeId',
  })
  async rejectDraft(
    @Param('nodeId') nodeId: string,
    @Body(new ZodValidationPipe(rejectDraftBodySchema)) body: RejectDraftBodyInput,
    @Req() req: RequestWithContext,
  ) {
    return this.transformationDraftService.rejectDraft(nodeId, body, {
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Post('transformers/:nodeId/draft/publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.TRANSFORM_PUBLISH,
    scope: RbacScope.PROJECT,
    resourceType: 'transformerNode',
    paramKey: 'nodeId',
  })
  @RequireDomainPolicy('DRAFT_PUBLISH')
  @Idempotent({ required: true })
  async publishDraft(
    @Param('nodeId') nodeId: string,
    @Body(new ZodValidationPipe(publishDraftBodySchema)) body: PublishDraftBodyInput,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.transformationDraftService.publishDraft(nodeId, body, {
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
      idempotencyRecordId: req.idempotencyRecordId,
    });
    if (req.idempotencyRecordId) {
      req.idempotencyFinalized = true;
    }
    return result;
  }
}
