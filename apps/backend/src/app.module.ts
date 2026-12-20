import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { CorrelationIdMiddleware } from './core/common/correlation-id.middleware';
import { HttpExceptionFilter } from './core/common/http-exception.filter';
import { JsonLoggerService } from './core/common/json-logger.service';
import { TransformInterceptor } from './core/common/transform.interceptor';
import { HealthController } from './core/health/health.controller';
import { DatabaseModule } from './core/infrastructure/database/database.module';
import { DuckDbModule } from './core/infrastructure/duckdb/duckdb.module';
import { IdempotencyModule } from './core/infrastructure/idempotency/idempotency.module';
import { QueueProducerModule } from './core/infrastructure/queue/queue.module';
import { RedisModule } from './core/infrastructure/redis/redis.module';
import { S3Module } from './core/infrastructure/s3/s3.module';
import { SecurityModule } from './core/security/security.module';
import { AuditModule } from './modules/audit/audit.module';
import { ChangeManagementModule } from './modules/change-management/change-management.module';
import { ConfigModule } from './modules/config/config.module';
import { DatasetModule } from './modules/dataset/dataset.module';
import { IamModule } from './modules/iam/iam.module';
import { IntakeModule } from './modules/intake/intake.module';
import { PipelineModule } from './modules/pipeline/pipeline.module';
import { ReconciliationModule } from './modules/reconciliation/reconciliation.module';
import { VersioningModule } from './modules/versioning/versioning.module';
import { WorkspaceModule } from './modules/workspace/workspace.module';

/**
 * API Process root module (HLD-2C).
 * Loads HTTP Controllers, Auth/RBAC Guards, Global Filters/Interceptors, BullMQ Producers (NO Consumers),
 * DuckDB httpfs reader, and all 10 Domain Modules.
 */
@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    S3Module,
    DuckDbModule,
    QueueProducerModule,
    IdempotencyModule,
    SecurityModule,
    // 10 Domain Modules
    AuditModule,
    IamModule,
    WorkspaceModule,
    ConfigModule,
    DatasetModule,
    IntakeModule,
    ReconciliationModule,
    ChangeManagementModule,
    VersioningModule,
    PipelineModule,
  ],
  controllers: [HealthController],
  providers: [
    JsonLoggerService,
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }
}
