import {
  INTAKE_PROCESS_BATCH_JOB,
  type IntakeJobPayload,
  QueueName,
  RECONCILIATION_RUN_JOB,
  type ReconciliationJobPayload,
} from '@dmgw/shared';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { type Job } from 'bullmq';
import { JsonLoggerService } from '../core/common/json-logger.service';
import { getEnv } from '../core/config/env';
import { DuckDbEphemeralFactory } from '../core/infrastructure/duckdb/duckdb.module';
import { RedisService } from '../core/infrastructure/redis/redis.module';
import { IntakeWorkerService } from '../modules/intake/services/intake-worker.service';
import { ReconciliationWorkerService } from '../modules/reconciliation/services/reconciliation-worker.service';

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
    return { status: 'UNHANDLED_JOB_TYPE', name: job.name };
  }
}

@Processor(QueueName.TRANSFORM_EXEC, { concurrency: 2 })
export class TransformExecProcessor extends WorkerHost {
  constructor(private readonly logger: JsonLoggerService) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    this.logger.log(
      JSON.stringify({ queue: QueueName.TRANSFORM_EXEC, jobId: job.id, name: job.name }),
      'TransformExecProcessor',
    );
    return { status: 'SANDBOX_DEFERRED_TO_PHASE_6', name: job.name };
  }
}

@Processor(QueueName.MAINTENANCE, { concurrency: 1 })
export class MaintenanceProcessor extends WorkerHost {
  constructor(private readonly logger: JsonLoggerService) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    this.logger.log(
      JSON.stringify({ queue: QueueName.MAINTENANCE, jobId: job.id, name: job.name }),
      'MaintenanceProcessor',
    );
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
    private readonly logger: JsonLoggerService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.beat();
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
