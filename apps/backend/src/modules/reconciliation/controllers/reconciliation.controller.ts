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
import { type z } from 'zod';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { Idempotent } from '../../../core/infrastructure/idempotency/idempotency.module';
import { RequirePermission } from '../../../core/security/security.decorators';
import {
  listConflictsQuerySchema,
  listReconciliationsQuerySchema,
  queryReconciliationItemsBodySchema,
  resolveConflictsBodySchema,
} from '../dto/reconciliation.dto';
import { ReconciliationService } from '../services/reconciliation.service';

@ApiTags('Reconciliation')
@ApiBearerAuth()
@Controller()
export class ReconciliationController {
  constructor(private readonly reconciliationService: ReconciliationService) {}

  @Post('imports/:batchId/reconciliations')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission({
    permission: Permission.RECONCILIATION_RUN,
    scope: RbacScope.PROJECT,
    resourceType: 'dataBatch',
    paramKey: 'batchId',
  })
  @Idempotent({ required: false })
  async triggerReconciliation(
    @Param('batchId') batchId: string,
    @Req() req: RequestWithContext,
  ) {
    const result = await this.reconciliationService.triggerReconciliation({
      batchId,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
      idempotencyRecordId: req.idempotencyRecordId,
    });
    if (req.idempotencyRecordId) {
      req.idempotencyFinalized = true;
    }
    return result;
  }

  @Get('imports/:batchId/reconciliations')
  @RequirePermission({
    permission: Permission.RECONCILIATION_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataBatch',
    paramKey: 'batchId',
  })
  async listByBatch(
    @Param('batchId') batchId: string,
    @Query(new ZodValidationPipe(listReconciliationsQuerySchema))
    query: z.infer<typeof listReconciliationsQuerySchema>,
  ) {
    const { items, total } = await this.reconciliationService.listByBatch(batchId, query);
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

  @Get('datasets/:datasetId/reconciliations')
  @RequirePermission({
    permission: Permission.RECONCILIATION_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'dataset',
    paramKey: 'datasetId',
  })
  async listByDataset(
    @Param('datasetId') datasetId: string,
    @Query(new ZodValidationPipe(listReconciliationsQuerySchema))
    query: z.infer<typeof listReconciliationsQuerySchema>,
  ) {
    const { items, total } = await this.reconciliationService.listByDataset(datasetId, query);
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

  @Get('reconciliations/:reconciliationId')
  @RequirePermission({
    permission: Permission.RECONCILIATION_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'reconciliation',
    paramKey: 'reconciliationId',
  })
  async getById(@Param('reconciliationId') reconciliationId: string) {
    return this.reconciliationService.getById(reconciliationId);
  }

  @Post('reconciliations/:reconciliationId/items/query')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.RECONCILIATION_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'reconciliation',
    paramKey: 'reconciliationId',
  })
  async queryItems(
    @Param('reconciliationId') reconciliationId: string,
    @Body(new ZodValidationPipe(queryReconciliationItemsBodySchema))
    body: z.infer<typeof queryReconciliationItemsBodySchema>,
  ) {
    return this.reconciliationService.queryItems(reconciliationId, body);
  }

  @Get('reconciliations/:reconciliationId/conflicts')
  @RequirePermission({
    permission: Permission.RECONCILIATION_READ,
    scope: RbacScope.PROJECT,
    resourceType: 'reconciliation',
    paramKey: 'reconciliationId',
  })
  async listConflicts(
    @Param('reconciliationId') reconciliationId: string,
    @Query(new ZodValidationPipe(listConflictsQuerySchema))
    query: z.infer<typeof listConflictsQuerySchema>,
  ) {
    const { items, total } = await this.reconciliationService.listConflicts(
      reconciliationId,
      query,
    );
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

  @Post('reconciliations/:reconciliationId/resolve-conflicts')
  @HttpCode(HttpStatus.OK)
  @RequirePermission({
    permission: Permission.CONFLICT_RESOLVE,
    scope: RbacScope.PROJECT,
    resourceType: 'reconciliation',
    paramKey: 'reconciliationId',
  })
  async resolveConflicts(
    @Param('reconciliationId') reconciliationId: string,
    @Body(new ZodValidationPipe(resolveConflictsBodySchema))
    body: z.infer<typeof resolveConflictsBodySchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.reconciliationService.resolveConflicts({
      reconciliationId,
      resolutions: body.resolutions,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }
}
