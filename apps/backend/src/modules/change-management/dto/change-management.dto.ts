import {
  ChangeItemType,
  ChangeRequestSourceType,
  ChangeRequestStatus,
  ChangeSetStatus,
  DeleteCandidateDecision,
  ReconciliationClassification,
} from '@dmgw/shared';
import { z } from 'zod';

const bigintId = z.string().regex(/^\d+$/);

export const listChangeRequestsQuerySchema = z.object({
  datasetId: bigintId,
  baseDatasetVersionId: z.union([bigintId, z.literal('null')]).optional(),
  status: z.nativeEnum(ChangeRequestStatus).optional(),
  sourceType: z.nativeEnum(ChangeRequestSourceType).optional(),
  requesterId: bigintId.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const upsertManualCrItemSchema = z.object({
  businessKeyValues: z
    .record(z.string(), z.unknown())
    .refine((v) => Object.keys(v).length > 0, 'businessKeyValues must not be empty'),
  changeType: z.nativeEnum(ChangeItemType),
  fieldName: z.string().trim().min(1).max(128).nullable().optional(),
  proposedValue: z.unknown().optional(),
  oldValue: z.unknown().optional(),
  source: z.string().trim().min(1).max(50).optional(),
  reason: z.string().trim().max(2000).nullable().optional(),
});

export const createChangeRequestBodySchema = z.object({
  datasetId: bigintId,
  requestReason: z.string().trim().min(1).max(2000),
  items: z.array(upsertManualCrItemSchema).max(500).optional(),
});

export const updateChangeRequestBodySchema = z.object({
  requestReason: z.string().trim().min(1).max(2000),
});

export const addChangeRequestItemsBodySchema = z.object({
  items: z.array(upsertManualCrItemSchema).min(1).max(500),
});

export const queryChangeRequestItemsBodySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).optional(),
  changeTypes: z
    .array(z.union([z.nativeEnum(ChangeItemType), z.nativeEnum(ReconciliationClassification)]))
    .optional(),
  searchBusinessKey: z.string().max(256).optional(),
  includeUnchanged: z.boolean().optional(),
  sort: z
    .array(
      z.object({
        field: z.enum(['businessKey', 'changeType', 'createdAt']),
        direction: z.enum(['ASC', 'DESC']),
      }),
    )
    .optional(),
  filters: z
    .array(
      z.object({
        field: z.enum(['changeType', 'businessKey', 'businessKeyHash', 'fieldName']),
        op: z.enum(['EQ', 'IN', 'CONTAINS']),
        value: z.union([z.string(), z.array(z.string()).min(1)]),
      }),
    )
    .optional(),
});

export const decideDeleteCandidatesBodySchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('BULK'),
    decision: z.nativeEnum(DeleteCandidateDecision),
    reason: z.string().trim().max(2000).nullable().optional(),
    clearIndividualOverrides: z.boolean().optional(),
  }),
  z.object({
    mode: z.literal('INDIVIDUAL'),
    decisions: z
      .array(
        z.object({
          businessKeyValues: z
            .record(z.string(), z.unknown())
            .refine((v) => Object.keys(v).length > 0, 'businessKeyValues must not be empty'),
          decision: z.nativeEnum(DeleteCandidateDecision),
          reason: z.string().trim().max(2000).nullable().optional(),
        }),
      )
      .min(1)
      .max(500),
  }),
]);

export const rejectReasonBodySchema = z.object({
  reason: z.string().trim().min(1).max(2000),
});

export const approveActionBodySchema = z
  .object({
    reason: z.string().trim().max(2000).nullable().optional(),
  })
  .optional()
  .default({});

export const listChangeSetsQuerySchema = z.object({
  datasetId: bigintId,
  baseDatasetVersionId: z.union([bigintId, z.literal('null')]).optional(),
  status: z.nativeEnum(ChangeSetStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const createChangeSetBodySchema = z.object({
  datasetId: bigintId,
  baseDatasetVersionId: bigintId.nullable().optional(),
  changeRequestIds: z.array(bigintId).max(500).optional(),
  bundleAllEligible: z.boolean().optional(),
});

export const addChangeSetMembersBodySchema = z.object({
  changeRequestIds: z.array(bigintId).min(1).max(500),
});

export const rejectChangeSetMemberBodySchema = z.object({
  changeRequestId: bigintId,
  reason: z.string().trim().min(1).max(2000),
});
