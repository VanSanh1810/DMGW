import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { JsonLoggerService } from './core/common/json-logger.service';
import { getEnv } from './core/config/env';

async function bootstrap(): Promise<void> {
  // Fail-fast env validation before NestJS boots
  const env = getEnv();
  const logger = new JsonLoggerService();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger });
  app.set('trust proxy', 1);
  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());
  app.enableCors({
    origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Correlation-Id'],
    exposedHeaders: ['X-Correlation-Id'],
  });
  app.enableShutdownHooks();

  const swaggerConfig = new DocumentBuilder()
    .setTitle('DMGW API')
    .setDescription('Data Migration & Governance Workspace REST API v1.0')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  await app.listen(env.API_PORT);
  logger.log(`DMGW API listening on http://localhost:${env.API_PORT}/api/v1`, 'MainApi');
}

bootstrap().catch((err) => {
  console.error('Fatal error starting DMGW API:', err);
  process.exit(1);
});
