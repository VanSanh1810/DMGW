import { randomUUID } from 'crypto';
import { mkdirSync } from 'fs';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { type Response } from 'express';
import { diskStorage } from 'multer';
import { type z } from 'zod';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { RequirePermission } from '../../../core/security/security.decorators';
import { listImportsQuerySchema } from '../dto/intake.dto';
import { IntakeService } from '../services/intake.service';

const UPLOAD_TEMP_DIR = path.join(os.tmpdir(), 'dmgw-uploads');

@ApiTags('Data Intake')
@ApiBearerAuth()
@Controller()
export class IntakeController {
  constructor(private readonly intakeService: IntakeService) {}

  @Post('datasets/:datasetId/imports')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiConsumes('multipart/form-data')
  @RequirePermission({
    permission: Permission.INTAKE_UPLOAD,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          mkdirSync(UPLOAD_TEMP_DIR, { recursive: true });
          cb(null, UPLOAD_TEMP_DIR);
        },
        filename: (_req, file, cb) => {
          const ext = path.extname(file.originalname).toLowerCase();
          cb(null, `${randomUUID()}${ext}`);
        },
      }),
    }),
  )
  async uploadImport(
    @Param('datasetId') datasetId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() rawBody: unknown,
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      const rawHeader = req.headers['idempotency-key'];
      const idempotencyKey = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
      const endpoint = req.originalUrl.split('?')[0] ?? req.url;

      const result = await this.intakeService.uploadImport({
        datasetId,
        file,
        rawBody,
        idempotencyKey,
        actorId: req.actor!.userId,
        endpoint,
        correlationId: req.correlationId,
      });

      res.status(result.status);
      return result.body;
    } finally {
      if (file?.path) {
        await fs.rm(file.path, { force: true }).catch(() => undefined);
      }
    }
  }

  @Get('datasets/:datasetId/imports')
  @RequirePermission({
    permission: Permission.INTAKE_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  async listImports(
    @Param('datasetId') datasetId: string,
    @Query(new ZodValidationPipe(listImportsQuerySchema))
    query: z.infer<typeof listImportsQuerySchema>,
  ) {
    const { items, total } = await this.intakeService.listImports({
      datasetId,
      status: query.status,
      importMode: query.importMode,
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

  @Get('imports/:batchId')
  @RequirePermission({
    permission: Permission.INTAKE_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataBatch',
    paramKey: 'batchId',
  })
  async getImport(@Param('batchId') batchId: string) {
    return this.intakeService.getImport(batchId);
  }

  @Get('imports/:batchId/profiling')
  @RequirePermission({
    permission: Permission.INTAKE_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataBatch',
    paramKey: 'batchId',
  })
  async getProfiling(@Param('batchId') batchId: string) {
    const profile = await this.intakeService.getProfiling(batchId);
    return { data: profile };
  }

  @Get('imports/:batchId/error-report')
  @RequirePermission({
    permission: Permission.INTAKE_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataBatch',
    paramKey: 'batchId',
  })
  async getErrorReport(@Param('batchId') batchId: string): Promise<StreamableFile> {
    const { stream, filename } = await this.intakeService.getErrorReportStream(batchId);
    return new StreamableFile(stream, {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${filename}"`,
    });
  }
}
