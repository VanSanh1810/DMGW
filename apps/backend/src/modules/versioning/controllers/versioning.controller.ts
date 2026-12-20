import { Permission, RbacScope } from '@dmgw/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { RequirePermission } from '../../../core/security/security.decorators';
import {
  type ListVersionsQueryInput,
  type QueryVersionRowsBodyInput,
  listVersionsQuerySchema,
  queryVersionRowsBodySchema,
} from '../dto/versioning.dto';
import { VersioningService } from '../services/versioning.service';

@ApiTags('Versioning')
@ApiBearerAuth()
@Controller()
export class VersioningController {
  constructor(private readonly versioningService: VersioningService) {}

  @Get('datasets/:datasetId/versions')
  @RequirePermission({
    permission: Permission.VERSION_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  async listVersions(
    @Param('datasetId') datasetId: string,
    @Query(new ZodValidationPipe(listVersionsQuerySchema)) query: ListVersionsQueryInput,
  ) {
    return this.versioningService.listVersions(datasetId, query);
  }

  @Get('versions/:versionId')
  @RequirePermission({
    permission: Permission.VERSION_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'datasetVersion',
    paramKey: 'versionId',
  })
  async getVersionDetail(@Param('versionId') versionId: string) {
    const data = await this.versioningService.getVersionDetail(versionId);
    return { data };
  }

  @Get('versions/:versionId/changes')
  @RequirePermission({
    permission: Permission.VERSION_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'datasetVersion',
    paramKey: 'versionId',
  })
  async getVersionChanges(@Param('versionId') versionId: string) {
    const data = await this.versioningService.getVersionChanges(versionId);
    return { data };
  }

  @Post('versions/:versionId/rows/query')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.VERSION_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'datasetVersion',
    paramKey: 'versionId',
  })
  async queryVersionRows(
    @Param('versionId') versionId: string,
    @Body(new ZodValidationPipe(queryVersionRowsBodySchema)) body: QueryVersionRowsBodyInput,
  ) {
    return this.versioningService.queryVersionRows(versionId, body);
  }
}
