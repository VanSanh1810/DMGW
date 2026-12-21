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
  type ExecuteTransformationBodyInput,
  executeTransformationBodySchema,
} from '../dto/pipeline-draft.dto';
import {
  type ExecTestTransformationBodyInput,
  type GetTransformationRunLogsQueryInput,
  type ListTransformationRunsQueryInput,
  execTestTransformationBodySchema,
  getTransformationRunLogsQuerySchema,
  listTransformationRunsQuerySchema,
} from '../dto/pipeline.dto';
import { TransformationRunService } from '../services/transformation-run.service';

@ApiTags('Transformation Runs')
@ApiBearerAuth()
@Controller()
export class TransformationRunController {
  constructor(private readonly transformationRunService: TransformationRunService) {}

  @Post('pipelines/:pipelineId/transformers/:nodeId/exec-test')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission({
    permission: Permission.TRANSFORM_EXECUTE,
    scope: RbacScope.PROJECT,
    resourceType: 'pipeline',
    paramKey: 'pipelineId',
  })
  @Idempotent({ required: true })
  async triggerExecTest(
    @Param('pipelineId') pipelineId: string,
    @Param('nodeId') nodeId: string,
    @Body(new ZodValidationPipe(execTestTransformationBodySchema))
    body: ExecTestTransformationBodyInput,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.transformationRunService.triggerExecTest(pipelineId, nodeId, body, {
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
      idempotencyRecordId: req.idempotencyRecordId,
    });
    if (req.idempotencyRecordId) {
      req.idempotencyFinalized = true;
    }
    return result;
  }

  @Post('pipelines/:pipelineId/transformers/:nodeId/execute')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission({
    permission: Permission.TRANSFORM_EXECUTE,
    scope: RbacScope.PROJECT,
    resourceType: 'pipeline',
    paramKey: 'pipelineId',
  })
  @Idempotent({ required: true })
  async triggerExecute(
    @Param('pipelineId') pipelineId: string,
    @Param('nodeId') nodeId: string,
    @Body(new ZodValidationPipe(executeTransformationBodySchema))
    body: ExecuteTransformationBodyInput,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.transformationRunService.triggerExecute(pipelineId, nodeId, body, {
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
      idempotencyRecordId: req.idempotencyRecordId,
    });
    if (req.idempotencyRecordId) {
      req.idempotencyFinalized = true;
    }
    return result;
  }

  @Get('transformers/:nodeId/runs')
  @RequirePermission({
    permission: Permission.TRANSFORM_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'transformerNode',
    paramKey: 'nodeId',
  })
  async listRunsByNode(
    @Param('nodeId') nodeId: string,
    @Query(new ZodValidationPipe(listTransformationRunsQuerySchema))
    query: ListTransformationRunsQueryInput,
  ) {
    return this.transformationRunService.listRunsByNode(nodeId, query);
  }

  @Get('runs/:runId')
  @RequirePermission({
    permission: Permission.TRANSFORM_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'transformationRun',
    paramKey: 'runId',
  })
  async getRunById(@Param('runId') runId: string) {
    return this.transformationRunService.getRunById(runId);
  }

  @Get('runs/:runId/logs')
  @RequirePermission({
    permission: Permission.TRANSFORM_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'transformationRun',
    paramKey: 'runId',
  })
  async getRunLogs(
    @Param('runId') runId: string,
    @Query(new ZodValidationPipe(getTransformationRunLogsQuerySchema))
    query: GetTransformationRunLogsQueryInput,
  ) {
    return this.transformationRunService.getRunLogs(runId, query);
  }

  @Get('runs/:runId/test-result')
  @RequirePermission({
    permission: Permission.TRANSFORM_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'transformationRun',
    paramKey: 'runId',
  })
  async getExecTestResult(@Param('runId') runId: string) {
    return this.transformationRunService.getExecTestResult(runId);
  }

  @Post('runs/:runId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.TRANSFORM_CANCEL,
    scope: RbacScope.PROJECT,
    resourceType: 'transformationRun',
    paramKey: 'runId',
  })
  async cancelRun(@Param('runId') runId: string, @Req() req: RequestWithContext) {
    return this.transformationRunService.cancelRun(runId, {
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }
}
