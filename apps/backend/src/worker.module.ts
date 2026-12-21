import { QueueName } from '@dmgw/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { JsonLoggerService } from './core/common/json-logger.service';
import { DatabaseModule } from './core/infrastructure/database/database.module';
import { DuckDbModule } from './core/infrastructure/duckdb/duckdb.module';
import { IdempotencyService } from './core/infrastructure/idempotency/idempotency.module';
import { buildBullMqConnectionOptions } from './core/infrastructure/queue/queue.module';
import { RedisModule } from './core/infrastructure/redis/redis.module';
import { S3Module } from './core/infrastructure/s3/s3.module';
import { SandboxModule } from './core/infrastructure/sandbox/sandbox.module';
import { AuditFacade } from './modules/audit/facades/audit.facade';
import { ChangeManagementFacade } from './modules/change-management/facades/change-management.facade';
import { ChangeManagementWorkerService } from './modules/change-management/services/change-management-worker.service';
import { ZombieLockRescueService } from './modules/change-management/services/zombie-lock-rescue.service';
import { ConfigFacade } from './modules/config/facades/config.facade';
import { DatasetFacade } from './modules/dataset/facades/dataset.facade';
import { IamFacade } from './modules/iam/facades/iam.facade';
import { IntakeFacade } from './modules/intake/facades/intake.facade';
import { IntakeWorkerService } from './modules/intake/services/intake-worker.service';
import { PipelineFacade } from './modules/pipeline/facades/pipeline.facade';
import { PipelineWorkerService } from './modules/pipeline/services/pipeline-worker.service';
import { SandboxReaperService } from './modules/pipeline/services/sandbox-reaper.service';
import { WorkerTempSweeperService } from './modules/pipeline/services/worker-temp-sweeper.service';
import { ReconciliationFacade } from './modules/reconciliation/facades/reconciliation.facade';
import { ReconciliationWorkerService } from './modules/reconciliation/services/reconciliation-worker.service';
import { VersioningFacade } from './modules/versioning/facades/versioning.facade';
import { ExportWorkerService } from './modules/versioning/services/export-worker.service';
import { WorkspaceFacade } from './modules/workspace/facades/workspace.facade';
import { RetentionCleanupService } from './worker/retention-cleanup.service';
import {
  DataHeavyProcessor,
  MaintenanceProcessor,
  TransformExecProcessor,
  WorkerHeartbeatService,
} from './worker/worker.processors';

/**
 * Worker Process root module (HLD-2C).
 * Loads BullMQ Consumers for all 3 queues + DuckDB ephemeral factory + DB/Redis/S3
 * + controller-free Domain Facades. Does NOT mount HTTP controllers or open any HTTP port.
 */
@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    S3Module,
    DuckDbModule,
    SandboxModule,
    BullModule.forRootAsync({
      useFactory: () => buildBullMqConnectionOptions(),
    }),
    BullModule.registerQueue(
      { name: QueueName.DATA_HEAVY },
      { name: QueueName.TRANSFORM_EXEC },
      { name: QueueName.MAINTENANCE },
    ),
  ],
  providers: [
    JsonLoggerService,
    IdempotencyService,
    AuditFacade,
    IamFacade,
    WorkspaceFacade,
    ConfigFacade,
    VersioningFacade,
    ExportWorkerService,
    DatasetFacade,
    IntakeFacade,
    IntakeWorkerService,
    PipelineFacade,
    PipelineWorkerService,
    SandboxReaperService,
    WorkerTempSweeperService,
    ChangeManagementFacade,
    ReconciliationFacade,
    ReconciliationWorkerService,
    ChangeManagementWorkerService,
    ZombieLockRescueService,
    RetentionCleanupService,
    DataHeavyProcessor,
    TransformExecProcessor,
    MaintenanceProcessor,
    WorkerHeartbeatService,
  ],
})
export class WorkerAppModule {}
