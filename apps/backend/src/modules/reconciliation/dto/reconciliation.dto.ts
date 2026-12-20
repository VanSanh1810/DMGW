import {
  ReconciliationClassification,
  ReconciliationConflictStatus,
  ReconciliationStatus,
} from '@dmgw/shared';
import { z } from 'zod';

const bigintId = z.string().regex(/^\d+$/);

export const listReconciliationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(ReconciliationStatus).optional(),
});

export const listConflictsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(ReconciliationConflictStatus).optional(),
});

export const queryReconciliationItemsBodySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).optional(),
  classifications: z.array(z.nativeEnum(ReconciliationClassification)).optional(),
  searchBusinessKey: z.string().max(256).optional(),
  sort: z
    .array(
      z.object({
        field: z.enum(['businessKey', 'classification']),
        direction: z.enum(['ASC', 'DESC']),
      }),
    )
    .optional(),
  filters: z
    .array(
      z.object({
        field: z.enum(['classification', 'businessKey', 'businessKeyHash']),
        op: z.enum(['EQ', 'IN', 'CONTAINS']),
        value: z.union([z.string(), z.array(z.string()).min(1)]),
      }),
    )
    .optional(),
});

export const resolveConflictsBodySchema = z.object({
  resolutions: z
    .array(
      z.object({
        conflictId: bigintId,
        resolutionValue: z
          .unknown()
          .refine((v) => v !== undefined, 'resolutionValue is required (null is allowed)'),
        resolutionReason: z.string().trim().min(1).max(2000),
      }),
    )
    .min(1)
    .max(500)
    .superRefine((items, ctx) => {
      const seen = new Set<string>();
      items.forEach((item, index) => {
        if (seen.has(item.conflictId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, 'conflictId'],
            message: `Duplicate conflictId '${item.conflictId}' in resolutions.`,
          });
        } else {
          seen.add(item.conflictId);
        }
      });
    }),
});
