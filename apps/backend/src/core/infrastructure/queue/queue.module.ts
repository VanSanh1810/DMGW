import { QueueName } from '@dmgw/shared';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Global, Injectable, Module } from '@nestjs/common';
import { type JobsOptions, Queue } from 'bullmq';
import { getEnv } from '../../config/env';

export function buildBullMqConnectionOptions() {
  const env = getEnv();
  return {
    connection: {
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
      password: env.REDIS_PASSWORD || undefined,
      maxRetriesPerRequest: null,
    },
    defaultJobOptions: {
      removeOnComplete: { age: 24 * 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600, count: 1000 }, // HLD-5C: keep failed jobs max 7d / 1000
    },
  };
}

@Injectable()
export class QueueProducerService {
  constructor(
    @InjectQueue(QueueName.DATA_HEAVY) readonly dataHeavyQueue: Queue,
    @InjectQueue(QueueName.TRANSFORM_EXEC) readonly transformExecQueue: Queue,
    @InjectQueue(QueueName.MAINTENANCE) readonly maintenanceQueue: Queue,
  ) {}

  async enqueueDataHeavy<T>(name: string, data: T, opts?: JobsOptions): Promise<string> {
    const job = await this.dataHeavyQueue.add(name, data, opts);
    return job.id ?? '';
  }

  async enqueueTransformExec<T>(name: string, data: T, opts?: JobsOptions): Promise<string> {
    const job = await this.transformExecQueue.add(name, data, opts);
    return job.id ?? '';
  }

  async enqueueMaintenance<T>(name: string, data: T, opts?: JobsOptions): Promise<string> {
    const job = await this.maintenanceQueue.add(name, data, opts);
    return job.id ?? '';
  }
}

/**
 * Imported by API Process (main.api.ts) to enqueue jobs WITHOUT starting any BullMQ Consumers.
 */
@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      useFactory: () => buildBullMqConnectionOptions(),
    }),
    BullModule.registerQueue(
      { name: QueueName.DATA_HEAVY },
      { name: QueueName.TRANSFORM_EXEC },
      { name: QueueName.MAINTENANCE },
    ),
  ],
  providers: [QueueProducerService],
  exports: [BullModule, QueueProducerService],
})
export class QueueProducerModule {}
