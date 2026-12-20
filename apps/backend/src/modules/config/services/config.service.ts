import {
  AuditActorType,
  type CreateRuntimeImageRequestDto,
  type EffectiveProjectConfigDto,
  ErrorCode,
  type PatchProjectConfigItemDto,
  type PatchSystemConfigItemDto,
  type RuntimeImageDto,
  RuntimeImageStatus,
  type SystemConfigDto,
  type UpdateRuntimeImageRequestDto,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  projectConfigs,
  runtimeImages,
  systemConfigs,
} from '../../../core/infrastructure/database/schema/config.schema';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';

@Injectable()
export class ConfigService {
  constructor(
    private readonly database: DatabaseService,
    private readonly auditFacade: AuditFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  async listSystemConfigs(): Promise<SystemConfigDto[]> {
    const rows = await this.database.db
      .select()
      .from(systemConfigs)
      .orderBy(asc(systemConfigs.configKey));
    return rows.map((r) => this.toSystemConfigDto(r));
  }

  async patchSystemConfigs(params: {
    items: PatchSystemConfigItemDto[];
    actorId: string;
    correlationId?: string;
  }): Promise<SystemConfigDto[]> {
    return this.database.withTransaction(async (tx) => {
      const beforeSnapshot: Record<string, unknown> = {};
      const afterSnapshot: Record<string, unknown> = {};
      const now = new Date();

      for (const item of params.items) {
        const rows = await tx.db
          .select()
          .from(systemConfigs)
          .where(eq(systemConfigs.configKey, item.configKey))
          .limit(1);
        const existing = rows[0];
        if (!existing) {
          throw new AppError(
            HttpStatus.NOT_FOUND,
            ErrorCode.RESOURCE_NOT_FOUND,
            `System config key '${item.configKey}' not found.`,
          );
        }

        const nextCeiling =
          item.maxCeilingValue !== undefined ? item.maxCeilingValue : existing.maxCeilingValue;
        const nextOverridable =
          item.isOverridableByProject !== undefined
            ? item.isOverridableByProject
            : existing.isOverridableByProject;

        if (
          typeof item.configValue === 'number' &&
          typeof nextCeiling === 'number' &&
          item.configValue > nextCeiling
        ) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.CONFIG_EXCEEDS_CEILING,
            `Config '${item.configKey}' value (${item.configValue}) cannot exceed maxCeilingValue (${nextCeiling}).`,
            {
              configKey: item.configKey,
              requestedValue: item.configValue,
              maxCeilingValue: nextCeiling,
            },
          );
        }

        beforeSnapshot[item.configKey] = {
          configValue: existing.configValue,
          maxCeilingValue: existing.maxCeilingValue,
          isOverridableByProject: existing.isOverridableByProject,
        };
        afterSnapshot[item.configKey] = {
          configValue: item.configValue,
          maxCeilingValue: nextCeiling,
          isOverridableByProject: nextOverridable,
        };

        await tx.db
          .update(systemConfigs)
          .set({
            configValue: item.configValue,
            maxCeilingValue: nextCeiling,
            isOverridableByProject: nextOverridable,
            updatedBy: params.actorId,
            updatedAt: now,
          })
          .where(eq(systemConfigs.id, existing.id));
      }

      await this.auditFacade.recordEvent(
        {
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'SYSTEM_CONFIG_UPDATED',
          resourceType: 'system_config',
          beforeValue: beforeSnapshot,
          afterValue: afterSnapshot,
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      const allRows = await tx.db
        .select()
        .from(systemConfigs)
        .orderBy(asc(systemConfigs.configKey));
      return allRows.map((r) => this.toSystemConfigDto(r));
    });
  }

  async getEffectiveProjectConfigs(projectId: string): Promise<EffectiveProjectConfigDto[]> {
    const [sysRows, projRows] = await Promise.all([
      this.database.db.select().from(systemConfigs).orderBy(asc(systemConfigs.configKey)),
      this.database.db
        .select()
        .from(projectConfigs)
        .where(eq(projectConfigs.projectId, projectId)),
    ]);

    const overrideByKey = new Map(projRows.map((p) => [p.configKey, p.configValue]));
    return sysRows.map((sys) => {
      const overrideVal = sys.isOverridableByProject
        ? (overrideByKey.get(sys.configKey) ?? null)
        : null;
      return {
        configKey: sys.configKey,
        effectiveValue: overrideVal !== null ? overrideVal : sys.configValue,
        systemDefaultValue: sys.configValue,
        projectOverrideValue: overrideVal,
        maxCeilingValue: sys.maxCeilingValue,
        isOverridableByProject: sys.isOverridableByProject,
        description: sys.description,
      };
    });
  }

  async patchProjectConfigs(params: {
    projectId: string;
    items: PatchProjectConfigItemDto[];
    actorId: string;
    correlationId?: string;
  }): Promise<EffectiveProjectConfigDto[]> {
    return this.database.withTransaction(async (tx) => {
      const project = await this.workspaceFacade.getProjectById(params.projectId, tx);
      if (!project) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
      }

      const beforeSnapshot: Record<string, unknown> = {};
      const afterSnapshot: Record<string, unknown> = {};
      const now = new Date();

      for (const item of params.items) {
        const sysRows = await tx.db
          .select()
          .from(systemConfigs)
          .where(eq(systemConfigs.configKey, item.configKey))
          .limit(1);
        const sys = sysRows[0];
        if (!sys) {
          throw new AppError(
            HttpStatus.NOT_FOUND,
            ErrorCode.RESOURCE_NOT_FOUND,
            `System config key '${item.configKey}' not found.`,
          );
        }

        if (!sys.isOverridableByProject) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            `Config key '${item.configKey}' cannot be overridden at Project level.`,
            { configKey: item.configKey },
          );
        }

        if (typeof item.configValue === 'number') {
          if (!Number.isFinite(item.configValue) || item.configValue <= 0) {
            throw new AppError(
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
              `Config '${item.configKey}' must be a positive number.`,
            );
          }
          const ceiling =
            typeof sys.maxCeilingValue === 'number'
              ? sys.maxCeilingValue
              : typeof sys.configValue === 'number'
                ? sys.configValue
                : null;
          if (ceiling !== null && item.configValue > ceiling) {
            throw new AppError(
              HttpStatus.BAD_REQUEST,
              ErrorCode.CONFIG_EXCEEDS_CEILING,
              `Project config '${item.configKey}' (${item.configValue}) exceeds System ceiling (${ceiling}).`,
              {
                configKey: item.configKey,
                requestedValue: item.configValue,
                maxCeilingValue: ceiling,
              },
            );
          }
        }

        const existingOverride = await tx.db
          .select()
          .from(projectConfigs)
          .where(
            and(
              eq(projectConfigs.projectId, params.projectId),
              eq(projectConfigs.configKey, item.configKey),
            ),
          )
          .limit(1);

        beforeSnapshot[item.configKey] = existingOverride[0]?.configValue ?? null;
        afterSnapshot[item.configKey] = item.configValue;

        await tx.db
          .insert(projectConfigs)
          .values({
            projectId: params.projectId,
            configKey: item.configKey,
            configValue: item.configValue,
            updatedBy: params.actorId,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [projectConfigs.projectId, projectConfigs.configKey],
            set: {
              configValue: item.configValue,
              updatedBy: params.actorId,
              updatedAt: now,
            },
          });
      }

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'PROJECT_CONFIG_UPDATED',
          resourceType: 'project_config',
          resourceId: project.id,
          beforeValue: beforeSnapshot,
          afterValue: afterSnapshot,
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      const [sysRows, projRows] = await Promise.all([
        tx.db.select().from(systemConfigs).orderBy(asc(systemConfigs.configKey)),
        tx.db
          .select()
          .from(projectConfigs)
          .where(eq(projectConfigs.projectId, params.projectId)),
      ]);
      const overrideByKey = new Map(projRows.map((p) => [p.configKey, p.configValue]));
      return sysRows.map((sys) => {
        const overrideVal = sys.isOverridableByProject
          ? (overrideByKey.get(sys.configKey) ?? null)
          : null;
        return {
          configKey: sys.configKey,
          effectiveValue: overrideVal !== null ? overrideVal : sys.configValue,
          systemDefaultValue: sys.configValue,
          projectOverrideValue: overrideVal,
          maxCeilingValue: sys.maxCeilingValue,
          isOverridableByProject: sys.isOverridableByProject,
          description: sys.description,
        };
      });
    });
  }

  // --- Runtime Images (Allowlist) ---

  async listRuntimeImages(includeAll: boolean): Promise<RuntimeImageDto[]> {
    const rows = includeAll
      ? await this.database.db.select().from(runtimeImages).orderBy(asc(runtimeImages.id))
      : await this.database.db
          .select()
          .from(runtimeImages)
          .where(eq(runtimeImages.status, RuntimeImageStatus.ACTIVE))
          .orderBy(asc(runtimeImages.id));
    return rows.map((r) => this.toRuntimeImageDto(r));
  }

  async createRuntimeImage(params: {
    dto: CreateRuntimeImageRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<RuntimeImageDto> {
    const imageTag = params.dto.imageTag.trim();
    return this.database.withTransaction(async (tx) => {
      const existing = await tx.db
        .select({ id: runtimeImages.id })
        .from(runtimeImages)
        .where(eq(runtimeImages.imageTag, imageTag))
        .limit(1);
      if (existing.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DUPLICATE_RESOURCE_CODE,
          `Runtime image '${imageTag}' is already registered.`,
        );
      }

      if (params.dto.isDefault) {
        await tx.db
          .update(runtimeImages)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(eq(runtimeImages.isDefault, true));
      }

      const inserted = await tx.db
        .insert(runtimeImages)
        .values({
          imageTag,
          pythonVersion: params.dto.pythonVersion.trim(),
          allowedPackages: params.dto.allowedPackages,
          status: RuntimeImageStatus.ACTIVE,
          isDefault: Boolean(params.dto.isDefault),
          createdBy: params.actorId,
        })
        .returning();
      const created = inserted[0]!;

      await this.auditFacade.recordEvent(
        {
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'RUNTIME_IMAGE_CREATED',
          resourceType: 'runtime_image',
          resourceId: created.id,
          afterValue: {
            imageTag: created.imageTag,
            pythonVersion: created.pythonVersion,
            allowedPackages: created.allowedPackages,
            status: created.status,
            isDefault: created.isDefault,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return this.toRuntimeImageDto(created);
    });
  }

  async updateRuntimeImage(params: {
    imageId: string;
    dto: UpdateRuntimeImageRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<RuntimeImageDto> {
    return this.database.withTransaction(async (tx) => {
      const rows = await tx.db
        .select()
        .from(runtimeImages)
        .where(eq(runtimeImages.id, params.imageId))
        .limit(1);
      const existing = rows[0];
      if (!existing) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Runtime image not found.',
        );
      }

      const now = new Date();
      if (params.dto.isDefault === true && !existing.isDefault) {
        await tx.db
          .update(runtimeImages)
          .set({ isDefault: false, updatedAt: now })
          .where(eq(runtimeImages.isDefault, true));
      }

      const nextStatus = params.dto.status ?? (existing.status as RuntimeImageStatus);
      const nextIsDefault =
        params.dto.isDefault !== undefined ? params.dto.isDefault : existing.isDefault;

      const updatedRows = await tx.db
        .update(runtimeImages)
        .set({
          status: nextStatus,
          isDefault: nextIsDefault,
          updatedAt: now,
        })
        .where(eq(runtimeImages.id, existing.id))
        .returning();
      const updated = updatedRows[0]!;

      await this.auditFacade.recordEvent(
        {
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'RUNTIME_IMAGE_UPDATED',
          resourceType: 'runtime_image',
          resourceId: updated.id,
          beforeValue: { status: existing.status, isDefault: existing.isDefault },
          afterValue: { status: updated.status, isDefault: updated.isDefault },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return this.toRuntimeImageDto(updated);
    });
  }

  private toSystemConfigDto(row: typeof systemConfigs.$inferSelect): SystemConfigDto {
    return {
      id: row.id,
      configKey: row.configKey,
      configValue: row.configValue,
      maxCeilingValue: row.maxCeilingValue,
      isOverridableByProject: row.isOverridableByProject,
      description: row.description,
      updatedBy: row.updatedBy,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toRuntimeImageDto(row: typeof runtimeImages.$inferSelect): RuntimeImageDto {
    return {
      id: row.id,
      imageTag: row.imageTag,
      pythonVersion: row.pythonVersion,
      allowedPackages: row.allowedPackages,
      status: row.status as RuntimeImageStatus,
      isDefault: row.isDefault,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
