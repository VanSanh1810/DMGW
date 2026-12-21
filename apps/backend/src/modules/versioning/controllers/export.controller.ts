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
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { type Response } from 'express';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { Idempotent } from '../../../core/infrastructure/idempotency/idempotency.module';
import { RequirePermission } from '../../../core/security/security.decorators';
import {
  type CreateExportBodyInput,
  type ListExportsQueryInput,
  createExportBodySchema,
  listExportsQuerySchema,
} from '../dto/export.dto';
import { ExportService } from '../services/export.service';

@ApiTags('Export & Delivery')
@ApiBearerAuth()
@Controller()
export class ExportController {
  constructor(private readonly exportService: ExportService) {}

  @Post('datasets/:datasetId/exports')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission({
    permission: Permission.EXPORT_CREATE,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  @Idempotent({ required: false })
  async createExport(
    @Param('datasetId') datasetId: string,
    @Body(new ZodValidationPipe(createExportBodySchema)) body: CreateExportBodyInput,
    @Req() req: RequestWithContext,
  ) {
    const accepted = await this.exportService.createExport({
      datasetId,
      body,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
      idempotencyRecordId: req.idempotencyRecordId,
    });
    if (req.idempotencyRecordId) {
      req.idempotencyFinalized = true;
    }
    return { data: accepted };
  }

  @Get('datasets/:datasetId/exports')
  @RequirePermission({
    permission: Permission.EXPORT_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  async listExports(
    @Param('datasetId') datasetId: string,
    @Query(new ZodValidationPipe(listExportsQuerySchema)) query: ListExportsQueryInput,
  ) {
    return this.exportService.listExports(datasetId, query);
  }

  @Get('exports/:deliveryId')
  @RequirePermission({
    permission: Permission.EXPORT_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'delivery',
    paramKey: 'deliveryId',
  })
  async getDeliveryDetail(@Param('deliveryId') deliveryId: string) {
    const data = await this.exportService.getDeliveryDetail(deliveryId);
    return { data };
  }

  @Get('exports/:deliveryId/download')
  @RequirePermission({
    permission: Permission.EXPORT_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'delivery',
    paramKey: 'deliveryId',
  })
  async downloadDelivery(
    @Param('deliveryId') deliveryId: string,
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { stream, delivery, artifact, safeFileName, contentType } =
      await this.exportService.prepareDownload({
        deliveryId,
        actorId: req.actor!.userId,
        correlationId: req.correlationId,
      });

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    res.setHeader('Content-Length', artifact.fileSizeBytes);
    res.setHeader('X-DMGW-Delivery-Id', delivery.id);
    res.setHeader('X-DMGW-Dataset-Version-Id', delivery.datasetVersionId);
    res.setHeader('X-DMGW-File-Checksum', artifact.fileChecksum);
    res.setHeader('X-DMGW-Record-Count', String(artifact.recordCount));

    return new StreamableFile(stream);
  }
}
