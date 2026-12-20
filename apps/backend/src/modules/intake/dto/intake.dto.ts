import { DataBatchStatus, ImportMode } from '@dmgw/shared';
import { z } from 'zod';

const bigintId = z.string().regex(/^\d+$/);

const importModeEnum = z.enum([ImportMode.FULL_IMPORT, ImportMode.DELTA_IMPORT]);

const dataBatchStatusEnum = z.enum([
  DataBatchStatus.UPLOADED,
  DataBatchStatus.PROFILING,
  DataBatchStatus.VALIDATING,
  DataBatchStatus.VALID,
  DataBatchStatus.INVALID,
  DataBatchStatus.FAILED,
]);

const scalarValue = z.union([z.string(), z.number(), z.boolean()]);

export const sourceScopeSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('ENTIRE_DATASET'),
  }),
  z.object({
    mode: z.literal('FILTER'),
    conditions: z
      .array(
        z.object({
          field: z.string().trim().min(1).max(128),
          op: z.enum(['EQ', 'IN']),
          value: z.union([scalarValue, z.array(scalarValue).min(1)]),
        }),
      )
      .min(1),
  }),
]);

export const uploadImportBodySchema = z.object({
  dataSourceId: bigintId,
  importMode: importModeEnum,
  sourceScope: z.string().optional(),
});

export const listImportsQuerySchema = z.object({
  status: dataBatchStatusEnum.optional(),
  importMode: importModeEnum.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
