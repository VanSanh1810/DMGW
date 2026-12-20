import { Permission, RbacScope } from '@dmgw/shared';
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
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { Idempotent } from '../../../core/infrastructure/idempotency/idempotency.module';
import { RequirePermission } from '../../../core/security/security.decorators';
import {
  type CreatePipelineBodyInput,
  type CreateTransformerNodeBodyInput,
  type ListPipelinesQueryInput,
  type UpdatePipelineBodyInput,
  createPipelineBodySchema,
  createTransformerNodeBodySchema,
  listPipelinesQuerySchema,
  updatePipelineBodySchema,
} from '../dto/pipeline.dto';
import { PipelineService } from '../services/pipeline.service';

@ApiTags('Pipelines')
@ApiBearerAuth()
@Controller('pipelines')
export class PipelineController {
  constructor(private readonly pipelineService: PipelineService) {}

  @Get()
  @RequirePermission({
    permission: Permission.PIPELINE_READ,
    scope: RbacScope.PROJECT,
    bodyOrQueryKey: 'projectId',
  })
  async listPipelines(
    @Query(new ZodValidationPipe(listPipelinesQuerySchema)) query: ListPipelinesQueryInput,
  ) {
    return this.pipelineService.listPipelines(query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission({
    permission: Permission.PIPELINE_MANAGE,
    scope: RbacScope.PROJECT,
    bodyOrQueryKey: 'projectId',
  })
  @Idempotent({ required: false })
  async createPipeline(
    @Body(new ZodValidationPipe(createPipelineBodySchema)) body: CreatePipelineBodyInput,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.pipelineService.createPipeline(body, {
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
      idempotencyRecordId: req.idempotencyRecordId,
    });
    if (req.idempotencyRecordId) {
      req.idempotencyFinalized = true;
    }
    return result;
  }

  @Get(':pipelineId')
  @RequirePermission({
    permission: Permission.PIPELINE_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'pipeline',
    paramKey: 'pipelineId',
  })
  async getPipelineById(@Param('pipelineId') pipelineId: string) {
    return this.pipelineService.getPipelineById(pipelineId);
  }

  @Patch(':pipelineId')
  @RequirePermission({
    permission: Permission.PIPELINE_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'pipeline',
    paramKey: 'pipelineId',
  })
  async updatePipeline(
    @Param('pipelineId') pipelineId: string,
    @Body(new ZodValidationPipe(updatePipelineBodySchema)) body: UpdatePipelineBodyInput,
    @Req() req: RequestWithContext,
  ) {
    return this.pipelineService.updatePipeline(pipelineId, body, {
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Get(':pipelineId/transformers')
  @RequirePermission({
    permission: Permission.PIPELINE_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'pipeline',
    paramKey: 'pipelineId',
  })
  async listTransformerNodes(@Param('pipelineId') pipelineId: string) {
    return this.pipelineService.listTransformerNodes(pipelineId);
  }

  @Post(':pipelineId/transformers')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission({
    permission: Permission.PIPELINE_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'pipeline',
    paramKey: 'pipelineId',
  })
  @Idempotent({ required: false })
  async createTransformerNode(
    @Param('pipelineId') pipelineId: string,
    @Body(new ZodValidationPipe(createTransformerNodeBodySchema))
    body: CreateTransformerNodeBodyInput,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.pipelineService.createTransformerNode(pipelineId, body, {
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
