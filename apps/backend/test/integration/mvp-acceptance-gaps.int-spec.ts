import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import {
  ChangeItemType,
  type CrApplyJobPayload,
  DataBatchStatus,
  DatasetVersionOperationType,
  ImportMode,
  type IntakeJobPayload,
  PipelineEdgeRole,
  PipelineNodeType,
  ReconciliationClassification,
  type ReconciliationJobPayload,
  RoleCode,
  SchemaFieldDataType,
  SystemConfigKey,
  type TransformRunJobPayload,
  TransformationRunStatus,
} from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { getEnv } from '../../src/core/config/env';
import { DatabaseService } from '../../src/core/infrastructure/database/database.service';
import { DuckDbEphemeralFactory } from '../../src/core/infrastructure/duckdb/duckdb.module';
import { QueueProducerService } from '../../src/core/infrastructure/queue/queue.module';
import { S3Service } from '../../src/core/infrastructure/s3/s3.module';
import {
  SANDBOX_RUNNER_PORT,
  type SandboxRunnerPort,
} from '../../src/core/infrastructure/sandbox/sandbox-runner.port';
import { ChangeManagementWorkerService } from '../../src/modules/change-management/services/change-management-worker.service';
import { DatasetFacade } from '../../src/modules/dataset/facades/dataset.facade';
import { IntakeWorkerService } from '../../src/modules/intake/services/intake-worker.service';
import { PipelineWorkerService } from '../../src/modules/pipeline/services/pipeline-worker.service';
import { ReconciliationWorkerService } from '../../src/modules/reconciliation/services/reconciliation-worker.service';
import { VersioningFacade } from '../../src/modules/versioning/facades/versioning.facade';
import { WorkerAppModule } from '../../src/worker.module';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

jest.setTimeout(180_000);

type TestUser = { id: string; email: string; token: string };

const PASSTHROUGH_TRANSFORM_CODE = [
  'import pandas as pd',
  'def transform(inputs, context):',
  '    df = inputs["in_src"].copy()',
  '    return {"out_dst": df}',
].join('\n');

describe('MVP Acceptance Gaps — AC-12 Deleted BK Re-Import & AC-22 Lineage Immutability (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let intakeWorker: IntakeWorkerService;
  let recWorker: ReconciliationWorkerService;
  let cmWorker: ChangeManagementWorkerService;
  let pipelineWorker: PipelineWorkerService;
  let sandboxRunner: SandboxRunnerPort;
  let duckDbFactory: DuckDbEphemeralFactory;
  let versioningFacade: VersioningFacade;
  let datasetFacade: DatasetFacade;
  let workerDbService: DatabaseService;
  let s3Service: S3Service;
  let pool: Pool;

  let adminToken: string;
  let orgId: string;
  let projectId: string;
  let rolesByCode: Map<string, string>;

  let projAdmin: TestUser;
  let projOperator: TestUser;
  let projRequester: TestUser;
  let projApprover: TestUser;

  let runtimeImageId: string;
  let pandasAllowedVersion: string;

  const s3KeysToCleanup: string[] = [];
  const createdRunIds = new Set<string>();
  const enqueuedDataHeavyJobs: Array<{ name: string; payload: unknown }> = [];
  const enqueuedTransformJobs: Array<{ name: string; payload: TransformRunJobPayload }> = [];

  async function createProjectUser(
    email: string,
    fullName: string,
    roleCodes: RoleCode[],
  ): Promise<TestUser> {
    const user = (
      await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ email, fullName, password: 'Password123!' })
        .expect(201)
    ).body.data as { id: string; email: string };

    const orgMember = (
      await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/members`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userId: user.id, roleIds: [rolesByCode.get(RoleCode.ORG_ADMIN)!] })
        .expect(201)
    ).body.data as { id: string };

    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/members/${orgMember.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roleIds: [] })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: user.id, roleIds: roleCodes.map((c) => rolesByCode.get(c)!) })
      .expect(201);

    const token = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'Password123!' })
        .expect(200)
    ).body.data.accessToken as string;

    return { id: user.id, email: user.email, token };
  }

  async function createDatasetWithSchema(code: string, name: string) {
    const datasetId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${projAdmin.token}`)
        .send({ projectId, code, name, domainType: 'MASTER' })
        .expect(201)
    ).body.data.id as string;

    const schemaId = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${projAdmin.token}`)
        .send({
          businessKeyColumns: ['bk'],
          fieldsDefinition: [
            { name: 'bk', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'val', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
          ],
        })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${schemaId}/activate`)
      .set('Authorization', `Bearer ${projAdmin.token}`)
      .expect(200);

    return { datasetId, schemaId };
  }

  async function seedParquetV1(
    datasetId: string,
    schemaVersionId: string,
    rowsSql: string,
    recordCount: number,
  ): Promise<string> {
    const s3Key = `tests/${testDb.dbName}/ac-gaps/${datasetId}/${randomUUID()}.parquet`;
    const uploaded = await duckDbFactory.runWithEphemeralDb(
      `seed-ac-${datasetId}-${randomUUID().slice(0, 8)}-${testDb.dbName}`,
      async ({ conn, jobDir }) => {
        const parquetPath = path.join(jobDir, 'v1.parquet');
        const escaped = parquetPath.replace(/\\/g, '/').replace(/'/g, "''");
        await conn.run(`COPY (${rowsSql}) TO '${escaped}' (FORMAT PARQUET);`);
        return s3Service.uploadFileFromPath(s3Key, parquetPath, 'application/octet-stream');
      },
    );
    s3KeysToCleanup.push(s3Key);

    const crId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${projRequester.token}`)
        .send({ datasetId, requestReason: 'Seed v1' })
        .expect(201)
    ).body.data.id as string;

    const published = await workerDbService.withTransaction(async (tx) => {
      const res = await versioningFacade.publishVersion(
        {
          datasetId,
          parentVersionId: null,
          schemaVersionId,
          operationType: DatasetVersionOperationType.CR_APPLY,
          sourceChangeRequestId: crId,
          s3Key,
          contentHash: uploaded.checksumSha256,
          recordCount,
          changeSummary: { inserted: recordCount, updated: 0, deleted: 0 },
          createdBy: projAdmin.id,
        },
        tx,
      );
      await datasetFacade.finalizePublishedVersionOnDataset(
        { datasetId, newVersionId: res.version.id },
        tx,
      );
      return res;
    });
    return published.version.id;
  }

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    pool = new Pool({ connectionString: testDb.databaseUrl });

    const mockQueueProducer = {
      enqueueDataHeavy: jest.fn(async (name: string, payload: unknown, opts?: Record<string, unknown>) => {
        enqueuedDataHeavyJobs.push({ name, payload });
        return String(opts?.jobId ?? 'mock-dh');
      }),
      enqueueTransformExec: jest.fn(
        async (name: string, payload: TransformRunJobPayload, opts?: Record<string, unknown>) => {
          enqueuedTransformJobs.push({ name, payload });
          return String(opts?.jobId ?? 'mock-tx');
        },
      ),
      enqueueMaintenance: jest.fn(async () => 'mock-maint'),
    };

    const apiModuleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useFactory({ factory: () => new DatabaseService({ connectionString: testDb.databaseUrl }) })
      .overrideProvider(QueueProducerService)
      .useValue(mockQueueProducer)
      .compile();

    app = apiModuleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    await app.init();

    workerModuleRef = await Test.createTestingModule({ imports: [WorkerAppModule] })
      .overrideProvider(DatabaseService)
      .useFactory({ factory: () => new DatabaseService({ connectionString: testDb.databaseUrl }) })
      .compile();

    intakeWorker = workerModuleRef.get(IntakeWorkerService);
    recWorker = workerModuleRef.get(ReconciliationWorkerService);
    cmWorker = workerModuleRef.get(ChangeManagementWorkerService);
    pipelineWorker = workerModuleRef.get(PipelineWorkerService);
    sandboxRunner = workerModuleRef.get<SandboxRunnerPort>(SANDBOX_RUNNER_PORT);
    duckDbFactory = workerModuleRef.get(DuckDbEphemeralFactory);
    versioningFacade = workerModuleRef.get(VersioningFacade);
    datasetFacade = workerModuleRef.get(DatasetFacade);
    workerDbService = workerModuleRef.get(DatabaseService);
    s3Service = workerModuleRef.get(S3Service);

    const env = getEnv();
    adminToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: env.BOOTSTRAP_ADMIN_EMAIL, password: env.BOOTSTRAP_ADMIN_PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;

    const roles = (
      await request(app.getHttpServer())
        .get('/api/v1/roles')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200)
    ).body.data as Array<{ id: string; code: string }>;
    rolesByCode = new Map(roles.map((r) => [r.code, r.id]));

    orgId = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ORG_P8_AC', name: 'Phase 8 AC Gaps Org' })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [rolesByCode.get(RoleCode.ORG_ADMIN)!] })
      .expect(201);

    projectId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_P8_AC', name: 'Phase 8 AC Gaps Project' })
        .expect(201)
    ).body.data.id as string;

    projAdmin = await createProjectUser('p8-ac-admin@dmgw.local', 'P8 AC Admin', [
      RoleCode.PROJECT_ADMIN,
    ]);
    projOperator = await createProjectUser('p8-ac-op@dmgw.local', 'P8 AC Operator', [
      RoleCode.DATA_OPERATOR,
    ]);
    projRequester = await createProjectUser('p8-ac-req@dmgw.local', 'P8 AC Requester', [
      RoleCode.DATA_REQUESTER,
    ]);
    projApprover = await createProjectUser('p8-ac-appr@dmgw.local', 'P8 AC Approver', [
      RoleCode.APPROVER,
    ]);

    // Windows 8 GB RAM safety: cap sandbox resources to 0.5 vCPU & 0.5 GB RAM
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${projectId}/config`)
      .set('Authorization', `Bearer ${projAdmin.token}`)
      .send({
        configs: [
          { configKey: SystemConfigKey.SANDBOX_MAX_VCPU, configValue: 0.5 },
          { configKey: SystemConfigKey.SANDBOX_MAX_MEMORY_GB, configValue: 0.5 },
        ],
      })
      .expect(200);

    const images = (
      await request(app.getHttpServer())
        .get('/api/v1/runtime-images')
        .set('Authorization', `Bearer ${projAdmin.token}`)
        .expect(200)
    ).body.data as Array<{
      id: string;
      imageTag: string;
      allowedPackages: Record<string, string>;
    }>;
    const defaultImg = images.find((img) => img.imageTag === 'dmgw-py-runtime:1.0.0');
    expect(defaultImg).toBeDefined();
    runtimeImageId = defaultImg!.id;
    pandasAllowedVersion = defaultImg!.allowedPackages.pandas!;
  });

  afterAll(async () => {
    if (sandboxRunner) {
      const belongsToSuite = (c: { labels?: Record<string, string> }) =>
        Object.values(c.labels ?? {}).some((v) => v.includes(testDb.dbName));
      const managed = await sandboxRunner.listManagedContainers().catch(() => []);
      for (const c of managed) {
        if (belongsToSuite(c) && c.executionId && createdRunIds.has(c.executionId)) {
          await sandboxRunner.removeContainer(c.id, true).catch(() => undefined);
        }
      }
      const remaining = (await sandboxRunner.listManagedContainers().catch(() => [])).filter(
        belongsToSuite,
      );
      expect(remaining).toHaveLength(0);
    }

    if (pool && s3Service) {
      const [verKeys, batchKeys, diffKeys, draftKeys] = await Promise.all([
        pool.query<{ k: string }>(`SELECT s3_key AS k FROM dataset_versions WHERE s3_key IS NOT NULL`),
        pool.query<{ k: string }>(
          `SELECT raw_file_s3_key AS k FROM data_batches WHERE raw_file_s3_key IS NOT NULL`,
        ),
        pool.query<{ k: string }>(
          `SELECT diff_parquet_s3_key AS k FROM reconciliations WHERE diff_parquet_s3_key IS NOT NULL`,
        ),
        pool.query<{ k: string }>(`SELECT artifact_s3_key AS k FROM transformation_draft_outputs`),
      ]);
      for (const r of [...verKeys.rows, ...batchKeys.rows, ...diffKeys.rows, ...draftKeys.rows]) {
        if (r.k) s3KeysToCleanup.push(r.k);
      }
      for (const key of new Set(s3KeysToCleanup)) {
        await s3Service.deleteObject(key).catch(() => undefined);
      }
    }

    if (workerModuleRef) await workerModuleRef.close();
    if (pool) await pool.end();
    if (app) await app.close();
    if (testDb) await testDb.cleanup();
  });

  it('Scenario 1 (AC-12 clause 2): re-importing a previously deleted Business Key classifies it as INSERT', async () => {
    const { datasetId, schemaId } = await createDatasetWithSchema('DS_AC12', 'AC12 Dataset');
    const dataSourceId = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${projAdmin.token}`)
        .send({ projectId, code: 'SRC_AC12', name: 'AC12 Source', sourceType: 'ERP_EXPORT' })
        .expect(201)
    ).body.data.id as string;

    // Publish v1 with BK-1 and BK-2
    await seedParquetV1(
      datasetId,
      schemaId,
      `SELECT 'BK-1'::VARCHAR AS bk, 'Alpha'::VARCHAR AS val UNION ALL SELECT 'BK-2'::VARCHAR AS bk, 'Beta'::VARCHAR AS val`,
      2,
    );

    // Delete BK-1 via Manual CR -> Submit -> Approve -> Apply => v2 (BK-2 only)
    const crId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${projRequester.token}`)
        .send({ datasetId, requestReason: 'Delete BK-1' })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crId}/items`)
      .set('Authorization', `Bearer ${projRequester.token}`)
      .send({
        items: [{ businessKeyValues: { bk: 'BK-1' }, changeType: ChangeItemType.DELETE }],
      })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crId}/submit`)
      .set('Authorization', `Bearer ${projRequester.token}`)
      .expect(200);

    enqueuedDataHeavyJobs.length = 0;
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crId}/approve`)
      .set('Authorization', `Bearer ${projApprover.token}`)
      .set('Idempotency-Key', `ac12-appr-${randomUUID()}`)
      .send({ reason: 'Approve BK-1 deletion' })
      .expect(202);

    const applyOut = await cmWorker.processChangeRequestApply(
      enqueuedDataHeavyJobs[0]!.payload as CrApplyJobPayload,
      { jobId: `ac12-cr-apply-${testDb.dbName}` },
    );
    expect(applyOut.fencedOut).toBe(false);
    expect(applyOut.versionNumber).toBe(2);

    // Upload new CSV batch containing re-appearing BK-1 + unchanged BK-2
    enqueuedDataHeavyJobs.length = 0;
    const csv = 'bk,val\nBK-1,Alpha-Reborn\nBK-2,Beta\n';
    const importRes = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/imports`)
      .set('Authorization', `Bearer ${projOperator.token}`)
      .set('Idempotency-Key', `ac12-imp-${randomUUID()}`)
      .field('dataSourceId', dataSourceId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', Buffer.from(csv, 'utf8'), 'reimport.csv')
      .expect(202);

    const batchId = importRes.body.data.resourceId as string;
    const intakeOut = await intakeWorker.processBatch(
      enqueuedDataHeavyJobs[0]!.payload as IntakeJobPayload,
      { jobId: `ac12-intake-${testDb.dbName}`, attemptsMade: 0, maxAttempts: 3 },
    );
    expect(intakeOut.status).toBe(DataBatchStatus.VALID);

    // Trigger & run Reconciliation against v2
    enqueuedDataHeavyJobs.length = 0;
    const recRes = await request(app.getHttpServer())
      .post(`/api/v1/imports/${batchId}/reconciliations`)
      .set('Authorization', `Bearer ${projOperator.token}`)
      .set('Idempotency-Key', `ac12-rec-${randomUUID()}`)
      .send({})
      .expect(202);
    const recId = recRes.body.data.resourceId as string;

    const recOut = await recWorker.processReconciliation(
      enqueuedDataHeavyJobs[0]!.payload as ReconciliationJobPayload,
      { jobId: `ac12-rec-${testDb.dbName}`, attemptsMade: 0, maxAttempts: 3 },
    );
    expect(recOut.counts?.insertCount).toBe(1);
    expect(recOut.counts?.unchangedCount).toBe(1);
    expect(recOut.counts?.updateCount).toBe(0);
    expect(recOut.counts?.deleteCandidateCount).toBe(0);

    // Query reconciliation items -> BK-1 classified as INSERT
    const itemsRes = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${recId}/items/query`)
      .set('Authorization', `Bearer ${projOperator.token}`)
      .send({ classifications: [ReconciliationClassification.INSERT] })
      .expect(200);
    expect(itemsRes.body.data.items).toHaveLength(1);
    expect(itemsRes.body.data.items[0].businessKeyValues).toEqual({ bk: 'BK-1' });
    expect(itemsRes.body.data.items[0].classification).toBe(ReconciliationClassification.INSERT);
  });

  it('Scenario 2 (AC-22 immutability clause): published version lineage remains 100% identical after DAG rewiring', async () => {
    const dsA = await createDatasetWithSchema('DS_AC22_A', 'Dataset A');
    const dsB = await createDatasetWithSchema('DS_AC22_B', 'Dataset B');
    const dsAV1Id = await seedParquetV1(
      dsA.datasetId,
      dsA.schemaId,
      `SELECT 'R1'::VARCHAR AS bk, 'Hello'::VARCHAR AS val`,
      1,
    );

    const pipelineId = (
      await request(app.getHttpServer())
        .post('/api/v1/pipelines')
        .set('Authorization', `Bearer ${projOperator.token}`)
        .send({ projectId, code: 'PIPE_AC22', name: 'AC22 Lineage Immutability' })
        .expect(201)
    ).body.data.id as string;

    // Save initial DAG: Dataset A -> Transformer -> Dataset B
    const graphV2 = (
      await request(app.getHttpServer())
        .put(`/api/v1/pipelines/${pipelineId}/graph`)
        .set('Authorization', `Bearer ${projOperator.token}`)
        .send({
          changeNote: 'Initial A -> T1 -> B',
          nodes: [
            { nodeKey: 'ds_a', nodeType: PipelineNodeType.DATA_NODE, name: 'Dataset A', datasetId: dsA.datasetId, posX: 100, posY: 100 },
            { nodeKey: 't1', nodeType: PipelineNodeType.TRANSFORMER_NODE, name: 'T1', posX: 350, posY: 100 },
            { nodeKey: 'ds_b', nodeType: PipelineNodeType.DATA_NODE, name: 'Dataset B', datasetId: dsB.datasetId, posX: 600, posY: 100 },
          ],
          edges: [
            { sourceNodeKey: 'ds_a', targetNodeKey: 't1', edgeRole: PipelineEdgeRole.INPUT, contractKey: 'in_src' },
            { sourceNodeKey: 't1', targetNodeKey: 'ds_b', edgeRole: PipelineEdgeRole.OUTPUT, contractKey: 'out_dst' },
          ],
        })
        .expect(200)
    ).body.data as { nodes: Array<{ id: string; nodeKey: string }> };

    const t1NodeId = graphV2.nodes.find((n) => n.nodeKey === 't1')!.id;

    // Create Transformation Version
    const transVersionId = (
      await request(app.getHttpServer())
        .post(`/api/v1/transformers/${t1NodeId}/versions`)
        .set('Authorization', `Bearer ${projOperator.token}`)
        .send({
          sourceCode: PASSTHROUGH_TRANSFORM_CODE,
          runtimeImageId,
          dependencyManifest: { pandas: pandasAllowedVersion },
          inputContract: { in_src: { datasetId: dsA.datasetId } },
          outputContract: { out_dst: { targetDatasetId: dsB.datasetId } },
        })
        .expect(201)
    ).body.data.id as string;

    // Trigger EXECUTE & run real Docker Sandbox worker
    enqueuedTransformJobs.length = 0;
    const execRes = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${t1NodeId}/execute`)
      .set('Authorization', `Bearer ${projOperator.token}`)
      .set('Idempotency-Key', `ac22-exec-${randomUUID()}`)
      .send({
        transformationVersionId: transVersionId,
        inputVersions: { in_src: dsAV1Id },
      })
      .expect(202);
    const runId = execRes.body.data.resourceId as string;
    createdRunIds.add(runId);

    const runOut = await pipelineWorker.processTransformationRun(
      enqueuedTransformJobs[0]!.payload,
      { jobId: `ac22-exec-${testDb.dbName}`, attemptsMade: 0, maxAttempts: 2 },
    );
    expect(runOut.status).toBe(TransformationRunStatus.SUCCESS);

    // Publish Draft -> Dataset B v1
    const pubRes = await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/publish`)
      .set('Authorization', `Bearer ${projOperator.token}`)
      .set('Idempotency-Key', `ac22-pub-${randomUUID()}`)
      .send({})
      .expect(200);
    const executionId = pubRes.body.data.execution.id as string;
    const bV1Id = pubRes.body.data.publishedOutputs[0].datasetVersionId as string;

    // Fetch lineage BEFORE DAG edit
    const lineageBefore = (
      await request(app.getHttpServer())
        .get(`/api/v1/versions/${bV1Id}/lineage`)
        .set('Authorization', `Bearer ${projOperator.token}`)
        .expect(200)
    ).body.data as {
      initialExpansion: {
        execution: { id: string } | null;
        upstreamNodes: Array<{ datasetVersionId: string; datasetId: string }>;
      };
    };
    expect(lineageBefore.initialExpansion.execution?.id).toBe(executionId);
    expect(lineageBefore.initialExpansion.upstreamNodes.map((n) => n.datasetVersionId)).toEqual([
      dsAV1Id,
    ]);

    // Mutate Pipeline DAG: create Dataset C, rewire C -> T1 -> B (removing Dataset A edge)
    const dsC = await createDatasetWithSchema('DS_AC22_C', 'Dataset C');
    await request(app.getHttpServer())
      .put(`/api/v1/pipelines/${pipelineId}/graph`)
      .set('Authorization', `Bearer ${projOperator.token}`)
      .send({
        changeNote: 'Rewire to C -> T1 -> B (remove Dataset A)',
        nodes: [
          { nodeKey: 'ds_c', nodeType: PipelineNodeType.DATA_NODE, name: 'Dataset C', datasetId: dsC.datasetId, posX: 100, posY: 100 },
          { nodeKey: 't1', nodeType: PipelineNodeType.TRANSFORMER_NODE, name: 'T1', posX: 350, posY: 100 },
          { nodeKey: 'ds_b', nodeType: PipelineNodeType.DATA_NODE, name: 'Dataset B', datasetId: dsB.datasetId, posX: 600, posY: 100 },
        ],
        edges: [
          { sourceNodeKey: 'ds_c', targetNodeKey: 't1', edgeRole: PipelineEdgeRole.INPUT, contractKey: 'in_src' },
          { sourceNodeKey: 't1', targetNodeKey: 'ds_b', edgeRole: PipelineEdgeRole.OUTPUT, contractKey: 'out_dst' },
        ],
      })
      .expect(200);

    // Fetch lineage AFTER DAG edit -> execution.id & upstreamNodes MUST be 100% identical
    const lineageAfter = (
      await request(app.getHttpServer())
        .get(`/api/v1/versions/${bV1Id}/lineage`)
        .set('Authorization', `Bearer ${projOperator.token}`)
        .expect(200)
    ).body.data as {
      initialExpansion: {
        execution: { id: string } | null;
        upstreamNodes: Array<{ datasetVersionId: string; datasetId: string }>;
      };
    };
    expect(lineageAfter.initialExpansion.execution?.id).toBe(executionId);
    expect(lineageAfter.initialExpansion.upstreamNodes).toEqual(
      lineageBefore.initialExpansion.upstreamNodes,
    );
  });
});
