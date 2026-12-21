import {
  ARTIFACT_CLEANUP_SWEEP_JOB,
  CR_APPLY_JOB,
  CS_APPLY_JOB,
  CS_VALIDATE_JOB,
  type CrApplyJobPayload,
  type CsApplyJobPayload,
  type CsValidateJobPayload,
  EXPORT_DELIVERY_JOB,
  type ExportDeliveryJobPayload,
  IDEMPOTENCY_CLEANUP_JOB,
  INTAKE_PROCESS_BATCH_JOB,
  type IntakeJobPayload,
  QueueName,
  RECONCILIATION_RUN_JOB,
  RETENTION_CLEANUP_JOB,
  type ReconciliationJobPayload,
  SANDBOX_REAPER_JOB,
  TRANSFORM_RUN_JOB,
  type TransformRunJobPayload,
  WORKER_TEMP_SWEEP_JOB,
  ZOMBIE_LOCK_RESCUE_JOB,
} from '@dmgw/shared';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { type Job, type Queue } from 'bullmq';
import { JsonLoggerService } from '../core/common/json-logger.service';
import { getEnv } from '../core/config/env';
import { DuckDbEphemeralFactory } from '../core/infrastructure/duckdb/duckdb.module';
import { IdempotencyService } from '../core/infrastructure/idempotency/idempotency.module';
import { RedisService } from '../core/infrastructure/redis/redis.module';
import { ArtifactCleanupService } from '../core/infrastructure/s3/artifact-cleanup.service';
import { ChangeManagementWorkerService } from '../modules/change-management/services/change-management-worker.service';
import { ZombieLockRescueService } from '../modules/change-management/services/zombie-lock-rescue.service';
import { IntakeWorkerService } from '../modules/intake/services/intake-worker.service';
import { PipelineWorkerService } from '../modules/pipeline/services/pipeline-worker.service';
import { SandboxReaperService } from '../modules/pipeline/services/sandbox-reaper.service';
import { WorkerTempSweeperService } from '../modules/pipeline/services/worker-temp-sweeper.service';
import { ReconciliationWorkerService } from '../modules/reconciliation/services/reconciliation-worker.service';
import { ExportWorkerService } from '../modules/versioning/services/export-worker.service';
import { RetentionCleanupService } from './retention-cleanup.service';

@Processor(QueueName.DATA_HEAVY, {
  concurrency: 2,
  settings: {
    backoffStrategy: (attemptsMade: number) => (attemptsMade === 1 ? 5_000 : 15_000),
  },
})
export class DataHeavyProcessor extends WorkerHost {
  constructor(
    private readonly duckdbFactory: DuckDbEphemeralFactory,
    private readonly intakeWorkerService: IntakeWorkerService,
    private readonly reconciliationWorkerService: ReconciliationWorkerService,
    private readonly changeManagementWorkerService: ChangeManagementWorkerService,
    private readonly exportWorkerService: ExportWorkerService,
    private readonly logger: JsonLoggerService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    this.logger.log(
      JSON.stringify({ queue: QueueName.DATA_HEAVY, jobId: job.id, name: job.name }),
      'DataHeavyProcessor',
    );
    if (job.name === 'health-ping') {
      return this.duckdbFactory.runWithEphemeralDb(String(job.id ?? 'ping'), async ({ conn }) => {
        const reader = await conn.runAndReadAll('SELECT 1 AS ok');
        return { ok: reader.getRowObjectsJson().length === 1 };
      });
    }
    if (job.name === INTAKE_PROCESS_BATCH_JOB) {
      const payload = job.data as IntakeJobPayload;
      const maxAttempts =
        typeof job.opts.attempts === 'number' && job.opts.attempts > 0 ? job.opts.attempts : 3;
      return this.intakeWorkerService.processBatch(payload, {
        jobId: String(job.id ?? payload.batchId),
        attemptsMade: job.attemptsMade,
        maxAttempts,
      });
    }
    if (job.name === RECONCILIATION_RUN_JOB) {
      const payload = job.data as ReconciliationJobPayload;
      const maxAttempts =
        typeof job.opts.attempts === 'number' && job.opts.attempts > 0 ? job.opts.attempts : 3;
      return this.reconciliationWorkerService.processReconciliation(payload, {
        jobId: String(job.id ?? payload.reconciliationId),
        attemptsMade: job.attemptsMade,
        maxAttempts,
      });
    }
    if (job.name === CS_VALIDATE_JOB) {
      const payload = job.data as CsValidateJobPayload;
      const maxAttempts =
        typeof job.opts.attempts === 'number' && job.opts.attempts > 0 ? job.opts.attempts : 3;
      return this.changeManagementWorkerService.processChangeSetValidation(payload, {
        jobId: String(job.id ?? payload.changeSetId),
        attemptsMade: job.attemptsMade,
        maxAttempts,
      });
    }
    if (job.name === CR_APPLY_JOB) {
      const payload = job.data as CrApplyJobPayload;
      return this.changeManagementWorkerService.processChangeRequestApply(payload, {
        jobId: String(job.id ?? payload.commitId),
      });
    }
    if (job.name === CS_APPLY_JOB) {
      const payload = job.data as CsApplyJobPayload;
      return this.changeManagementWorkerService.processChangeSetApply(payload, {
        jobId: String(job.id ?? payload.commitId),
      });
    }
    if (job.name === EXPORT_DELIVERY_JOB) {
      const payload = job.data as ExportDeliveryJobPayload;
      const maxAttempts =
        typeof job.opts.attempts === 'number' && job.opts.attempts > 0 ? job.opts.attempts : 3;
      return this.exportWorkerService.processExport(payload, {
        jobId: String(job.id ?? payload.deliveryId),
        attemptsMade: job.attemptsMade,
        maxAttempts,
      });
    }
    return { status: 'UNHANDLED_JOB_TYPE', name: job.name };
  }
}

@Processor(QueueName.TRANSFORM_EXEC, { concurrency: 2 })
export class TransformExecProcessor extends WorkerHost {
  constructor(
    private readonly pipelineWorkerService: PipelineWorkerService,
    private readonly logger: JsonLoggerService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    this.logger.log(
      JSON.stringify({ queue: QueueName.TRANSFORM_EXEC, jobId: job.id, name: job.name }),
      'TransformExecProcessor',
    );
    if (job.name === TRANSFORM_RUN_JOB) {
      const payload = job.data as TransformRunJobPayload;
      const maxAttempts =
        typeof job.opts.attempts === 'number' && job.opts.attempts > 0 ? job.opts.attempts : 2;
      return this.pipelineWorkerService.processTransformationRun(payload, {
        jobId: String(job.id ?? payload.runId),
        attemptsMade: job.attemptsMade,
        maxAttempts,
      });
    }
    return { status: 'UNHANDLED_JOB_TYPE', name: job.name };
  }
}

@Processor(QueueName.MAINTENANCE, { concurrency: 1 })
export class MaintenanceProcessor extends WorkerHost {
  constructor(
    private readonly zombieLockRescueService: ZombieLockRescueService,
    private readonly artifactCleanupService: ArtifactCleanupService,
    private readonly idempotencyService: IdempotencyService,
    private readonly sandboxReaperService: SandboxReaperService,
    private readonly workerTempSweeperService: WorkerTempSweeperService,
    private readonly retentionCleanupService: RetentionCleanupService,
    private readonly logger: JsonLoggerService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    this.logger.log(
      JSON.stringify({ queue: QueueName.MAINTENANCE, jobId: job.id, name: job.name }),
      'MaintenanceProcessor',
    );
    if (job.name === ZOMBIE_LOCK_RESCUE_JOB) {
      return this.zombieLockRescueService.rescueExpiredLocks();
    }
    if (job.name === ARTIFACT_CLEANUP_SWEEP_JOB) {
      return this.artifactCleanupService.sweepPendingCleanups();
    }
    if (job.name === IDEMPOTENCY_CLEANUP_JOB) {
      return { cleanedCount: await this.idempotencyService.cleanupExpiredKeys() };
    }
    if (job.name === SANDBOX_REAPER_JOB) {
      return this.sandboxReaperService.reapExpiredContainers();
    }
    if (job.name === WORKER_TEMP_SWEEP_JOB) {
      return this.workerTempSweeperService.sweepOrphanedTempDirs();
    }
    if (job.name === RETENTION_CLEANUP_JOB) {
      return this.retentionCleanupService.runRetentionCleanup();
    }
    return { status: 'OK', name: job.name };
  }
}

/**
 * Publishes worker process heartbeat to Redis so operators can verify Worker health without an HTTP port.
 */
@Injectable()
export class WorkerHeartbeatService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly redis: RedisService,
    @InjectQueue(QueueName.MAINTENANCE)
    private readonly maintenanceQueue: Queue,
    private readonly workerTempSweeperService: WorkerTempSweeperService,
    private readonly retentionCleanupService: RetentionCleanupService,
    private readonly logger: JsonLoggerService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.beat();
    void this.workerTempSweeperService.sweepOrphanedTempDirs().catch((err) => {
      this.logger.warn(
        JSON.stringify({
          event: 'STARTUP_TEMP_SWEEP_FAILED',
          message: err instanceof Error ? err.message : String(err),
        }),
        'WorkerHeartbeatService',
      );
    });
    await this.maintenanceQueue.upsertJobScheduler(
      'schedule:zombie-lock-rescue',
      { every: 60_000 },
      { name: ZOMBIE_LOCK_RESCUE_JOB, data: {} },
    );
    await this.maintenanceQueue.upsertJobScheduler(
      'schedule:artifact-cleanup-sweep',
      { every: 300_000 },
      { name: ARTIFACT_CLEANUP_SWEEP_JOB, data: {} },
    );
    await this.maintenanceQueue.upsertJobScheduler(
      'schedule:idempotency-cleanup',
      { every: 3_600_000 },
      { name: IDEMPOTENCY_CLEANUP_JOB, data: {} },
    );
    await this.maintenanceQueue.upsertJobScheduler(
      'schedule:sandbox-reaper',
      { every: 300_000 },
      { name: SANDBOX_REAPER_JOB, data: {} },
    );
    await this.maintenanceQueue.upsertJobScheduler(
      'schedule:worker-temp-sweep',
      { every: 900_000 },
      { name: WORKER_TEMP_SWEEP_JOB, data: {} },
    );
    await this.maintenanceQueue.upsertJobScheduler(
      'schedule:retention-cleanup',
      { every: 86_400_000 },
      { name: RETENTION_CLEANUP_JOB, data: {} },
    );
    this.timer = setInterval(() => {
      void this.beat();
    }, 10_000);
  }

  async beat(): Promise<void> {
    const env = getEnv();
    const payload = JSON.stringify({
      status: 'running',
      pid: process.pid,
      queues: [QueueName.DATA_HEAVY, QueueName.TRANSFORM_EXEC, QueueName.MAINTENANCE],
      timestamp: new Date().toISOString(),
    });
    await this.redis.client.set(env.WORKER_HEALTH_KEY, payload, 'EX', 30);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.logger.log('Worker heartbeat stopped.', 'WorkerHeartbeatService');
  }
}
