import { type HealthResponseDto } from '@dmgw/shared';
import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { type Response } from 'express';
import { DatabaseService } from '../infrastructure/database/database.service';
import { DuckDbHttpfsService } from '../infrastructure/duckdb/duckdb.module';
import { RedisService } from '../infrastructure/redis/redis.module';
import { S3Service } from '../infrastructure/s3/s3.module';
import { Public } from '../security/security.decorators';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly s3: S3Service,
    private readonly duckdb: DuckDbHttpfsService,
  ) {}

  @Public()
  @Get()
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthResponseDto> {
    const [pgRes, redisRes, s3Res, duckRes] = await Promise.all([
      this.database.healthCheck(),
      this.redis.healthCheck(),
      this.s3.healthCheck(),
      this.duckdb.healthCheck(),
    ]);

    const allHealthy = pgRes.ok && redisRes.ok && s3Res.ok && duckRes.ok;
    if (!allHealthy) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return {
      status: allHealthy ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      services: {
        postgres: {
          status: pgRes.ok ? 'up' : 'down',
          latencyMs: pgRes.latencyMs,
          ...(pgRes.message ? { message: pgRes.message } : {}),
        },
        redis: {
          status: redisRes.ok ? 'up' : 'down',
          latencyMs: redisRes.latencyMs,
          ...(redisRes.message ? { message: redisRes.message } : {}),
        },
        minio: {
          status: s3Res.ok ? 'up' : 'down',
          latencyMs: s3Res.latencyMs,
          ...(s3Res.message ? { message: s3Res.message } : {}),
        },
        duckdb: {
          status: duckRes.ok ? 'up' : 'down',
          latencyMs: duckRes.latencyMs,
          ...(duckRes.message ? { message: duckRes.message } : {}),
        },
      },
    };
  }
}
