import {
  DataSourceStatus,
  DatasetStatus,
  SchemaFieldDataType,
  ValidationRuleStatus,
  ValidationRuleType,
  ValidationSeverity,
} from '@dmgw/shared';
import { z } from 'zod';

const bigintId = z.string().regex(/^\d+$/);
const codeString = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/);

const entityStatusEnum = z.enum([DatasetStatus.ACTIVE, DatasetStatus.ARCHIVED]);
const dataSourceStatusEnum = z.enum([DataSourceStatus.ACTIVE, DataSourceStatus.ARCHIVED]);
const validationRuleStatusEnum = z.enum([
  ValidationRuleStatus.ACTIVE,
  ValidationRuleStatus.ARCHIVED,
]);
const schemaFieldDataTypeEnum = z.enum([
  SchemaFieldDataType.STRING,
  SchemaFieldDataType.INTEGER,
  SchemaFieldDataType.DECIMAL,
  SchemaFieldDataType.BOOLEAN,
  SchemaFieldDataType.DATE,
  SchemaFieldDataType.TIMESTAMP,
  SchemaFieldDataType.JSON,
]);
const validationRuleTypeEnum = z.enum([
  ValidationRuleType.REQUIRED,
  ValidationRuleType.DATA_TYPE,
  ValidationRuleType.UNIQUE,
  ValidationRuleType.ENUM,
  ValidationRuleType.REFERENCE,
  ValidationRuleType.DATE_FORMAT,
  ValidationRuleType.NUMERIC_RANGE,
  ValidationRuleType.STRING_LENGTH,
  ValidationRuleType.BUSINESS_KEY,
]);
const validationSeverityEnum = z.enum([
  ValidationSeverity.ERROR,
  ValidationSeverity.WARNING,
]);

export const listDatasetsQuerySchema = z.object({
  projectId: bigintId,
  domainType: z.string().trim().min(1).max(64).optional(),
  status: entityStatusEnum.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const createDatasetSchema = z.object({
  projectId: bigintId,
  code: codeString,
  name: z.string().trim().min(1).max(255),
  domainType: z.string().trim().min(1).max(64),
  description: z.string().max(2000).nullable().optional(),
});

export const updateDatasetSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  domainType: z.string().trim().min(1).max(64).optional(),
  description: z.string().max(2000).nullable().optional(),
  status: entityStatusEnum.optional(),
});

export const listDataSourcesQuerySchema = z.object({
  projectId: bigintId,
  status: dataSourceStatusEnum.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const createDataSourceSchema = z.object({
  projectId: bigintId,
  code: codeString,
  name: z.string().trim().min(1).max(255),
  sourceType: z.string().trim().min(1).max(50),
  description: z.string().max(2000).nullable().optional(),
});

export const updateDataSourceSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  sourceType: z.string().trim().min(1).max(50).optional(),
  description: z.string().max(2000).nullable().optional(),
  status: dataSourceStatusEnum.optional(),
});

export const createValidationRuleSchema = z.object({
  code: codeString,
  name: z.string().trim().min(1).max(255),
  fieldName: z.string().trim().min(1).max(128).nullable().optional(),
  ruleType: validationRuleTypeEnum,
  severity: validationSeverityEnum.default(ValidationSeverity.ERROR),
  ruleConfig: z.record(z.unknown()),
  errorMessageTemplate: z.string().max(1000).nullable().optional(),
});

export const updateValidationRuleSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  fieldName: z.string().trim().min(1).max(128).nullable().optional(),
  status: validationRuleStatusEnum.optional(),
});

export const createValidationRuleVersionSchema = z.object({
  severity: validationSeverityEnum.default(ValidationSeverity.ERROR),
  ruleConfig: z.record(z.unknown()),
  errorMessageTemplate: z.string().max(1000).nullable().optional(),
});

export const schemaFieldDefinitionSchema = z.object({
  name: z.string().trim().min(1).max(128),
  dataType: schemaFieldDataTypeEnum,
  required: z.boolean(),
  nullable: z.boolean(),
  defaultValue: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  description: z.string().max(1000).nullable().optional(),
  referenceConstraint: z
    .object({
      targetDatasetId: bigintId.optional(),
      targetDatasetCode: codeString.optional(),
      targetField: z.string().trim().min(1).max(128),
    })
    .nullable()
    .optional(),
});

export const createDatasetSchemaSchema = z.object({
  fieldsDefinition: z.array(schemaFieldDefinitionSchema).min(1),
  businessKeyColumns: z.array(z.string().trim().min(1)).min(1),
  validationRuleVersionIds: z.array(bigintId).optional(),
  changeNote: z.string().max(2000).nullable().optional(),
});

export const updateDatasetSchemaSchema = z.object({
  fieldsDefinition: z.array(schemaFieldDefinitionSchema).min(1).optional(),
  businessKeyColumns: z.array(z.string().trim().min(1)).min(1).optional(),
  validationRuleVersionIds: z.array(bigintId).optional(),
  changeNote: z.string().max(2000).nullable().optional(),
});
