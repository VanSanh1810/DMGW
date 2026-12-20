import { Permission, RbacScope } from '@dmgw/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
  type CreateTransformationVersionBodyInput,
  type ListTransformationVersionsQueryInput,
  createTransformationVersionBodySchema,
  listTransformationVersionsQuerySchema,
} from '../dto/pipeline.dto';
import { PipelineService } from '../services/pipeline.service';

@ApiTags('Transformations')
@ApiBearerAuth()
@Controller('transformers')
export class TransformationController {
  constructor(private readonly pipelineService: PipelineService) {}

  @Get(':nodeId/versions')
  @RequirePermission({
    permission: Permission.TRANSFORM_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'transformerNode',
    paramKey: 'nodeId',
  })
  async listVersions(
    @Param('nodeId') nodeId: string,
    @Query(new ZodValidationPipe(listTransformationVersionsQuerySchema))
    query: ListTransformationVersionsQueryInput,
  ) {
    return this.pipelineService.listTransformationVersions(nodeId, query);
  }

  @Get(':nodeId/versions/:versionId')
  @RequirePermission({
    permission: Permission.TRANSFORM_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'transformerNode',
    paramKey: 'nodeId',
  })
  async getVersionById(
    @Param('nodeId') nodeId: string,
    @Param('versionId') versionId: string,
  ) {
    return this.pipelineService.getTransformationVersionById(nodeId, versionId);
  }

  @Post(':nodeId/versions')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission({
    permission: Permission.TRANSFORM_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'transformerNode',
    paramKey: 'nodeId',
  })
  @Idempotent({ required: false })
  async createVersion(
    @Param('nodeId') nodeId: string,
    @Body(new ZodValidationPipe(createTransformationVersionBodySchema))
    body: CreateTransformationVersionBodyInput,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.pipelineService.createTransformationVersion(nodeId, body, {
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
