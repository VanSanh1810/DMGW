import { EntityStatus, TransformationRunMode, TransformationRunStatus } from '@dmgw/shared';
import { z } from 'zod';

const bigintId = z.string().regex(/^\d+$/, 'Must be a valid numeric ID');

export const listPipelinesQuerySchema = z.object({
  projectId: bigintId,
  status: z.nativeEnum(EntityStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).optional(),
});
export type ListPipelinesQueryInput = z.infer<typeof listPipelinesQuerySchema>;

export const createPipelineBodySchema = z.object({
  projectId: bigintId,
  code: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(255),
  description: z.string().max(4000).nullable().optional(),
});
export type CreatePipelineBodyInput = z.infer<typeof createPipelineBodySchema>;

export const updatePipelineBodySchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  description: z.string().max(4000).nullable().optional(),
  status: z.nativeEnum(EntityStatus).optional(),
});
export type UpdatePipelineBodyInput = z.infer<typeof updatePipelineBodySchema>;

export const createTransformerNodeBodySchema = z.object({
  nodeKey: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(255),
  posX: z.number().finite().optional(),
  posY: z.number().finite().optional(),
});
export type CreateTransformerNodeBodyInput = z.infer<typeof createTransformerNodeBodySchema>;

export const listTransformationVersionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).optional(),
});
export type ListTransformationVersionsQueryInput = z.infer<
  typeof listTransformationVersionsQuerySchema
>;

export const createTransformationVersionBodySchema = z.object({
  sourceCode: z.string().refine((v) => v.trim().length > 0, 'sourceCode must not be empty'),
  runtimeImageId: bigintId,
  dependencyManifest: z.record(z.string(), z.string()),
  inputContract: z.record(
    z.string(),
    z.object({
      datasetId: bigintId,
      description: z.string().max(1000).optional(),
    }),
  ),
  outputContract: z.record(
    z.string(),
    z.object({
      targetDatasetId: bigintId,
      expectedSchemaVersionId: bigintId.nullable().optional(),
      description: z.string().max(1000).optional(),
    }),
  ),
});
export type CreateTransformationVersionBodyInput = z.infer<
  typeof createTransformationVersionBodySchema
>;

export const execTestTransformationBodySchema = z.object({
  transformationVersionId: bigintId.optional(),
  inputVersions: z.record(z.string(), bigintId),
  parameters: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type ExecTestTransformationBodyInput = z.infer<typeof execTestTransformationBodySchema>;

export const listTransformationRunsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).optional(),
  status: z.nativeEnum(TransformationRunStatus).optional(),
  runMode: z.nativeEnum(TransformationRunMode).optional(),
});
export type ListTransformationRunsQueryInput = z.infer<typeof listTransformationRunsQuerySchema>;

export const getTransformationRunLogsQuerySchema = z.object({
  afterOffset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export type GetTransformationRunLogsQueryInput = z.infer<
  typeof getTransformationRunLogsQuerySchema
>;
