import { z } from 'zod';

const bigintId = z.string().regex(/^\d+$/, 'Must be a valid numeric ID');
const scalarFilterValueSchema = z.union([z.string(), z.number(), z.boolean()]);

export const executeTransformationBodySchema = z.object({
  transformationVersionId: bigintId.optional(),
  inputVersions: z.record(z.string(), bigintId),
  parameters: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type ExecuteTransformationBodyInput = z.infer<typeof executeTransformationBodySchema>;

export const publishDraftBodySchema = z.object({
  acknowledgedTargetVersions: z.record(z.string(), bigintId.nullable()).optional(),
  expectedDraftId: bigintId.optional(),
});
export type PublishDraftBodyInput = z.infer<typeof publishDraftBodySchema>;

export const rejectDraftBodySchema = z.object({
  reason: z.string().trim().max(2000).nullable().optional(),
  expectedDraftId: bigintId.optional(),
});
export type RejectDraftBodyInput = z.infer<typeof rejectDraftBodySchema>;

export const draftOutputRowFilterOpSchema = z.enum([
  'EQ',
  'NEQ',
  'IN',
  'CONTAINS',
  'GTE',
  'LTE',
  'IS_NULL',
  'IS_NOT_NULL',
]);

export const queryDraftOutputRowsBodySchema = z.object({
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
        op: draftOutputRowFilterOpSchema,
        value: z
          .union([scalarFilterValueSchema, z.array(scalarFilterValueSchema)])
          .nullable()
          .optional(),
      }),
    )
    .optional(),
  search: z.string().max(256).optional(),
});
export type QueryDraftOutputRowsBodyInput = z.infer<typeof queryDraftOutputRowsBodySchema>;
