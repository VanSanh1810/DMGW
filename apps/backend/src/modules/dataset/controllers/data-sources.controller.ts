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
import { type z } from 'zod';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { Idempotent } from '../../../core/infrastructure/idempotency/idempotency.module';
import { RequirePermission } from '../../../core/security/security.decorators';
import {
  createDataSourceSchema,
  listDataSourcesQuerySchema,
  updateDataSourceSchema,
} from '../dto/dataset.dto';
import { DatasetsService } from '../services/datasets.service';

@ApiTags('Data Sources')
@ApiBearerAuth()
@Controller('data-sources')
export class DataSourcesController {
  constructor(private readonly datasetsService: DatasetsService) {}

  @Get()
  @RequirePermission({
    permission: Permission.DATA_SOURCE_READ,
    scope: RbacScope.PROJECT,
    bodyOrQueryKey: 'projectId',
  })
  async listDataSources(
    @Query(new ZodValidationPipe(listDataSourcesQuerySchema))
    query: z.infer<typeof listDataSourcesQuerySchema>,
  ) {
    const { items, total } = await this.datasetsService.listDataSources({
      projectId: query.projectId,
      status: query.status,
      page: query.page,
      limit: query.limit,
    });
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
  @Idempotent({ required: false })
  @RequirePermission({
    permission: Permission.DATA_SOURCE_MANAGE,
    scope: RbacScope.PROJECT,
    bodyOrQueryKey: 'projectId',
  })
  async createDataSource(
    @Body(new ZodValidationPipe(createDataSourceSchema))
    dto: z.infer<typeof createDataSourceSchema>,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.datasetsService.createDataSource({
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
      idempotencyRecordId: req.idempotencyRecordId,
    });
    if (req.idempotencyRecordId) {
      req.idempotencyFinalized = true;
    }
    return result;
  }

  @Patch(':dataSourceId')
  @RequirePermission({
    permission: Permission.DATA_SOURCE_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'dataSource',
    paramKey: 'dataSourceId',
  })
  async updateDataSource(
    @Param('dataSourceId') dataSourceId: string,
    @Body(new ZodValidationPipe(updateDataSourceSchema))
    dto: z.infer<typeof updateDataSourceSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.datasetsService.updateDataSource({
      dataSourceId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }
}
