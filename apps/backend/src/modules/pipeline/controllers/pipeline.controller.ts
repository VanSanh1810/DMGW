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
  Put,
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
import {
  type GetPipelineGraphQueryInput,
  type ListPipelineVersionsQueryInput,
  type RestorePipelineVersionBodyInput,
  type SavePipelineGraphBodyInput,
  type UpdatePipelineLayoutBodyInput,
  getPipelineGraphQuerySchema,
  listPipelineVersionsQuerySchema,
  restorePipelineVersionBodySchema,
  savePipelineGraphBodySchema,
  updatePipelineLayoutBodySchema,
} from '../dto/pipeline-dag-lineage.dto';
import { PipelineGraphService } from '../services/pipeline-graph.service';
import { PipelineService } from '../services/pipeline.service';

@ApiTags('Pipelines')
@ApiBearerAuth()
@Controller('pipelines')
export class PipelineController {
  constructor(
    private readonly pipelineService: PipelineService,
    private readonly pipelineGraphService: PipelineGraphService,
  ) {}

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

  @Get(':pipelineId/graph')
  @RequirePermission({
    permission: Permission.PIPELINE_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'pipeline',
    paramKey: 'pipelineId',
  })
  async getGraph(
    @Param('pipelineId') pipelineId: string,
    @Query(new ZodValidationPipe(getPipelineGraphQuerySchema)) query: GetPipelineGraphQueryInput,
  ) {
    return this.pipelineGraphService.getGraph(pipelineId, query.versionId);
  }

  @Put(':pipelineId/graph')
  @RequirePermission({
    permission: Permission.PIPELINE_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'pipeline',
    paramKey: 'pipelineId',
  })
  async saveGraph(
    @Param('pipelineId') pipelineId: string,
    @Body(new ZodValidationPipe(savePipelineGraphBodySchema)) body: SavePipelineGraphBodyInput,
    @Req() req: RequestWithContext,
  ) {
    return this.pipelineGraphService.saveGraph(pipelineId, body, {
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Patch(':pipelineId/layout')
  @RequirePermission({
    permission: Permission.PIPELINE_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'pipeline',
    paramKey: 'pipelineId',
  })
  async updateLayout(
    @Param('pipelineId') pipelineId: string,
    @Body(new ZodValidationPipe(updatePipelineLayoutBodySchema))
    body: UpdatePipelineLayoutBodyInput,
  ) {
    return this.pipelineGraphService.updateLayout(pipelineId, body);
  }

  @Get(':pipelineId/versions')
  @RequirePermission({
    permission: Permission.PIPELINE_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'pipeline',
    paramKey: 'pipelineId',
  })
  async listVersions(
    @Param('pipelineId') pipelineId: string,
    @Query(new ZodValidationPipe(listPipelineVersionsQuerySchema))
    query: ListPipelineVersionsQueryInput,
  ) {
    return this.pipelineGraphService.listVersions(pipelineId, query);
  }

  @Post(':pipelineId/versions/:versionId/restore')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission({
    permission: Permission.PIPELINE_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'pipeline',
    paramKey: 'pipelineId',
  })
  async restoreVersion(
    @Param('pipelineId') pipelineId: string,
    @Param('versionId') versionId: string,
    @Body(new ZodValidationPipe(restorePipelineVersionBodySchema))
    body: RestorePipelineVersionBodyInput,
    @Req() req: RequestWithContext,
  ) {
    return this.pipelineGraphService.restoreVersion(pipelineId, versionId, body, {
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }
}
