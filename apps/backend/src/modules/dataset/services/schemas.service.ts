import {
  type ActivateDatasetSchemaResponseDto,
  AuditActorType,
  type CreateDatasetSchemaRequestDto,
  type CreateValidationRuleRequestDto,
  type CreateValidationRuleVersionRequestDto,
  type DatasetSchemaVersionDto,
  type DatasetSchemaVersionSummaryDto,
  DatasetStatus,
  ErrorCode,
  SchemaFieldDataType,
  type SchemaFieldDefinitionDto,
  SchemaVersionStatus,
  type UpdateDatasetSchemaRequestDto,
  type UpdateValidationRuleRequestDto,
  type ValidationRuleDto,
  ValidationRuleStatus,
  type ValidationRuleType,
  type ValidationRuleVersionDto,
  type ValidationSeverity,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  datasetSchemaVersions,
  datasets,
  schemaVersionValidationRules,
  validationRuleVersions,
  validationRules,
} from '../../../core/infrastructure/database/schema/dataset.schema';
import { IdempotencyService } from '../../../core/infrastructure/idempotency/idempotency.module';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ChangeManagementFacade } from '../../change-management/facades/change-management.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import { DatasetFacade } from '../facades/dataset.facade';

const FIELD_NAME_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const VALID_DATA_TYPES = new Set<string>(Object.values(SchemaFieldDataType));

@Injectable()
export class SchemasService {
  constructor(
    private readonly database: DatabaseService,
    private readonly datasetFacade: DatasetFacade,
    private readonly auditFacade: AuditFacade,
    private readonly changeManagementFacade: ChangeManagementFacade,
    private readonly idempotencyService: IdempotencyService,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  // --- Validation Rules ---

  async listValidationRules(datasetId: string): Promise<ValidationRuleDto[]> {
    const rules = await this.database.db
      .select()
      .from(validationRules)
      .where(eq(validationRules.datasetId, datasetId))
      .orderBy(desc(validationRules.createdAt), desc(validationRules.id));

    return this.hydrateValidationRules(rules);
  }

  async createValidationRule(params: {
    datasetId: string;
    dto: CreateValidationRuleRequestDto;
    actorId: string;
    correlationId?: string;
    idempotencyRecordId?: string;
  }): Promise<ValidationRuleDto> {
    const code = params.dto.code.trim();
    const fieldName = params.dto.fieldName?.trim() || null;

    return this.database.withTransaction(async (tx) => {
      const dataset = await this.requireDataset(params.datasetId, tx);
      if (dataset.status !== DatasetStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Cannot create validation rules on an archived dataset.',
        );
      }

      const project = await this.workspaceFacade.getProjectById(dataset.projectId, tx);

      const conflict = await tx.db
        .select({ id: validationRules.id })
        .from(validationRules)
        .where(
          and(
            eq(validationRules.datasetId, params.datasetId),
            eq(validationRules.code, code),
          ),
        )
        .limit(1);
      if (conflict.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DUPLICATE_RESOURCE_CODE,
          `Validation rule code '${code}' already exists in this dataset.`,
        );
      }

      const insertedRule = await tx.db
        .insert(validationRules)
        .values({
          datasetId: params.datasetId,
          code,
          name: params.dto.name.trim(),
          fieldName,
          ruleType: params.dto.ruleType,
          status: ValidationRuleStatus.ACTIVE,
          createdBy: params.actorId,
        })
        .returning();
      const rule = insertedRule[0]!;

      const insertedVer = await tx.db
        .insert(validationRuleVersions)
        .values({
          validationRuleId: rule.id,
          versionNumber: 1,
          severity: params.dto.severity ?? 'ERROR',
          ruleConfig: params.dto.ruleConfig,
          errorMessageTemplate: params.dto.errorMessageTemplate ?? null,
          createdBy: params.actorId,
        })
        .returning();
      const v1 = this.toRuleVersionDto(insertedVer[0]!);

      const result: ValidationRuleDto = {
        id: rule.id,
        datasetId: rule.datasetId,
        code: rule.code,
        name: rule.name,
        fieldName: rule.fieldName,
        ruleType: rule.ruleType as ValidationRuleType,
        status: rule.status as ValidationRuleStatus,
        isFieldNameLocked: false,
        createdBy: rule.createdBy,
        createdAt: rule.createdAt.toISOString(),
        updatedAt: rule.updatedAt.toISOString(),
        latestVersion: v1,
        versions: [v1],
      };

      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: dataset.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'VALIDATION_RULE_CREATED',
          resourceType: 'validation_rule',
          resourceId: rule.id,
          afterValue: {
            datasetId: rule.datasetId,
            code: rule.code,
            name: rule.name,
            fieldName: rule.fieldName,
            ruleType: rule.ruleType,
            versionNumber: 1,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      if (params.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          params.idempotencyRecordId,
          HttpStatus.CREATED,
          { data: result },
          tx,
        );
      }

      return result;
    });
  }

  async updateValidationRule(params: {
    datasetId: string;
    ruleId: string;
    dto: UpdateValidationRuleRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<ValidationRuleDto> {
    return this.database.withTransaction(async (tx) => {
      const dataset = await this.requireDataset(params.datasetId, tx);
      if (dataset.status !== DatasetStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Cannot update validation rules on an archived dataset.',
        );
      }

      const ruleRows = await tx.db
        .select()
        .from(validationRules)
        .where(eq(validationRules.id, params.ruleId))
        .limit(1);
      const existing = ruleRows[0];
      if (!existing || existing.datasetId !== params.datasetId) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Validation rule not found.',
        );
      }

      const nextFieldName =
        params.dto.fieldName !== undefined
          ? params.dto.fieldName?.trim() || null
          : existing.fieldName;

      if (params.dto.fieldName !== undefined && nextFieldName !== existing.fieldName) {
        const locked = await this.isRuleFieldNameLocked(existing.id, tx);
        if (locked) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ErrorCode.INVALID_STATE_TRANSITION,
            'Cannot change fieldName of a validation rule attached to an ACTIVE or ARCHIVED schema version.',
          );
        }
      }

      const updatedRows = await tx.db
        .update(validationRules)
        .set({
          name: params.dto.name !== undefined ? params.dto.name.trim() : existing.name,
          fieldName: nextFieldName,
          status: params.dto.status ?? existing.status,
          updatedAt: new Date(),
        })
        .where(eq(validationRules.id, params.ruleId))
        .returning();
      const updated = updatedRows[0]!;

      const project = await this.workspaceFacade.getProjectById(dataset.projectId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: dataset.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'VALIDATION_RULE_UPDATED',
          resourceType: 'validation_rule',
          resourceId: updated.id,
          beforeValue: {
            name: existing.name,
            fieldName: existing.fieldName,
            status: existing.status,
          },
          afterValue: {
            name: updated.name,
            fieldName: updated.fieldName,
            status: updated.status,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      const [hydrated] = await this.hydrateValidationRules([updated], tx);
      return hydrated!;
    });
  }

  async createValidationRuleVersion(params: {
    datasetId: string;
    ruleId: string;
    dto: CreateValidationRuleVersionRequestDto;
    actorId: string;
    correlationId?: string;
    idempotencyRecordId?: string;
  }): Promise<ValidationRuleVersionDto> {
    return this.database.withTransaction(async (tx) => {
      const dataset = await this.requireDataset(params.datasetId, tx);
      if (dataset.status !== DatasetStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Cannot create validation rule versions on an archived dataset.',
        );
      }

      const ruleRows = await tx.db
        .select()
        .from(validationRules)
        .where(eq(validationRules.id, params.ruleId))
        .limit(1);
      const rule = ruleRows[0];
      if (!rule || rule.datasetId !== params.datasetId) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Validation rule not found.',
        );
      }
      if (rule.status !== ValidationRuleStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Cannot create a new version for an archived validation rule.',
        );
      }

      const maxRows = await tx.db
        .select({ maxVer: sql<number>`COALESCE(MAX(${validationRuleVersions.versionNumber}), 0)::int` })
        .from(validationRuleVersions)
        .where(eq(validationRuleVersions.validationRuleId, rule.id));
      const nextVer = (maxRows[0]?.maxVer ?? 0) + 1;

      const inserted = await tx.db
        .insert(validationRuleVersions)
        .values({
          validationRuleId: rule.id,
          versionNumber: nextVer,
          severity: params.dto.severity ?? 'ERROR',
          ruleConfig: params.dto.ruleConfig,
          errorMessageTemplate: params.dto.errorMessageTemplate ?? null,
          createdBy: params.actorId,
        })
        .returning();
      const result = this.toRuleVersionDto(inserted[0]!);

      const project = await this.workspaceFacade.getProjectById(dataset.projectId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: dataset.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'VALIDATION_RULE_VERSION_CREATED',
          resourceType: 'validation_rule_version',
          resourceId: result.id,
          afterValue: {
            validationRuleId: rule.id,
            versionNumber: result.versionNumber,
            severity: result.severity,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      if (params.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          params.idempotencyRecordId,
          HttpStatus.CREATED,
          { data: result },
          tx,
        );
      }

      return result;
    });
  }

  // --- Dataset Schema Versions ---

  async listSchemas(datasetId: string): Promise<DatasetSchemaVersionSummaryDto[]> {
    const rows = await this.database.db
      .select()
      .from(datasetSchemaVersions)
      .where(eq(datasetSchemaVersions.datasetId, datasetId))
      .orderBy(desc(datasetSchemaVersions.versionNumber));

    if (rows.length === 0) return [];
    const summaryMap = await this.datasetFacade.getSchemaVersionSummariesByIds(
      rows.map((r) => r.id),
    );
    return rows.map((r) => summaryMap.get(r.id)!);
  }

  async getSchema(datasetId: string, schemaVersionId: string): Promise<DatasetSchemaVersionDto> {
    const dto = await this.datasetFacade.getSchemaVersionById(schemaVersionId);
    if (!dto || dto.datasetId !== datasetId) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Dataset schema version not found.',
      );
    }
    return dto;
  }

  async createSchema(params: {
    datasetId: string;
    dto: CreateDatasetSchemaRequestDto;
    actorId: string;
    correlationId?: string;
    idempotencyRecordId?: string;
  }): Promise<DatasetSchemaVersionDto> {
    return this.database.withTransaction(async (tx) => {
      await this.database.lockDatasetsForUpdate([params.datasetId], tx);
      const dataset = await this.requireDataset(params.datasetId, tx);
      if (dataset.status !== DatasetStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Cannot create a schema version on an archived dataset.',
        );
      }

      const { fieldsDefinition, businessKeyColumns } = this.validateSchemaInvariants(
        params.dto.fieldsDefinition,
        params.dto.businessKeyColumns,
      );
      await this.assertBusinessKeyNotLockedMismatch(dataset, businessKeyColumns, tx);
      const ruleVersionIds = await this.validateRuleVersionIds(
        params.datasetId,
        params.dto.validationRuleVersionIds ?? [],
        tx,
      );

      const maxRows = await tx.db
        .select({ maxVer: sql<number>`COALESCE(MAX(${datasetSchemaVersions.versionNumber}), 0)::int` })
        .from(datasetSchemaVersions)
        .where(eq(datasetSchemaVersions.datasetId, params.datasetId));
      const nextVersion = (maxRows[0]?.maxVer ?? 0) + 1;

      const inserted = await tx.db
        .insert(datasetSchemaVersions)
        .values({
          datasetId: params.datasetId,
          versionNumber: nextVersion,
          status: SchemaVersionStatus.DRAFT,
          fieldsDefinition,
          businessKeyColumns,
          changeNote: params.dto.changeNote ?? null,
          createdBy: params.actorId,
        })
        .returning();
      const created = inserted[0]!;

      if (ruleVersionIds.length > 0) {
        await tx.db.insert(schemaVersionValidationRules).values(
          ruleVersionIds.map((validationRuleVersionId) => ({
            schemaVersionId: created.id,
            validationRuleVersionId,
          })),
        );
      }

      const result = await this.datasetFacade.hydrateSchemaVersionDto(created, tx);
      const project = await this.workspaceFacade.getProjectById(dataset.projectId, tx);

      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: dataset.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'SCHEMA_VERSION_CREATED',
          resourceType: 'dataset_schema_version',
          resourceId: created.id,
          afterValue: {
            datasetId: created.datasetId,
            versionNumber: created.versionNumber,
            status: created.status,
            businessKeyColumns,
            fieldCount: fieldsDefinition.length,
            ruleCount: ruleVersionIds.length,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      if (params.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          params.idempotencyRecordId,
          HttpStatus.CREATED,
          { data: result },
          tx,
        );
      }

      return result;
    });
  }

  async updateSchema(params: {
    datasetId: string;
    schemaVersionId: string;
    dto: UpdateDatasetSchemaRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<DatasetSchemaVersionDto> {
    return this.database.withTransaction(async (tx) => {
      await this.database.lockDatasetsForUpdate([params.datasetId], tx);
      const dataset = await this.requireDataset(params.datasetId, tx);
      if (dataset.status !== DatasetStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Cannot update a schema version on an archived dataset.',
        );
      }

      const rows = await tx.db
        .select()
        .from(datasetSchemaVersions)
        .where(eq(datasetSchemaVersions.id, params.schemaVersionId))
        .limit(1);
      const existing = rows[0];
      if (!existing || existing.datasetId !== params.datasetId) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Dataset schema version not found.',
        );
      }
      if (existing.status !== SchemaVersionStatus.DRAFT) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Only DRAFT schema versions can be edited.',
        );
      }

      const mergedFields =
        params.dto.fieldsDefinition ?? (existing.fieldsDefinition as SchemaFieldDefinitionDto[]);
      const mergedBk = params.dto.businessKeyColumns ?? existing.businessKeyColumns;

      const { fieldsDefinition, businessKeyColumns } = this.validateSchemaInvariants(
        mergedFields,
        mergedBk,
      );
      await this.assertBusinessKeyNotLockedMismatch(dataset, businessKeyColumns, tx);

      let nextRuleIds: string[] | undefined;
      if (params.dto.validationRuleVersionIds !== undefined) {
        nextRuleIds = await this.validateRuleVersionIds(
          params.datasetId,
          params.dto.validationRuleVersionIds,
          tx,
        );
        await tx.db
          .delete(schemaVersionValidationRules)
          .where(eq(schemaVersionValidationRules.schemaVersionId, existing.id));
        if (nextRuleIds.length > 0) {
          await tx.db.insert(schemaVersionValidationRules).values(
            nextRuleIds.map((validationRuleVersionId) => ({
              schemaVersionId: existing.id,
              validationRuleVersionId,
            })),
          );
        }
      }

      const updatedRows = await tx.db
        .update(datasetSchemaVersions)
        .set({
          fieldsDefinition,
          businessKeyColumns,
          changeNote:
            params.dto.changeNote !== undefined ? params.dto.changeNote : existing.changeNote,
        })
        .where(eq(datasetSchemaVersions.id, existing.id))
        .returning();
      const updated = updatedRows[0]!;
      const result = await this.datasetFacade.hydrateSchemaVersionDto(updated, tx);

      const project = await this.workspaceFacade.getProjectById(dataset.projectId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: project?.organizationId ?? null,
          projectId: dataset.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'SCHEMA_VERSION_UPDATED',
          resourceType: 'dataset_schema_version',
          resourceId: updated.id,
          beforeValue: {
            businessKeyColumns: existing.businessKeyColumns,
            changeNote: existing.changeNote,
          },
          afterValue: {
            businessKeyColumns: updated.businessKeyColumns,
            changeNote: updated.changeNote,
            ...(nextRuleIds !== undefined ? { validationRuleVersionIds: nextRuleIds } : {}),
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return result;
    });
  }

  async activateSchema(params: {
    datasetId: string;
    schemaVersionId: string;
    actorId: string;
    correlationId?: string;
    idempotencyRecordId?: string;
  }): Promise<ActivateDatasetSchemaResponseDto> {
    return this.database.withTransaction(async (tx) => {
      await this.database.lockDatasetsForUpdate([params.datasetId], tx);
      const dataset = await this.requireDataset(params.datasetId, tx);
      if (dataset.status !== DatasetStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Cannot activate a schema version on an archived dataset.',
        );
      }
      if (dataset.pendingCommitId !== null) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DATASET_LOCKED,
          'Dataset has a pending commit in progress.',
        );
      }

      const targetRows = await tx.db
        .select()
        .from(datasetSchemaVersions)
        .where(eq(datasetSchemaVersions.id, params.schemaVersionId))
        .limit(1);
      const target = targetRows[0];
      if (!target || target.datasetId !== params.datasetId) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Dataset schema version not found.',
        );
      }
      if (target.status !== SchemaVersionStatus.DRAFT) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Only DRAFT schema versions can be activated.',
        );
      }

      await this.assertBusinessKeyNotLockedMismatch(dataset, target.businessKeyColumns, tx);

      const prevActiveRows = await tx.db
        .select({ id: datasetSchemaVersions.id })
        .from(datasetSchemaVersions)
        .where(
          and(
            eq(datasetSchemaVersions.datasetId, params.datasetId),
            eq(datasetSchemaVersions.status, SchemaVersionStatus.ACTIVE),
          ),
        )
        .limit(1);
      const previousActiveSchemaVersionId = prevActiveRows[0]?.id ?? null;

      if (previousActiveSchemaVersionId) {
        await tx.db
          .update(datasetSchemaVersions)
          .set({ status: SchemaVersionStatus.ARCHIVED })
          .where(eq(datasetSchemaVersions.id, previousActiveSchemaVersionId));
      }

      const now = new Date();
      const activatedRows = await tx.db
        .update(datasetSchemaVersions)
        .set({
          status: SchemaVersionStatus.ACTIVE,
          activatedBy: params.actorId,
          activatedAt: now,
        })
        .where(eq(datasetSchemaVersions.id, target.id))
        .returning();
      const activated = activatedRows[0]!;

      await tx.db
        .update(datasets)
        .set({
          activeSchemaVersionId: activated.id,
          updatedAt: now,
        })
        .where(eq(datasets.id, params.datasetId));

      const project = await this.workspaceFacade.getProjectById(dataset.projectId, tx);
      if (!project) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
      }

      const { unavailableChangeRequestCount, unavailableChangeSetCount } =
        await this.changeManagementFacade.markOpenItemsUnavailableBySchemaChange(
          {
            datasetId: params.datasetId,
            organizationId: project.organizationId,
            projectId: project.id,
            newSchemaVersionId: activated.id,
            actorId: params.actorId,
            correlationId: params.correlationId,
          },
          tx,
        );

      const schemaVersion = await this.datasetFacade.hydrateSchemaVersionDto(activated, tx);
      const result: ActivateDatasetSchemaResponseDto = {
        schemaVersion,
        previousActiveSchemaVersionId,
        unavailableChangeRequestCount,
        unavailableChangeSetCount,
      };

      await this.auditFacade.recordEvent(
        {
          organizationId: project.organizationId,
          projectId: project.id,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'SCHEMA_VERSION_ACTIVATED',
          resourceType: 'dataset_schema_version',
          resourceId: activated.id,
          beforeValue: { previousActiveSchemaVersionId },
          afterValue: {
            activeSchemaVersionId: activated.id,
            versionNumber: activated.versionNumber,
            unavailableChangeRequestCount,
            unavailableChangeSetCount,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      if (params.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          params.idempotencyRecordId,
          HttpStatus.OK,
          { data: result },
          tx,
        );
      }

      return result;
    });
  }

  // --- Helpers ---

  private async requireDataset(
    datasetId: string,
    tx?: TransactionContext,
  ): Promise<typeof datasets.$inferSelect> {
    const db = this.database.executor(tx);
    const rows = await db.select().from(datasets).where(eq(datasets.id, datasetId)).limit(1);
    const row = rows[0];
    if (!row) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
    }
    return row;
  }

  private validateSchemaInvariants(
    fieldsDefinition: SchemaFieldDefinitionDto[],
    businessKeyColumns: string[],
  ): { fieldsDefinition: SchemaFieldDefinitionDto[]; businessKeyColumns: string[] } {
    if (!Array.isArray(fieldsDefinition) || fieldsDefinition.length === 0) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'fieldsDefinition must contain at least one field.',
      );
    }

    const fieldMap = new Map<string, SchemaFieldDefinitionDto>();
    for (const field of fieldsDefinition) {
      const name = field.name.trim();
      if (!FIELD_NAME_REGEX.test(name)) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Invalid field name '${field.name}'. Must match /^[a-zA-Z_][a-zA-Z0-9_]*$/.`,
        );
      }
      if (fieldMap.has(name)) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Duplicate field name '${name}' in fieldsDefinition.`,
        );
      }
      if (!VALID_DATA_TYPES.has(field.dataType)) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Unsupported dataType '${field.dataType}' on field '${name}'.`,
        );
      }
      fieldMap.set(name, { ...field, name });
    }

    const dedupedBk = Array.from(
      new Set(businessKeyColumns.map((c) => c.trim()).filter((c) => c.length > 0)),
    );
    if (dedupedBk.length === 0) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'businessKeyColumns must contain at least one column.',
      );
    }

    for (const col of dedupedBk) {
      const def = fieldMap.get(col);
      if (!def) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Business key column '${col}' does not exist in fieldsDefinition.`,
        );
      }
      if (!def.required || def.nullable) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Business key column '${col}' must have required=true and nullable=false.`,
        );
      }
      if (def.dataType === SchemaFieldDataType.JSON) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Business key column '${col}' cannot have dataType JSON.`,
        );
      }
    }

    return {
      fieldsDefinition: Array.from(fieldMap.values()),
      businessKeyColumns: dedupedBk,
    };
  }

  private async assertBusinessKeyNotLockedMismatch(
    dataset: typeof datasets.$inferSelect,
    businessKeyColumns: string[],
    tx: TransactionContext,
  ): Promise<void> {
    if (!dataset.isBusinessKeyLocked) return;

    const activeRows = await tx.db
      .select({ businessKeyColumns: datasetSchemaVersions.businessKeyColumns })
      .from(datasetSchemaVersions)
      .where(
        and(
          eq(datasetSchemaVersions.datasetId, dataset.id),
          eq(datasetSchemaVersions.status, SchemaVersionStatus.ACTIVE),
        ),
      )
      .limit(1);
    const active = activeRows[0];
    if (!active) return;

    const matches =
      active.businessKeyColumns.length === businessKeyColumns.length &&
      active.businessKeyColumns.every((col, idx) => col === businessKeyColumns[idx]);

    if (!matches) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.BUSINESS_KEY_LOCKED,
        'Business key columns are locked after data has been published and cannot be changed.',
      );
    }
  }

  private async validateRuleVersionIds(
    datasetId: string,
    rawIds: string[],
    tx: TransactionContext,
  ): Promise<string[]> {
    const uniqueIds = Array.from(new Set(rawIds));
    if (uniqueIds.length === 0) return [];

    const rows = await tx.db
      .select({
        versionId: validationRuleVersions.id,
        ruleId: validationRules.id,
        datasetId: validationRules.datasetId,
        ruleStatus: validationRules.status,
      })
      .from(validationRuleVersions)
      .innerJoin(validationRules, eq(validationRuleVersions.validationRuleId, validationRules.id))
      .where(inArray(validationRuleVersions.id, uniqueIds));

    if (rows.length !== uniqueIds.length) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'One or more validationRuleVersionIds do not exist.',
      );
    }

    const seenRuleIds = new Set<string>();
    for (const row of rows) {
      if (row.datasetId !== datasetId) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Validation rule version '${row.versionId}' does not belong to dataset '${datasetId}'.`,
        );
      }
      if (row.ruleStatus !== ValidationRuleStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          `Validation rule '${row.ruleId}' is archived and cannot be attached to a schema.`,
        );
      }
      if (seenRuleIds.has(row.ruleId)) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Multiple versions of validation rule '${row.ruleId}' cannot be attached to the same schema.`,
        );
      }
      seenRuleIds.add(row.ruleId);
    }

    return uniqueIds;
  }

  private async isRuleFieldNameLocked(
    ruleId: string,
    tx?: TransactionContext,
  ): Promise<boolean> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ schemaVersionId: datasetSchemaVersions.id })
      .from(validationRuleVersions)
      .innerJoin(
        schemaVersionValidationRules,
        eq(validationRuleVersions.id, schemaVersionValidationRules.validationRuleVersionId),
      )
      .innerJoin(
        datasetSchemaVersions,
        eq(schemaVersionValidationRules.schemaVersionId, datasetSchemaVersions.id),
      )
      .where(
        and(
          eq(validationRuleVersions.validationRuleId, ruleId),
          inArray(datasetSchemaVersions.status, [
            SchemaVersionStatus.ACTIVE,
            SchemaVersionStatus.ARCHIVED,
          ]),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  private async hydrateValidationRules(
    rules: Array<typeof validationRules.$inferSelect>,
    tx?: TransactionContext,
  ): Promise<ValidationRuleDto[]> {
    if (rules.length === 0) return [];
    const db = this.database.executor(tx);
    const ruleIds = rules.map((r) => r.id);

    const [versionRows, lockedRows] = await Promise.all([
      db
        .select()
        .from(validationRuleVersions)
        .where(inArray(validationRuleVersions.validationRuleId, ruleIds))
        .orderBy(desc(validationRuleVersions.versionNumber)),
      db
        .selectDistinct({ validationRuleId: validationRuleVersions.validationRuleId })
        .from(validationRuleVersions)
        .innerJoin(
          schemaVersionValidationRules,
          eq(validationRuleVersions.id, schemaVersionValidationRules.validationRuleVersionId),
        )
        .innerJoin(
          datasetSchemaVersions,
          eq(schemaVersionValidationRules.schemaVersionId, datasetSchemaVersions.id),
        )
        .where(
          and(
            inArray(validationRuleVersions.validationRuleId, ruleIds),
            inArray(datasetSchemaVersions.status, [
              SchemaVersionStatus.ACTIVE,
              SchemaVersionStatus.ARCHIVED,
            ]),
          ),
        ),
    ]);

    const lockedSet = new Set(lockedRows.map((l) => l.validationRuleId));
    const versionsByRule = new Map<string, ValidationRuleVersionDto[]>();
    for (const v of versionRows) {
      const list = versionsByRule.get(v.validationRuleId) ?? [];
      list.push(this.toRuleVersionDto(v));
      versionsByRule.set(v.validationRuleId, list);
    }

    return rules.map((rule) => {
      const versions = versionsByRule.get(rule.id) ?? [];
      return {
        id: rule.id,
        datasetId: rule.datasetId,
        code: rule.code,
        name: rule.name,
        fieldName: rule.fieldName,
        ruleType: rule.ruleType as ValidationRuleType,
        status: rule.status as ValidationRuleStatus,
        isFieldNameLocked: lockedSet.has(rule.id),
        createdBy: rule.createdBy,
        createdAt: rule.createdAt.toISOString(),
        updatedAt: rule.updatedAt.toISOString(),
        latestVersion: versions[0] ?? null,
        versions,
      };
    });
  }

  private toRuleVersionDto(
    row: typeof validationRuleVersions.$inferSelect,
  ): ValidationRuleVersionDto {
    return {
      id: row.id,
      validationRuleId: row.validationRuleId,
      versionNumber: row.versionNumber,
      severity: row.severity as ValidationSeverity,
      ruleConfig: row.ruleConfig as Record<string, unknown>,
      errorMessageTemplate: row.errorMessageTemplate,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
