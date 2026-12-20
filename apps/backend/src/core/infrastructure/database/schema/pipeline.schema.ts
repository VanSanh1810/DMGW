/**
 * Module ownership: pipeline (15 tables)
 * Tables: pipelines, pipeline_versions, pipeline_nodes, transformations,
 *         transformation_versions, pipeline_version_nodes, pipeline_version_edges,
 *         transformation_runs, transformation_run_logs, transformation_drafts,
 *         transformation_draft_inputs, transformation_draft_outputs,
 *         executions, execution_inputs, execution_outputs
 * PROTECTED CORE FILE — Do not modify without Orchestrator/Human approval.
 */
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  char,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { bigintId, bigintIdentityPk } from './column-types';
import { runtimeImages } from './config.schema';
import { datasets, datasetSchemaVersions } from './dataset.schema';
import { users } from './iam.schema';
import { datasetVersions } from './versioning.schema';
import { projects } from './workspace.schema';

export const pipelines = pgTable(
  'pipelines',
  {
    id: bigintIdentityPk('id').primaryKey(),
    projectId: bigintId('project_id')
      .notNull()
      .references(() => projects.id),
    code: varchar('code', { length: 64 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    activeVersionId: bigintId('active_version_id'), // Deferred FK -> pipeline_versions(id)
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_pipelines_project_code_active')
      .on(table.projectId, table.code)
      .where(sql`${table.status} != 'ARCHIVED'`),
    check('chk_pipelines_status', sql`${table.status} IN ('ACTIVE', 'ARCHIVED')`),
  ],
);

export const pipelineVersions = pgTable(
  'pipeline_versions',
  {
    id: bigintIdentityPk('id').primaryKey(),
    pipelineId: bigintId('pipeline_id')
      .notNull()
      .references(() => pipelines.id),
    versionNumber: integer('version_number').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    restoredFromVersionId: bigintId('restored_from_version_id').references(
      (): AnyPgColumn => pipelineVersions.id,
    ),
    changeNote: text('change_note'),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_pipeline_versions_pipeline_ver').on(table.pipelineId, table.versionNumber),
    uniqueIndex('uq_pipeline_versions_active')
      .on(table.pipelineId)
      .where(sql`${table.status} = 'ACTIVE'`),
    check('chk_pipeline_versions_status', sql`${table.status} IN ('ACTIVE', 'ARCHIVED')`),
  ],
);

export const pipelineNodes = pgTable(
  'pipeline_nodes',
  {
    id: bigintIdentityPk('id').primaryKey(),
    pipelineId: bigintId('pipeline_id')
      .notNull()
      .references(() => pipelines.id),
    nodeKey: varchar('node_key', { length: 64 }).notNull(),
    nodeType: varchar('node_type', { length: 20 }).notNull(),
    datasetId: bigintId('dataset_id').references(() => datasets.id),
    name: varchar('name', { length: 255 }).notNull(),
    posX: doublePrecision('pos_x').notNull().default(0),
    posY: doublePrecision('pos_y').notNull().default(0),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_pipeline_nodes_pipeline_key').on(table.pipelineId, table.nodeKey),
    check('chk_pipeline_nodes_type', sql`${table.nodeType} IN ('DATA_NODE', 'TRANSFORMER_NODE')`),
    check('chk_pipeline_nodes_status', sql`${table.status} IN ('ACTIVE', 'ARCHIVED')`),
    check(
      'chk_pipeline_nodes_dataset_fk',
      sql`(${table.nodeType} = 'DATA_NODE' AND ${table.datasetId} IS NOT NULL) OR (${table.nodeType} = 'TRANSFORMER_NODE' AND ${table.datasetId} IS NULL)`,
    ),
  ],
);

export const transformations = pgTable('transformations', {
  id: bigintIdentityPk('id').primaryKey(),
  transformerNodeId: bigintId('transformer_node_id')
    .notNull()
    .unique()
    .references(() => pipelineNodes.id),
  latestVersionId: bigintId('latest_version_id'), // Deferred FK -> transformation_versions(id)
  createdBy: bigintId('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const transformationVersions = pgTable(
  'transformation_versions',
  {
    id: bigintIdentityPk('id').primaryKey(),
    transformationId: bigintId('transformation_id')
      .notNull()
      .references(() => transformations.id),
    versionNumber: integer('version_number').notNull(),
    sourceCode: text('source_code').notNull(),
    runtimeImageId: bigintId('runtime_image_id')
      .notNull()
      .references(() => runtimeImages.id),
    runtimeImageTag: varchar('runtime_image_tag', { length: 128 }).notNull(),
    dependencyManifest: jsonb('dependency_manifest').notNull(),
    inputContract: jsonb('input_contract').notNull(),
    outputContract: jsonb('output_contract').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    createdBy: bigintId('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_transformation_versions_trans_ver').on(table.transformationId, table.versionNumber),
    check('chk_transformation_versions_status', sql`${table.status} IN ('ACTIVE', 'ARCHIVED')`),
  ],
);

export const pipelineVersionNodes = pgTable(
  'pipeline_version_nodes',
  {
    id: bigintIdentityPk('id').primaryKey(),
    pipelineVersionId: bigintId('pipeline_version_id')
      .notNull()
      .references(() => pipelineVersions.id),
    pipelineNodeId: bigintId('pipeline_node_id')
      .notNull()
      .references(() => pipelineNodes.id),
    nodeType: varchar('node_type', { length: 20 }).notNull(),
    datasetId: bigintId('dataset_id').references(() => datasets.id),
    transformationVersionId: bigintId('transformation_version_id').references(
      () => transformationVersions.id,
    ),
    nodeName: varchar('node_name', { length: 255 }).notNull(),
    configSnapshot: jsonb('config_snapshot'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_pipeline_version_nodes_ver_node').on(table.pipelineVersionId, table.pipelineNodeId),
    check(
      'chk_pipeline_version_nodes_type',
      sql`${table.nodeType} IN ('DATA_NODE', 'TRANSFORMER_NODE')`,
    ),
    check(
      'chk_pipeline_version_nodes_refs',
      sql`(${table.nodeType} = 'DATA_NODE' AND ${table.datasetId} IS NOT NULL AND ${table.transformationVersionId} IS NULL) OR (${table.nodeType} = 'TRANSFORMER_NODE' AND ${table.datasetId} IS NULL)`,
    ),
  ],
);

export const pipelineVersionEdges = pgTable(
  'pipeline_version_edges',
  {
    id: bigintIdentityPk('id').primaryKey(),
    pipelineVersionId: bigintId('pipeline_version_id')
      .notNull()
      .references(() => pipelineVersions.id),
    sourceNodeId: bigintId('source_node_id')
      .notNull()
      .references(() => pipelineNodes.id),
    targetNodeId: bigintId('target_node_id')
      .notNull()
      .references(() => pipelineNodes.id),
    edgeRole: varchar('edge_role', { length: 20 }).notNull(),
    contractKey: varchar('contract_key', { length: 128 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_pipeline_version_edges_key').on(
      table.pipelineVersionId,
      table.sourceNodeId,
      table.targetNodeId,
      sql`COALESCE(${table.contractKey}, '')`,
    ),
    check('chk_pipeline_version_edges_role', sql`${table.edgeRole} IN ('INPUT', 'OUTPUT')`),
    check('chk_pipeline_version_edges_no_self', sql`${table.sourceNodeId} != ${table.targetNodeId}`),
  ],
);

export const transformationRuns = pgTable(
  'transformation_runs',
  {
    id: bigintIdentityPk('id').primaryKey(),
    pipelineVersionId: bigintId('pipeline_version_id')
      .notNull()
      .references(() => pipelineVersions.id),
    transformerNodeId: bigintId('transformer_node_id')
      .notNull()
      .references(() => pipelineNodes.id),
    transformationVersionId: bigintId('transformation_version_id')
      .notNull()
      .references(() => transformationVersions.id),
    runMode: varchar('run_mode', { length: 20 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('QUEUED'),
    inputVersionsSnapshot: jsonb('input_versions_snapshot').notNull(),
    parameters: jsonb('parameters'),
    bullmqJobId: varchar('bullmq_job_id', { length: 128 }),
    containerId: varchar('container_id', { length: 128 }),
    errorSummary: text('error_summary'),
    triggeredBy: bigintId('triggered_by')
      .notNull()
      .references(() => users.id),
    queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_transformation_runs_node_queued').on(table.transformerNodeId, table.queuedAt),
    index('idx_transformation_runs_active')
      .on(table.status)
      .where(sql`${table.status} IN ('QUEUED', 'RUNNING', 'CANCELLING')`),
    check('chk_transformation_runs_mode', sql`${table.runMode} IN ('EXEC_TEST', 'EXECUTE')`),
    check(
      'chk_transformation_runs_status',
      sql`${table.status} IN ('QUEUED', 'RUNNING', 'CANCELLING', 'SUCCESS', 'FAILED', 'TIMEOUT', 'CANCELLED', 'SYSTEM_ERROR')`,
    ),
  ],
);

export const transformationRunLogs = pgTable(
  'transformation_run_logs',
  {
    id: bigintIdentityPk('id').primaryKey(),
    transformationRunId: bigintId('transformation_run_id')
      .notNull()
      .references(() => transformationRuns.id, { onDelete: 'cascade' }),
    seqOffset: integer('seq_offset').notNull(),
    streamType: varchar('stream_type', { length: 10 }).notNull(),
    content: text('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('uq_transformation_run_logs_run_offset').on(table.transformationRunId, table.seqOffset),
    index('idx_transformation_run_logs_created_at').on(table.createdAt),
    check('chk_transformation_run_logs_stream', sql`${table.streamType} IN ('STDOUT', 'STDERR')`),
  ],
);

export const transformationDrafts = pgTable('transformation_drafts', {
  id: bigintIdentityPk('id').primaryKey(),
  transformerNodeId: bigintId('transformer_node_id')
    .notNull()
    .unique()
    .references(() => pipelineNodes.id),
  sourceRunId: bigintId('source_run_id')
    .notNull()
    .references(() => transformationRuns.id),
  pipelineVersionId: bigintId('pipeline_version_id')
    .notNull()
    .references(() => pipelineVersions.id),
  transformationVersionId: bigintId('transformation_version_id')
    .notNull()
    .references(() => transformationVersions.id),
  runtimeImageTag: varchar('runtime_image_tag', { length: 128 }).notNull(),
  dependencyManifest: jsonb('dependency_manifest').notNull(),
  parameters: jsonb('parameters'),
  outputValidationResult: jsonb('output_validation_result').notNull(),
  createdBy: bigintId('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const transformationDraftInputs = pgTable(
  'transformation_draft_inputs',
  {
    id: bigintIdentityPk('id').primaryKey(),
    draftId: bigintId('draft_id')
      .notNull()
      .references(() => transformationDrafts.id, { onDelete: 'cascade' }),
    inputName: varchar('input_name', { length: 128 }).notNull(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    datasetVersionId: bigintId('dataset_version_id')
      .notNull()
      .references(() => datasetVersions.id),
  },
  (table) => [unique('uq_transformation_draft_inputs_name').on(table.draftId, table.inputName)],
);

export const transformationDraftOutputs = pgTable(
  'transformation_draft_outputs',
  {
    id: bigintIdentityPk('id').primaryKey(),
    draftId: bigintId('draft_id')
      .notNull()
      .references(() => transformationDrafts.id, { onDelete: 'cascade' }),
    outputName: varchar('output_name', { length: 128 }).notNull(),
    targetDatasetId: bigintId('target_dataset_id')
      .notNull()
      .references(() => datasets.id),
    expectedBaseVersionId: bigintId('expected_base_version_id').references(
      () => datasetVersions.id,
    ),
    validatedSchemaVersionId: bigintId('validated_schema_version_id')
      .notNull()
      .references(() => datasetSchemaVersions.id),
    artifactS3Key: varchar('artifact_s3_key', { length: 1024 }).notNull(),
    contentHash: char('content_hash', { length: 64 }).notNull(),
    recordCount: integer('record_count').notNull(),
    validationSummary: jsonb('validation_summary'),
  },
  (table) => [
    unique('uq_transformation_draft_outputs_name').on(table.draftId, table.outputName),
    check('chk_transformation_draft_outputs_records', sql`${table.recordCount} >= 0`),
  ],
);

export const executions = pgTable(
  'executions',
  {
    id: bigintIdentityPk('id').primaryKey(),
    pipelineVersionId: bigintId('pipeline_version_id')
      .notNull()
      .references(() => pipelineVersions.id),
    transformerNodeId: bigintId('transformer_node_id')
      .notNull()
      .references(() => pipelineNodes.id),
    transformationVersionId: bigintId('transformation_version_id')
      .notNull()
      .references(() => transformationVersions.id),
    sourceRunId: bigintId('source_run_id').references(() => transformationRuns.id),
    runtimeImageTag: varchar('runtime_image_tag', { length: 128 }).notNull(),
    dependencyManifest: jsonb('dependency_manifest').notNull(),
    parameters: jsonb('parameters'),
    publishedBy: bigintId('published_by')
      .notNull()
      .references(() => users.id),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_executions_node_published').on(table.transformerNodeId, table.publishedAt)],
);

export const executionInputs = pgTable(
  'execution_inputs',
  {
    id: bigintIdentityPk('id').primaryKey(),
    executionId: bigintId('execution_id')
      .notNull()
      .references(() => executions.id),
    inputName: varchar('input_name', { length: 128 }).notNull(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    datasetVersionId: bigintId('dataset_version_id')
      .notNull()
      .references(() => datasetVersions.id),
  },
  (table) => [
    unique('uq_execution_inputs_name').on(table.executionId, table.inputName),
    index('idx_execution_inputs_version').on(table.datasetVersionId),
  ],
);

export const executionOutputs = pgTable(
  'execution_outputs',
  {
    id: bigintIdentityPk('id').primaryKey(),
    executionId: bigintId('execution_id')
      .notNull()
      .references(() => executions.id),
    outputName: varchar('output_name', { length: 128 }).notNull(),
    datasetId: bigintId('dataset_id')
      .notNull()
      .references(() => datasets.id),
    datasetVersionId: bigintId('dataset_version_id')
      .notNull()
      .unique()
      .references(() => datasetVersions.id),
  },
  (table) => [unique('uq_execution_outputs_name').on(table.executionId, table.outputName)],
);
