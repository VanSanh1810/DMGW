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
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { type z } from 'zod';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { Idempotent } from '../../../core/infrastructure/idempotency/idempotency.module';
import { RequirePermission } from '../../../core/security/security.decorators';
import {
  createDatasetSchemaSchema,
  createValidationRuleSchema,
  createValidationRuleVersionSchema,
  updateDatasetSchemaSchema,
  updateValidationRuleSchema,
} from '../dto/dataset.dto';
import { SchemasService } from '../services/schemas.service';

@ApiTags('Schemas & Validation Rules')
@ApiBearerAuth()
@Controller('datasets/:datasetId')
export class SchemasController {
  constructor(private readonly schemasService: SchemasService) {}

  @Get('validation-rules')
  @RequirePermission({
    permission: Permission.SCHEMA_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  async listValidationRules(@Param('datasetId') datasetId: string) {
    return this.schemasService.listValidationRules(datasetId);
  }

  @Post('validation-rules')
  @HttpCode(HttpStatus.CREATED)
  @Idempotent({ required: false })
  @RequirePermission({
    permission: Permission.SCHEMA_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  async createValidationRule(
    @Param('datasetId') datasetId: string,
    @Body(new ZodValidationPipe(createValidationRuleSchema))
    dto: z.infer<typeof createValidationRuleSchema>,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.schemasService.createValidationRule({
      datasetId,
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

  @Patch('validation-rules/:ruleId')
  @RequirePermission({
    permission: Permission.SCHEMA_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'validationRule',
    paramKey: 'ruleId',
  })
  async updateValidationRule(
    @Param('datasetId') datasetId: string,
    @Param('ruleId') ruleId: string,
    @Body(new ZodValidationPipe(updateValidationRuleSchema))
    dto: z.infer<typeof updateValidationRuleSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.schemasService.updateValidationRule({
      datasetId,
      ruleId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Post('validation-rules/:ruleId/versions')
  @HttpCode(HttpStatus.CREATED)
  @Idempotent({ required: false })
  @RequirePermission({
    permission: Permission.SCHEMA_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'validationRule',
    paramKey: 'ruleId',
  })
  async createValidationRuleVersion(
    @Param('datasetId') datasetId: string,
    @Param('ruleId') ruleId: string,
    @Body(new ZodValidationPipe(createValidationRuleVersionSchema))
    dto: z.infer<typeof createValidationRuleVersionSchema>,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.schemasService.createValidationRuleVersion({
      datasetId,
      ruleId,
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

  @Get('schemas')
  @RequirePermission({
    permission: Permission.SCHEMA_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  async listSchemas(@Param('datasetId') datasetId: string) {
    return this.schemasService.listSchemas(datasetId);
  }

  @Post('schemas')
  @HttpCode(HttpStatus.CREATED)
  @Idempotent({ required: false })
  @RequirePermission({
    permission: Permission.SCHEMA_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  async createSchema(
    @Param('datasetId') datasetId: string,
    @Body(new ZodValidationPipe(createDatasetSchemaSchema))
    dto: z.infer<typeof createDatasetSchemaSchema>,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.schemasService.createSchema({
      datasetId,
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

  @Get('schemas/:schemaVersionId')
  @RequirePermission({
    permission: Permission.SCHEMA_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'schemaVersion',
    paramKey: 'schemaVersionId',
  })
  async getSchema(
    @Param('datasetId') datasetId: string,
    @Param('schemaVersionId') schemaVersionId: string,
  ) {
    return this.schemasService.getSchema(datasetId, schemaVersionId);
  }

  @Patch('schemas/:schemaVersionId')
  @RequirePermission({
    permission: Permission.SCHEMA_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'schemaVersion',
    paramKey: 'schemaVersionId',
  })
  async updateSchema(
    @Param('datasetId') datasetId: string,
    @Param('schemaVersionId') schemaVersionId: string,
    @Body(new ZodValidationPipe(updateDatasetSchemaSchema))
    dto: z.infer<typeof updateDatasetSchemaSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.schemasService.updateSchema({
      datasetId,
      schemaVersionId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Post('schemas/:schemaVersionId/activate')
  @HttpCode(HttpStatus.OK)
  @Idempotent({ required: false })
  @RequirePermission({
    permission: Permission.SCHEMA_MANAGE,
    scope: RbacScope.PROJECT,
    resourceType: 'schemaVersion',
    paramKey: 'schemaVersionId',
  })
  async activateSchema(
    @Param('datasetId') datasetId: string,
    @Param('schemaVersionId') schemaVersionId: string,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.schemasService.activateSchema({
      datasetId,
      schemaVersionId,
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
