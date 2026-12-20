import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { JsonLoggerService } from './core/common/json-logger.service';
import { getEnv } from './core/config/env';
import { WorkerAppModule } from './worker.module';

async function bootstrap(): Promise<void> {
  // Fail-fast env validation before Worker boots
  const env = getEnv();
  const logger = new JsonLoggerService();

  const app = await NestFactory.createApplicationContext(WorkerAppModule, { logger });
  app.enableShutdownHooks();

  logger.log(
    `DMGW Worker started (no HTTP port). Heartbeat Redis key: ${env.WORKER_HEALTH_KEY}`,
    'MainWorker',
  );

  const shutdown = async (signal: string) => {
    logger.log(`Received ${signal}, shutting down Worker gracefully...`, 'MainWorker');
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('Fatal error starting DMGW Worker:', err);
  process.exit(1);
});
