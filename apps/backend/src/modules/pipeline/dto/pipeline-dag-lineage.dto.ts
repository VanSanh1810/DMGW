import { PipelineEdgeRole, PipelineNodeType } from '@dmgw/shared';
import { z } from 'zod';

const bigintId = z.string().regex(/^\d+$/, 'Must be a valid numeric ID');

export const getPipelineGraphQuerySchema = z.object({
  versionId: bigintId.optional(),
});
export type GetPipelineGraphQueryInput = z.infer<typeof getPipelineGraphQuerySchema>;

export const savePipelineGraphNodeSchema = z.object({
  nodeKey: z.string().trim().min(1).max(64),
  nodeType: z.nativeEnum(PipelineNodeType),
  name: z.string().trim().min(1).max(255),
  datasetId: bigintId.nullable().optional(),
  transformationVersionId: bigintId.nullable().optional(),
  posX: z.number().finite().optional(),
  posY: z.number().finite().optional(),
  configSnapshot: z.record(z.string(), z.unknown()).nullable().optional(),
});

export const savePipelineGraphEdgeSchema = z.object({
  sourceNodeKey: z.string().trim().min(1).max(64),
  targetNodeKey: z.string().trim().min(1).max(64),
  edgeRole: z.nativeEnum(PipelineEdgeRole).optional(),
  contractKey: z.string().trim().max(128).nullable().optional(),
});

export const savePipelineGraphBodySchema = z.object({
  nodes: z.array(savePipelineGraphNodeSchema),
  edges: z.array(savePipelineGraphEdgeSchema),
  changeNote: z.string().trim().max(2000).nullable().optional(),
});
export type SavePipelineGraphBodyInput = z.infer<typeof savePipelineGraphBodySchema>;

export const updatePipelineLayoutBodySchema = z.object({
  positions: z
    .array(
      z
        .object({
          nodeId: bigintId.optional(),
          nodeKey: z.string().trim().min(1).max(64).optional(),
          posX: z.number().finite(),
          posY: z.number().finite(),
        })
        .refine((p) => Boolean(p.nodeId || p.nodeKey), 'Either nodeId or nodeKey is required'),
    )
    .min(1),
});
export type UpdatePipelineLayoutBodyInput = z.infer<typeof updatePipelineLayoutBodySchema>;

export const listPipelineVersionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).optional(),
});
export type ListPipelineVersionsQueryInput = z.infer<typeof listPipelineVersionsQuerySchema>;

export const restorePipelineVersionBodySchema = z.object({
  changeNote: z.string().trim().max(2000).nullable().optional(),
});
export type RestorePipelineVersionBodyInput = z.infer<typeof restorePipelineVersionBodySchema>;

export const listTransformerExecutionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).optional(),
});
export type ListTransformerExecutionsQueryInput = z.infer<
  typeof listTransformerExecutionsQuerySchema
>;

export const listExecutionsQuerySchema = z.object({
  projectId: bigintId,
  pipelineId: bigintId.optional(),
  transformerNodeId: bigintId.optional(),
  datasetId: bigintId.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).optional(),
});
export type ListExecutionsQueryInput = z.infer<typeof listExecutionsQuerySchema>;

export const expandLineageBodySchema = z.object({
  datasetVersionId: bigintId,
  direction: z.enum(['UPSTREAM', 'DOWNSTREAM', 'BOTH']).default('UPSTREAM'),
  cursor: z.string().min(1).nullable().optional(),
  limit: z.coerce.number().int().min(1).optional(),
  visitedVersionIds: z.array(bigintId).optional(),
  currentDepth: z.coerce.number().int().min(0).default(0),
});
export type ExpandLineageBodyInput = z.infer<typeof expandLineageBodySchema>;
