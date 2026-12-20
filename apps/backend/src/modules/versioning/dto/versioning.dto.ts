import { DatasetVersionOperationType, DatasetVersionStatus } from '@dmgw/shared';
import { z } from 'zod';

const queryBooleanSchema = z.preprocess((val) => {
  if (val === undefined || val === '') return undefined;
  if (typeof val === 'boolean') return val;
  if (val === 'true') return true;
  if (val === 'false') return false;
  return val;
}, z.boolean().optional());

export const listVersionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).optional(),
  status: z.enum([DatasetVersionStatus.PUBLISHED, DatasetVersionStatus.SUPERSEDED]).optional(),
  operationType: z.nativeEnum(DatasetVersionOperationType).optional(),
  isOutdated: queryBooleanSchema,
});

const scalarFilterValueSchema = z.union([z.string(), z.number(), z.boolean()]);

export const versionRowFilterOpSchema = z.enum([
  'EQ',
  'NEQ',
  'IN',
  'CONTAINS',
  'GTE',
  'LTE',
  'IS_NULL',
  'IS_NOT_NULL',
]);

export const queryVersionRowsBodySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).optional(),
  columns: z.array(z.string().min(1)).optional(),
  sort: z
    .array(
      z.object({
        field: z.string().min(1),
        direction: z.enum(['ASC', 'DESC']),
      }),
    )
    .optional(),
  filters: z
    .array(
      z.object({
        field: z.string().min(1),
        op: versionRowFilterOpSchema,
        value: z
          .union([scalarFilterValueSchema, z.array(scalarFilterValueSchema)])
          .nullable()
          .optional(),
      }),
    )
    .optional(),
  search: z.string().max(256).optional(),
});

export type ListVersionsQueryInput = z.infer<typeof listVersionsQuerySchema>;
export type QueryVersionRowsBodyInput = z.infer<typeof queryVersionRowsBodySchema>;
