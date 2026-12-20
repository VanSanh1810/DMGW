import { QueueName } from '@dmgw/shared';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { JsonLoggerService } from './core/common/json-logger.service';
import { DatabaseModule } from './core/infrastructure/database/database.module';
import { DuckDbModule } from './core/infrastructure/duckdb/duckdb.module';
import { buildBullMqConnectionOptions } from './core/infrastructure/queue/queue.module';
import { RedisModule } from './core/infrastructure/redis/redis.module';
import { S3Module } from './core/infrastructure/s3/s3.module';
import {
  DataHeavyProcessor,
  MaintenanceProcessor,
  TransformExecProcessor,
  WorkerHeartbeatService,
} from './worker/worker.processors';

/**
 * Worker Process root module (HLD-2C).
 * Loads BullMQ Consumers for all 3 queues + DuckDB ephemeral factory + DB/Redis/S3.
 * Does NOT mount HTTP controllers or open any HTTP port.
 */
@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    S3Module,
    DuckDbModule,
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
    DataHeavyProcessor,
    TransformExecProcessor,
    MaintenanceProcessor,
    WorkerHeartbeatService,
  ],
})
export class WorkerAppModule {}
