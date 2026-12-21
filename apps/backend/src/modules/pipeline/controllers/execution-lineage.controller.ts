import { Permission, RbacScope } from '@dmgw/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { RequirePermission } from '../../../core/security/security.decorators';
import {
  type ExpandLineageBodyInput,
  type ListExecutionsQueryInput,
  type ListTransformerExecutionsQueryInput,
  expandLineageBodySchema,
  listExecutionsQuerySchema,
  listTransformerExecutionsQuerySchema,
} from '../dto/pipeline-dag-lineage.dto';
import { ExecutionLineageService } from '../services/execution-lineage.service';

@ApiTags('Executions & Lineage')
@ApiBearerAuth()
@Controller()
export class ExecutionLineageController {
  constructor(private readonly executionLineageService: ExecutionLineageService) {}

  @Get('transformers/:nodeId/executions')
  @RequirePermission({
    permission: Permission.VERSION_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'transformerNode',
    paramKey: 'nodeId',
  })
  async listTransformerExecutions(
    @Param('nodeId') nodeId: string,
    @Query(new ZodValidationPipe(listTransformerExecutionsQuerySchema))
    query: ListTransformerExecutionsQueryInput,
  ) {
    return this.executionLineageService.listTransformerExecutions(nodeId, query);
  }

  @Get('executions')
  @RequirePermission({
    permission: Permission.VERSION_READ,
    scope: RbacScope.PROJECT,
    bodyOrQueryKey: 'projectId',
  })
  async listExecutions(
    @Query(new ZodValidationPipe(listExecutionsQuerySchema)) query: ListExecutionsQueryInput,
  ) {
    return this.executionLineageService.listExecutions(query);
  }

  @Get('executions/:executionId')
  @RequirePermission({
    permission: Permission.VERSION_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'execution',
    paramKey: 'executionId',
  })
  async getExecutionById(@Param('executionId') executionId: string) {
    return this.executionLineageService.getExecutionById(executionId);
  }

  @Get('data-nodes/:nodeId/versions/:versionId/lineage')
  @RequirePermission({
    permission: Permission.LINEAGE_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataNode',
    paramKey: 'nodeId',
  })
  async getDataNodeVersionLineage(
    @Param('nodeId') nodeId: string,
    @Param('versionId') versionId: string,
  ) {
    return this.executionLineageService.getDataNodeVersionLineage(nodeId, versionId);
  }

  @Get('versions/:versionId/lineage')
  @RequirePermission({
    permission: Permission.LINEAGE_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'datasetVersion',
    paramKey: 'versionId',
  })
  async getVersionLineage(@Param('versionId') versionId: string) {
    return this.executionLineageService.getVersionLineage(versionId);
  }

  @Post('lineage/expand')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.LINEAGE_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'datasetVersion',
    bodyOrQueryKey: 'datasetVersionId',
  })
  async expandLineage(
    @Body(new ZodValidationPipe(expandLineageBodySchema)) body: ExpandLineageBodyInput,
  ) {
    return this.executionLineageService.expandLineage(body);
  }
}
