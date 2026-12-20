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
  createDatasetSchema,
  listDatasetsQuerySchema,
  updateDatasetSchema,
} from '../dto/dataset.dto';
import { DatasetsService } from '../services/datasets.service';

@ApiTags('Datasets')
@ApiBearerAuth()
@Controller('datasets')
export class DatasetsController {
  constructor(private readonly datasetsService: DatasetsService) {}

  @Get()
  @RequirePermission({
    permission: Permission.DATASET_READ,
    scope: RbacScope.PROJECT,
    bodyOrQueryKey: 'projectId',
  })
  async listDatasets(
    @Query(new ZodValidationPipe(listDatasetsQuerySchema))
    query: z.infer<typeof listDatasetsQuerySchema>,
  ) {
    const { items, total } = await this.datasetsService.listDatasets({
      projectId: query.projectId,
      domainType: query.domainType,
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
    permission: Permission.DATASET_MANAGE,
    scope: RbacScope.PROJECT,
    bodyOrQueryKey: 'projectId',
  })
  async createDataset(
    @Body(new ZodValidationPipe(createDatasetSchema))
    dto: z.infer<typeof createDatasetSchema>,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.datasetsService.createDataset({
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

  @Get(':datasetId')
  @RequirePermission({
    permission: Permission.DATASET_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  async getDataset(@Param('datasetId') datasetId: string) {
    return this.datasetsService.getDataset(datasetId);
  }

  @Patch(':datasetId')
  @RequirePermission({
    permission: Permission.DATASET_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  async updateDataset(
    @Param('datasetId') datasetId: string,
    @Body(new ZodValidationPipe(updateDatasetSchema))
    dto: z.infer<typeof updateDatasetSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.datasetsService.updateDataset({
      datasetId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }
}
