/**
 * Module ownership: config (3 tables — Database Design §2)
 * Owned tables:
 *   - system_configs
 *   - project_configs
 *   - runtime_images
 *
 * Exported Facade for reading effective system/project thresholds and runtime image allowlist.
 */
import { type RuntimeImageDto, type RuntimeImageStatus, SystemConfigKey } from '@dmgw/shared';
import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  projectConfigs,
  runtimeImages,
  systemConfigs,
} from '../../../core/infrastructure/database/schema/config.schema';
import { type IdempotencyTtlResolver } from '../../../core/infrastructure/idempotency/idempotency.module';

@Injectable()
export class ConfigFacade implements IdempotencyTtlResolver {
  constructor(private readonly database: DatabaseService) {}

  async getSystemConfigValue<T = unknown>(
    configKey: string,
    tx?: TransactionContext,
  ): Promise<T | undefined> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ configValue: systemConfigs.configValue })
      .from(systemConfigs)
      .where(eq(systemConfigs.configKey, configKey))
      .limit(1);
    return rows[0]?.configValue as T | undefined;
  }

  async getEffectiveProjectConfigValue<T = unknown>(
    projectId: string,
    configKey: string,
    tx?: TransactionContext,
  ): Promise<T | undefined> {
    const db = this.database.executor(tx);
    const [sysRows, projRows] = await Promise.all([
      db
        .select()
        .from(systemConfigs)
        .where(eq(systemConfigs.configKey, configKey))
        .limit(1),
      db
        .select()
        .from(projectConfigs)
        .where(and(eq(projectConfigs.projectId, projectId), eq(projectConfigs.configKey, configKey)))
        .limit(1),
    ]);

    const sys = sysRows[0];
    if (!sys) return undefined;
    if (sys.isOverridableByProject && projRows[0]) {
      return projRows[0].configValue as T;
    }
    return sys.configValue as T;
  }

  async getIdempotencyTtlHours(): Promise<number> {
    const val = await this.getSystemConfigValue<number>(SystemConfigKey.IDEMPOTENCY_TTL_HOURS);
    return typeof val === 'number' && val > 0 ? val : 24;
  }

  async getRuntimeImageById(
    imageId: string,
    tx?: TransactionContext,
  ): Promise<RuntimeImageDto | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(runtimeImages)
      .where(eq(runtimeImages.id, imageId))
      .limit(1);
    const row = rows[0];
    return row
      ? {
          id: row.id,
          imageTag: row.imageTag,
          pythonVersion: row.pythonVersion,
          allowedPackages: row.allowedPackages,
          status: row.status as RuntimeImageStatus,
          isDefault: row.isDefault,
          createdBy: row.createdBy,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
        }
      : null;
  }
}
