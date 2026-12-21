/**
 * Module ownership: dataset (6 tables — Database Design §2)
 * Owned tables:
 *   - datasets
 *   - data_sources
 *   - dataset_schema_versions
 *   - validation_rules
 *   - validation_rule_versions
 *   - schema_version_validation_rules
 *
 * STRICT FACADE BOUNDARY: Other modules MUST NOT import tables from dataset.schema.ts directly.
 * All cross-module reads/writes go through DatasetFacade with optional TransactionContext.
 */
import {
  type DataSourceDto,
  type DataSourceStatus,
  type DatasetDto,
  type DatasetSchemaVersionDto,
  type DatasetSchemaVersionSummaryDto,
  DatasetStatus,
  type SchemaAttachedRuleVersionDto,
  type SchemaFieldDefinitionDto,
  type SchemaVersionStatus,
  type ValidationRuleStatus,
  type ValidationRuleType,
  type ValidationSeverity,
} from '@dmgw/shared';
import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, lt, ne, sql } from 'drizzle-orm';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  dataSources,
  datasetSchemaVersions,
  datasets,
  schemaVersionValidationRules,
  validationRuleVersions,
  validationRules,
} from '../../../core/infrastructure/database/schema/dataset.schema';
import { VersioningFacade } from '../../versioning/facades/versioning.facade';

@Injectable()
export class DatasetFacade {
  constructor(
    private readonly database: DatabaseService,
    @Inject(forwardRef(() => VersioningFacade))
    private readonly versioningFacade: VersioningFacade,
  ) {}

  async countByProject(projectId: string, tx?: TransactionContext): Promise<number> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(datasets)
      .where(eq(datasets.projectId, projectId));
    return rows[0]?.count ?? 0;
  }

  async getDatasetIdsByProject(
    projectId: string,
    tx?: TransactionContext,
  ): Promise<string[]> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ id: datasets.id })
      .from(datasets)
      .where(eq(datasets.projectId, projectId));
    return rows.map((r) => r.id);
  }

  async resolveProjectIdForDataset(
    datasetId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ projectId: datasets.projectId })
      .from(datasets)
      .where(eq(datasets.id, datasetId))
      .limit(1);
    return rows[0]?.projectId ?? null;
  }

  async resolveProjectIdForDataSource(
    dataSourceId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ projectId: dataSources.projectId })
      .from(dataSources)
      .where(eq(dataSources.id, dataSourceId))
      .limit(1);
    return rows[0]?.projectId ?? null;
  }

  async resolveProjectIdForSchemaVersion(
    schemaVersionId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ projectId: datasets.projectId })
      .from(datasetSchemaVersions)
      .innerJoin(datasets, eq(datasetSchemaVersions.datasetId, datasets.id))
      .where(eq(datasetSchemaVersions.id, schemaVersionId))
      .limit(1);
    return rows[0]?.projectId ?? null;
  }

  async resolveProjectIdForValidationRule(
    ruleId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ projectId: datasets.projectId })
      .from(validationRules)
      .innerJoin(datasets, eq(validationRules.datasetId, datasets.id))
      .where(eq(validationRules.id, ruleId))
      .limit(1);
    return rows[0]?.projectId ?? null;
  }

  async getDatasetById(
    datasetId: string,
    tx?: TransactionContext,
  ): Promise<DatasetDto | null> {
    const db = this.database.executor(tx);
    const rows = await db.select().from(datasets).where(eq(datasets.id, datasetId)).limit(1);
    const row = rows[0];
    if (!row) return null;

    const [hydrated] = await this.hydrateDatasetDtos([row], tx);
    return hydrated ?? null;
  }

  async getDatasetsByIds(
    datasetIds: string[],
    tx?: TransactionContext,
  ): Promise<Map<string, DatasetDto>> {
    const map = new Map<string, DatasetDto>();
    if (datasetIds.length === 0) return map;

    const uniqueIds = Array.from(new Set(datasetIds));
    const db = this.database.executor(tx);
    const rows = await db.select().from(datasets).where(inArray(datasets.id, uniqueIds));
    const hydrated = await this.hydrateDatasetDtos(rows, tx);
    for (const dto of hydrated) {
      map.set(dto.id, dto);
    }
    return map;
  }

  async getDatasetByCodeInProject(
    projectId: string,
    code: string,
    tx?: TransactionContext,
  ): Promise<DatasetDto | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(datasets)
      .where(
        and(
          eq(datasets.projectId, projectId),
          eq(datasets.code, code),
          ne(datasets.status, DatasetStatus.ARCHIVED),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return null;

    const [hydrated] = await this.hydrateDatasetDtos([row], tx);
    return hydrated ?? null;
  }

  async hydrateDatasetDtos(
    rows: Array<typeof datasets.$inferSelect>,
    tx?: TransactionContext,
  ): Promise<DatasetDto[]> {
    if (rows.length === 0) return [];
    const versionIds = rows
      .map((r) => r.currentVersionId)
      .filter((id): id is string => id !== null);
    const schemaIds = rows
      .map((r) => r.activeSchemaVersionId)
      .filter((id): id is string => id !== null);

    const [versionMap, schemaMap] = await Promise.all([
      this.versioningFacade.getVersionSummariesByIds(versionIds, tx),
      this.getSchemaVersionSummariesByIds(schemaIds, tx),
    ]);

    return rows.map((row) => {
      const currentVersion = row.currentVersionId
        ? (versionMap.get(row.currentVersionId) ?? null)
        : null;
      const activeSchemaVersion = row.activeSchemaVersionId
        ? (schemaMap.get(row.activeSchemaVersionId) ?? null)
        : null;

      return {
        id: row.id,
        projectId: row.projectId,
        code: row.code,
        name: row.name,
        domainType: row.domainType,
        description: row.description,
        status: row.status as DatasetStatus,
        currentVersionId: row.currentVersionId,
        activeSchemaVersionId: row.activeSchemaVersionId,
        isBusinessKeyLocked: row.isBusinessKeyLocked,
        hasPendingCommit: Boolean(row.pendingCommitId),
        isOutdated: Boolean(currentVersion?.isOutdated),
        currentVersion,
        activeSchemaVersion,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  async getSchemaVersionSummariesByIds(
    schemaVersionIds: string[],
    tx?: TransactionContext,
  ): Promise<Map<string, DatasetSchemaVersionSummaryDto>> {
    const map = new Map<string, DatasetSchemaVersionSummaryDto>();
    if (schemaVersionIds.length === 0) return map;

    const uniqueIds = Array.from(new Set(schemaVersionIds));
    const db = this.database.executor(tx);
    const [rows, counts] = await Promise.all([
      db
        .select()
        .from(datasetSchemaVersions)
        .where(inArray(datasetSchemaVersions.id, uniqueIds)),
      db
        .select({
          schemaVersionId: schemaVersionValidationRules.schemaVersionId,
          count: sql<number>`count(*)::int`,
        })
        .from(schemaVersionValidationRules)
        .where(inArray(schemaVersionValidationRules.schemaVersionId, uniqueIds))
        .groupBy(schemaVersionValidationRules.schemaVersionId),
    ]);

    const countMap = new Map(counts.map((c) => [c.schemaVersionId, c.count]));
    for (const row of rows) {
      map.set(
        row.id,
        this.toSchemaVersionSummaryDto(row, countMap.get(row.id) ?? 0),
      );
    }
    return map;
  }

  toSchemaVersionSummaryDto(
    row: typeof datasetSchemaVersions.$inferSelect,
    ruleCount: number,
  ): DatasetSchemaVersionSummaryDto {
    const fields = Array.isArray(row.fieldsDefinition) ? row.fieldsDefinition : [];
    return {
      id: row.id,
      datasetId: row.datasetId,
      versionNumber: row.versionNumber,
      status: row.status as SchemaVersionStatus,
      businessKeyColumns: row.businessKeyColumns,
      fieldCount: fields.length,
      ruleCount,
      changeNote: row.changeNote,
      activatedBy: row.activatedBy,
      activatedAt: row.activatedAt ? row.activatedAt.toISOString() : null,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async getActiveSchemaVersion(
    datasetId: string,
    tx?: TransactionContext,
  ): Promise<DatasetSchemaVersionDto | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(datasetSchemaVersions)
      .where(
        and(
          eq(datasetSchemaVersions.datasetId, datasetId),
          eq(datasetSchemaVersions.status, 'ACTIVE'),
        ),
      )
      .limit(1);
    const row = rows[0];
    return row ? this.hydrateSchemaVersionDto(row, tx) : null;
  }

  async getActiveSchemasByDatasetIds(
    datasetIds: string[],
    tx?: TransactionContext,
  ): Promise<Map<string, DatasetSchemaVersionDto>> {
    const map = new Map<string, DatasetSchemaVersionDto>();
    if (datasetIds.length === 0) return map;

    const uniqueIds = Array.from(new Set(datasetIds));
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(datasetSchemaVersions)
      .where(
        and(
          inArray(datasetSchemaVersions.datasetId, uniqueIds),
          eq(datasetSchemaVersions.status, 'ACTIVE'),
        ),
      );
    const hydrated = await Promise.all(rows.map((row) => this.hydrateSchemaVersionDto(row, tx)));
    for (const schema of hydrated) {
      map.set(schema.datasetId, schema);
    }
    return map;
  }

  async getSchemaVersionById(
    schemaVersionId: string,
    tx?: TransactionContext,
  ): Promise<DatasetSchemaVersionDto | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(datasetSchemaVersions)
      .where(eq(datasetSchemaVersions.id, schemaVersionId))
      .limit(1);
    const row = rows[0];
    return row ? this.hydrateSchemaVersionDto(row, tx) : null;
  }

  async hydrateSchemaVersionDto(
    row: typeof datasetSchemaVersions.$inferSelect,
    tx?: TransactionContext,
  ): Promise<DatasetSchemaVersionDto> {
    const db = this.database.executor(tx);
    const attached = await db
      .select({
        validationRuleVersionId: validationRuleVersions.id,
        validationRuleId: validationRules.id,
        ruleCode: validationRules.code,
        ruleName: validationRules.name,
        fieldName: validationRules.fieldName,
        ruleType: validationRules.ruleType,
        ruleStatus: validationRules.status,
        versionNumber: validationRuleVersions.versionNumber,
        severity: validationRuleVersions.severity,
        ruleConfig: validationRuleVersions.ruleConfig,
        errorMessageTemplate: validationRuleVersions.errorMessageTemplate,
      })
      .from(schemaVersionValidationRules)
      .innerJoin(
        validationRuleVersions,
        eq(schemaVersionValidationRules.validationRuleVersionId, validationRuleVersions.id),
      )
      .innerJoin(
        validationRules,
        eq(validationRuleVersions.validationRuleId, validationRules.id),
      )
      .where(eq(schemaVersionValidationRules.schemaVersionId, row.id))
      .orderBy(asc(validationRules.code), asc(validationRuleVersions.versionNumber));

    const validationRulesDto: SchemaAttachedRuleVersionDto[] = attached.map((a) => ({
      validationRuleVersionId: a.validationRuleVersionId,
      validationRuleId: a.validationRuleId,
      ruleCode: a.ruleCode,
      ruleName: a.ruleName,
      fieldName: a.fieldName,
      ruleType: a.ruleType as ValidationRuleType,
      ruleStatus: a.ruleStatus as ValidationRuleStatus,
      versionNumber: a.versionNumber,
      severity: a.severity as ValidationSeverity,
      ruleConfig: a.ruleConfig as Record<string, unknown>,
      errorMessageTemplate: a.errorMessageTemplate,
    }));

    return {
      id: row.id,
      datasetId: row.datasetId,
      versionNumber: row.versionNumber,
      status: row.status as SchemaVersionStatus,
      fieldsDefinition: row.fieldsDefinition as SchemaFieldDefinitionDto[],
      businessKeyColumns: row.businessKeyColumns,
      validationRuleVersionIds: validationRulesDto.map((r) => r.validationRuleVersionId),
      validationRules: validationRulesDto,
      changeNote: row.changeNote,
      activatedBy: row.activatedBy,
      activatedAt: row.activatedAt ? row.activatedAt.toISOString() : null,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async getDataSourceById(
    dataSourceId: string,
    tx?: TransactionContext,
  ): Promise<DataSourceDto | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(dataSources)
      .where(eq(dataSources.id, dataSourceId))
      .limit(1);
    const row = rows[0];
    return row ? this.toDataSourceDto(row) : null;
  }

  toDataSourceDto(row: typeof dataSources.$inferSelect): DataSourceDto {
    return {
      id: row.id,
      projectId: row.projectId,
      code: row.code,
      name: row.name,
      sourceType: row.sourceType,
      description: row.description,
      status: row.status as DataSourceStatus,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async lockBusinessKey(datasetId: string, tx: TransactionContext): Promise<void> {
    await tx.db
      .update(datasets)
      .set({ isBusinessKeyLocked: true, updatedAt: new Date() })
      .where(eq(datasets.id, datasetId));
  }

  async acquireCommitLock(
    params: { datasetId: string; commitId: string; lockExpiresAt: Date },
    tx: TransactionContext,
  ): Promise<void> {
    await tx.db
      .update(datasets)
      .set({
        pendingCommitId: params.commitId,
        lockExpiresAt: params.lockExpiresAt,
        updatedAt: new Date(),
      })
      .where(eq(datasets.id, params.datasetId));
  }

  async extendCommitLockLease(params: {
    datasetId: string;
    commitId: string;
    lockExpiresAt: Date;
  }): Promise<boolean> {
    const rows = await this.database.db
      .update(datasets)
      .set({
        lockExpiresAt: params.lockExpiresAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(datasets.id, params.datasetId),
          eq(datasets.pendingCommitId, params.commitId),
        ),
      )
      .returning({ id: datasets.id });
    return rows.length > 0;
  }

  async releaseCommitLock(
    params: { datasetId: string; commitId?: string },
    tx: TransactionContext,
  ): Promise<void> {
    const whereClause = params.commitId
      ? and(eq(datasets.id, params.datasetId), eq(datasets.pendingCommitId, params.commitId))
      : eq(datasets.id, params.datasetId);

    await tx.db
      .update(datasets)
      .set({
        pendingCommitId: null,
        lockExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(whereClause);
  }

  async finalizePublishedVersionOnDataset(
    params: { datasetId: string; newVersionId: string },
    tx: TransactionContext,
  ): Promise<void> {
    await tx.db
      .update(datasets)
      .set({
        currentVersionId: params.newVersionId,
        isBusinessKeyLocked: true,
        pendingCommitId: null,
        lockExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(datasets.id, params.datasetId));
  }

  async findExpiredLockedDatasetIds(
    now = new Date(),
    tx?: TransactionContext,
  ): Promise<string[]> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ id: datasets.id })
      .from(datasets)
      .where(and(isNotNull(datasets.pendingCommitId), lt(datasets.lockExpiresAt, now)));
    return rows.map((r) => r.id);
  }
}
