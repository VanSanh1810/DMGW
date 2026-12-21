import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import {
  ArtifactCleanupReason,
  ArtifactCleanupStatus,
  ChangeItemType,
  ChangeRequestStatus,
  type CrApplyJobPayload,
  DatasetVersionOperationType,
  DatasetVersionStatus,
  EXEC_TEST_REDIS_KEY_PREFIX,
  EntityStatus,
  ErrorCode,
  PipelineEdgeRole,
  PipelineNodeType,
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
import { RedisService } from '../../src/core/infrastructure/redis/redis.module';
import { ArtifactCleanupService } from '../../src/core/infrastructure/s3/artifact-cleanup.service';
import { S3Service } from '../../src/core/infrastructure/s3/s3.module';
import {
  SANDBOX_RUNNER_PORT,
  type SandboxRunnerPort,
} from '../../src/core/infrastructure/sandbox/sandbox-runner.port';
import { ChangeManagementWorkerService } from '../../src/modules/change-management/services/change-management-worker.service';
import { DatasetFacade } from '../../src/modules/dataset/facades/dataset.facade';
import { PipelineWorkerService } from '../../src/modules/pipeline/services/pipeline-worker.service';
import { VersioningFacade } from '../../src/modules/versioning/facades/versioning.facade';
import { WorkerAppModule } from '../../src/worker.module';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

jest.setTimeout(240_000);

type TestUser = { id: string; email: string; fullName: string; token: string };

const VALID_FAN_OUT_CODE = [
  'import pandas as pd',
  'def transform(inputs, context):',
  '    a1 = inputs["in_a1"].sort_values("id").reset_index(drop=True)',
  '    a2 = inputs["in_a2"].sort_values("id").reset_index(drop=True)',
  '    merged = a1.merge(a2, on="id", suffixes=("_1", "_2"))',
  '    out_b = pd.DataFrame({"id": merged["id"], "amount": (merged["amount_1"] + merged["amount_2"]).astype("int32")})',
  '    out_c = pd.DataFrame({"id": merged["id"], "amount": (merged["amount_1"] * 2).astype("int32")})',
  '    return {"out_b": out_b, "out_c": out_c}',
].join('\n');

const BROKEN_NULL_AMOUNT_CODE = [
  'import pandas as pd',
  'def transform(inputs, context):',
  '    out_b = pd.DataFrame({"id": ["R1"], "amount": [None]})',
  '    out_c = pd.DataFrame({"id": ["R1"], "amount": [10]})',
  '    return {"out_b": out_b, "out_c": out_c}',
].join('\n');

describe('Pipeline DAG, EXEC_TEST Preview, Draft Publish & Lazy Lineage (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let pipelineWorker: PipelineWorkerService;
  let cmWorker: ChangeManagementWorkerService;
  let artifactCleanupService: ArtifactCleanupService;
  let sandboxRunner: SandboxRunnerPort;
  let duckDbFactory: DuckDbEphemeralFactory;
  let versioningFacade: VersioningFacade;
  let datasetFacade: DatasetFacade;
  let workerDbService: DatabaseService;
  let s3Service: S3Service;
  let redisService: RedisService;
  let pool: Pool;

  let adminToken: string;
  let orgId: string;
  let projectAId: string;
  let projectBId: string;
  let rolesByCode: Map<string, string>;

  let projAAdmin: TestUser;
  let projAOperator: TestUser;
  let projARequester: TestUser;
  let projAApprover: TestUser;
  let projBAdmin: TestUser;

  let runtimeImageId: string;
  let pandasAllowedVersion: string;

  let dsA1Id: string;
  let dsA1SchemaId: string;
  let dsA1V1Id: string;
  let dsA2Id: string;
  let dsA2SchemaId: string;
  let dsA2V1Id: string;
  let dsBId: string;
  let dsCId: string;
  let dsCSchemaId: string;
  let dsUnwiredId: string;

  let pipelineId: string;
  let v1Id: string;
  let v2Id: string;
  let t1NodeId: string;
  let dataNodeBId: string;
  let validTransVersionId: string;

  let publishedExecutionId: string;
  let dsBV1Id: string;
  let dsCV1Id: string;
  let dsCV2Id: string;

  const s3KeysToCleanup: string[] = [];
  const createdRunIds = new Set<string>();
  const createdRedisKeys = new Set<string>();
  const enqueuedTransformJobs: Array<{
    name: string;
    payload: TransformRunJobPayload;
    opts: Record<string, unknown> | undefined;
  }> = [];
  const enqueuedDataHeavyJobs: Array<{
    name: string;
    payload: unknown;
    opts: Record<string, unknown> | undefined;
  }> = [];

  async function createProjectUser(
    email: string,
    fullName: string,
    targetProjectId: string,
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
      .post(`/api/v1/projects/${targetProjectId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: user.id, roleIds: roleCodes.map((c) => rolesByCode.get(c)!) })
      .expect(201);

    const token = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'Password123!' })
        .expect(200)
    ).body.data.accessToken as string;

    return { id: user.id, email: user.email, fullName, token };
  }

  async function setProjectConfig(configs: Array<{ configKey: string; configValue: number }>) {
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${projectAId}/config`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ configs })
      .expect(200);
  }

  async function createDatasetWithActiveSchema(code: string, name: string) {
    const datasetId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${projAAdmin.token}`)
        .set('Idempotency-Key', `ds-${code}-${randomUUID()}`)
        .send({ projectId: projectAId, code, name, domainType: 'MASTER' })
        .expect(201)
    ).body.data.id as string;

    const schemaId = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${projAAdmin.token}`)
        .send({
          businessKeyColumns: ['id'],
          fieldsDefinition: [
            { name: 'id', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            {
              name: 'amount',
              dataType: SchemaFieldDataType.INTEGER,
              nullable: false,
              required: true,
            },
          ],
        })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${schemaId}/activate`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);

    return { datasetId, schemaId };
  }

  async function seedParquetVersion(
    datasetId: string,
    schemaVersionId: string,
    rowsSql: string,
    recordCount: number,
  ): Promise<string> {
    const s3Key = `tests/${testDb.dbName}/${datasetId}/v-${randomUUID()}.parquet`;
    const uploaded = await duckDbFactory.runWithEphemeralDb(
      `seed-${datasetId}-${testDb.dbName}`,
      async ({ conn, jobDir }) => {
        const parquetPath = path.join(jobDir, 'data.parquet');
        const escaped = parquetPath.replace(/\\/g, '/').replace(/'/g, "''");
        await conn.run(`COPY (${rowsSql}) TO '${escaped}' (FORMAT PARQUET);`);
        return s3Service.uploadFileFromPath(s3Key, parquetPath, 'application/octet-stream');
      },
    );
    s3KeysToCleanup.push(s3Key);

    const crId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${projARequester.token}`)
        .send({ datasetId, requestReason: `Seed v1 for ${datasetId}` })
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
          createdBy: projAAdmin.id,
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

  function buildFanInFanOutGraphBody(changeNote = 'Wire fan-in + fan-out DAG') {
    return {
      changeNote,
      nodes: [
        {
          nodeKey: 'ds_a1',
          nodeType: PipelineNodeType.DATA_NODE,
          name: 'Dataset A1',
          datasetId: dsA1Id,
          posX: 100,
          posY: 100,
        },
        {
          nodeKey: 'ds_a2',
          nodeType: PipelineNodeType.DATA_NODE,
          name: 'Dataset A2',
          datasetId: dsA2Id,
          posX: 100,
          posY: 260,
        },
        {
          nodeKey: 't1',
          nodeType: PipelineNodeType.TRANSFORMER_NODE,
          name: 'Combine & Split',
          posX: 400,
          posY: 180,
        },
        {
          nodeKey: 'ds_b',
          nodeType: PipelineNodeType.DATA_NODE,
          name: 'Dataset B',
          datasetId: dsBId,
          posX: 700,
          posY: 100,
        },
        {
          nodeKey: 'ds_c',
          nodeType: PipelineNodeType.DATA_NODE,
          name: 'Dataset C',
          datasetId: dsCId,
          posX: 700,
          posY: 260,
        },
      ],
      edges: [
        {
          sourceNodeKey: 'ds_a1',
          targetNodeKey: 't1',
          edgeRole: PipelineEdgeRole.INPUT,
          contractKey: 'in_a1',
        },
        {
          sourceNodeKey: 'ds_a2',
          targetNodeKey: 't1',
          edgeRole: PipelineEdgeRole.INPUT,
          contractKey: 'in_a2',
        },
        {
          sourceNodeKey: 't1',
          targetNodeKey: 'ds_b',
          edgeRole: PipelineEdgeRole.OUTPUT,
          contractKey: 'out_b',
        },
        {
          sourceNodeKey: 't1',
          targetNodeKey: 'ds_c',
          edgeRole: PipelineEdgeRole.OUTPUT,
          contractKey: 'out_c',
        },
      ],
    };
  }

  async function createTransformVersion(
    sourceCode: string,
    outputContract: Record<string, { targetDatasetId: string }> = {
      out_b: { targetDatasetId: dsBId },
      out_c: { targetDatasetId: dsCId },
    },
    token = projAOperator.token,
  ): Promise<string> {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/versions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        sourceCode,
        runtimeImageId,
        dependencyManifest: { pandas: pandasAllowedVersion },
        inputContract: {
          in_a1: { datasetId: dsA1Id },
          in_a2: { datasetId: dsA2Id },
        },
        outputContract,
      })
      .expect(201);
    return res.body.data.id as string;
  }

  async function triggerRun(
    mode: 'exec-test' | 'execute',
    transformationVersionId: string,
    token = projAOperator.token,
    idemKey = `${mode}-${randomUUID()}`,
  ) {
    enqueuedTransformJobs.length = 0;
    const res = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${t1NodeId}/${mode}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', idemKey)
      .send({
        transformationVersionId,
        inputVersions: { in_a1: dsA1V1Id, in_a2: dsA2V1Id },
      })
      .expect(202);

    const runId = res.body.data.resourceId as string;
    const jobId = res.body.data.jobId as string;
    createdRunIds.add(runId);
    if (mode === 'exec-test') {
      createdRedisKeys.add(`${EXEC_TEST_REDIS_KEY_PREFIX}${runId}`);
    }
    const payload = enqueuedTransformJobs[0]!.payload;
    return { runId, jobId: `${jobId}-${testDb.dbName}`, payload, body: res.body.data };
  }

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    pool = new Pool({ connectionString: testDb.databaseUrl });

    const mockQueueProducer = {
      enqueueDataHeavy: jest.fn(
        async (name: string, payload: unknown, opts?: Record<string, unknown>) => {
          enqueuedDataHeavyJobs.push({ name, payload, opts });
          return String(opts?.jobId ?? 'mock-data-heavy');
        },
      ),
      enqueueTransformExec: jest.fn(
        async (name: string, payload: TransformRunJobPayload, opts?: Record<string, unknown>) => {
          enqueuedTransformJobs.push({ name, payload, opts });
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

    pipelineWorker = workerModuleRef.get(PipelineWorkerService);
    cmWorker = workerModuleRef.get(ChangeManagementWorkerService);
    artifactCleanupService = workerModuleRef.get(ArtifactCleanupService);
    sandboxRunner = workerModuleRef.get<SandboxRunnerPort>(SANDBOX_RUNNER_PORT);
    duckDbFactory = workerModuleRef.get(DuckDbEphemeralFactory);
    versioningFacade = workerModuleRef.get(VersioningFacade);
    datasetFacade = workerModuleRef.get(DatasetFacade);
    workerDbService = workerModuleRef.get(DatabaseService);
    s3Service = workerModuleRef.get(S3Service);
    redisService = workerModuleRef.get(RedisService);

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
        .send({ code: 'ORG_P7_INT', name: 'Phase 7 Org' })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [rolesByCode.get(RoleCode.ORG_ADMIN)!] })
      .expect(201);

    projectAId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_P7_A', name: 'Phase 7 Project A' })
        .expect(201)
    ).body.data.id as string;

    projectBId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_P7_B', name: 'Phase 7 Project B' })
        .expect(201)
    ).body.data.id as string;

    projAAdmin = await createProjectUser('p7-admin-a@dmgw.local', 'P7 Admin A', projectAId, [
      RoleCode.PROJECT_ADMIN,
    ]);
    projAOperator = await createProjectUser('p7-op-a@dmgw.local', 'P7 Operator A', projectAId, [
      RoleCode.DATA_OPERATOR,
    ]);
    projARequester = await createProjectUser('p7-req-a@dmgw.local', 'P7 Requester A', projectAId, [
      RoleCode.DATA_REQUESTER,
    ]);
    projAApprover = await createProjectUser('p7-appr-a@dmgw.local', 'P7 Approver A', projectAId, [
      RoleCode.APPROVER,
    ]);
    projBAdmin = await createProjectUser('p7-admin-b@dmgw.local', 'P7 Admin B', projectBId, [
      RoleCode.PROJECT_ADMIN,
    ]);

    // Windows 8 GB RAM rule: cap container resources before running any Sandbox container
    await setProjectConfig([
      { configKey: SystemConfigKey.SANDBOX_MAX_VCPU, configValue: 0.5 },
      { configKey: SystemConfigKey.SANDBOX_MAX_MEMORY_GB, configValue: 0.5 },
    ]);

    const images = (
      await request(app.getHttpServer())
        .get('/api/v1/runtime-images')
        .set('Authorization', `Bearer ${projAAdmin.token}`)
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

    const a1 = await createDatasetWithActiveSchema('DS_A1', 'Dataset A1');
    const a2 = await createDatasetWithActiveSchema('DS_A2', 'Dataset A2');
    const b = await createDatasetWithActiveSchema('DS_B', 'Dataset B');
    const c = await createDatasetWithActiveSchema('DS_C', 'Dataset C');
    const unwired = await createDatasetWithActiveSchema('DS_UNWIRED', 'Unwired Dataset');

    dsA1Id = a1.datasetId;
    dsA1SchemaId = a1.schemaId;
    dsA2Id = a2.datasetId;
    dsA2SchemaId = a2.schemaId;
    dsBId = b.datasetId;
    dsCId = c.datasetId;
    dsCSchemaId = c.schemaId;
    dsUnwiredId = unwired.datasetId;

    dsA1V1Id = await seedParquetVersion(
      dsA1Id,
      dsA1SchemaId,
      `SELECT 'R1' AS id, 10::INTEGER AS amount UNION ALL SELECT 'R2' AS id, 20::INTEGER AS amount`,
      2,
    );
    dsA2V1Id = await seedParquetVersion(
      dsA2Id,
      dsA2SchemaId,
      `SELECT 'R1' AS id, 5::INTEGER AS amount UNION ALL SELECT 'R2' AS id, 15::INTEGER AS amount`,
      2,
    );

    pipelineId = (
      await request(app.getHttpServer())
        .post('/api/v1/pipelines')
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send({ projectId: projectAId, code: 'PIPE_P7_DAG', name: 'Phase 7 DAG Pipeline' })
        .expect(201)
    ).body.data.id as string;

    const initialGraph = (
      await request(app.getHttpServer())
        .get(`/api/v1/pipelines/${pipelineId}/graph`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .expect(200)
    ).body.data as { version: { id: string; versionNumber: number } };
    expect(initialGraph.version.versionNumber).toBe(1);
    v1Id = initialGraph.version.id;
  });

  afterAll(async () => {
    if (redisService && createdRedisKeys.size > 0) {
      await redisService.client.del(...Array.from(createdRedisKeys)).catch(() => undefined);
    }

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
      const [versionKeys, draftKeys, cleanupKeys] = await Promise.all([
        pool.query<{ k: string }>(
          `SELECT s3_key AS k FROM dataset_versions WHERE s3_key IS NOT NULL`,
        ),
        pool.query<{ k: string }>(`SELECT artifact_s3_key AS k FROM transformation_draft_outputs`),
        pool.query<{ k: string }>(`SELECT s3_key AS k FROM pending_artifact_cleanups`),
      ]);
      for (const r of [...versionKeys.rows, ...draftKeys.rows, ...cleanupKeys.rows]) {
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

  it('Scenario 1: Pipeline DAG Save-to-Version, Layout, Restore, Cycle & Running-Node Archive Guard', async () => {
    // Save fan-in (dsA1, dsA2 -> T1) + fan-out (T1 -> dsB, dsC) => v2 ACTIVE (v1 ARCHIVED)
    const saveRes = await request(app.getHttpServer())
      .put(`/api/v1/pipelines/${pipelineId}/graph`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send(buildFanInFanOutGraphBody())
      .expect(200);
    expect(saveRes.body.data.version.versionNumber).toBe(2);
    expect(saveRes.body.data.version.status).toBe(EntityStatus.ACTIVE);
    v2Id = saveRes.body.data.version.id as string;

    // GET /graph returns hydrated DATA_NODEs & TRANSFORMER_NODE
    const graphRes = await request(app.getHttpServer())
      .get(`/api/v1/pipelines/${pipelineId}/graph`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    const nodes = graphRes.body.data.nodes as Array<{
      id: string;
      nodeKey: string;
      nodeType: PipelineNodeType;
      posX: number;
      posY: number;
      datasetCode?: string | null;
      datasetCurrentVersionId?: string | null;
      isOutdated?: boolean;
      transformationId?: string | null;
      hasDraft?: boolean;
    }>;
    const nodeA1 = nodes.find((n) => n.nodeKey === 'ds_a1')!;
    const nodeB = nodes.find((n) => n.nodeKey === 'ds_b')!;
    const nodeT1 = nodes.find((n) => n.nodeKey === 't1')!;
    expect(nodeA1).toMatchObject({
      datasetCode: 'DS_A1',
      datasetCurrentVersionId: dsA1V1Id,
      isOutdated: false,
    });
    expect(nodeB).toMatchObject({
      datasetCode: 'DS_B',
      datasetCurrentVersionId: null,
      isOutdated: false,
    });
    expect(nodeT1.transformationId).toBeTruthy();
    expect(nodeT1.hasDraft).toBe(false);
    t1NodeId = nodeT1.id;
    dataNodeBId = nodeB.id;

    // PATCH /layout updates posX/posY in-place without creating v3
    await request(app.getHttpServer())
      .patch(`/api/v1/pipelines/${pipelineId}/layout`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({ positions: [{ nodeId: t1NodeId, posX: 444, posY: 222 }] })
      .expect(200);

    const versionsAfterLayout = (
      await request(app.getHttpServer())
        .get(`/api/v1/pipelines/${pipelineId}/versions`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .expect(200)
    ).body.data as Array<{ id: string; versionNumber: number; status: EntityStatus }>;
    expect(versionsAfterLayout).toHaveLength(2);
    expect(versionsAfterLayout.find((v) => v.versionNumber === 2)!.status).toBe(
      EntityStatus.ACTIVE,
    );
    expect(versionsAfterLayout.find((v) => v.versionNumber === 1)!.status).toBe(
      EntityStatus.ARCHIVED,
    );

    const graphAfterLayout = (
      await request(app.getHttpServer())
        .get(`/api/v1/pipelines/${pipelineId}/graph`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .expect(200)
    ).body.data.nodes as Array<{ nodeKey: string; posX: number; posY: number }>;
    expect(graphAfterLayout.find((n) => n.nodeKey === 't1')).toMatchObject({
      posX: 444,
      posY: 222,
    });

    // Cycle detection -> 400 DAG_CYCLE_DETECTED
    const cyclicBody = buildFanInFanOutGraphBody('Cyclic test');
    cyclicBody.nodes.push({
      nodeKey: 't2',
      nodeType: PipelineNodeType.TRANSFORMER_NODE,
      name: 'Cycle Back',
      posX: 400,
      posY: 360,
    });
    cyclicBody.edges.push(
      {
        sourceNodeKey: 'ds_b',
        targetNodeKey: 't2',
        edgeRole: PipelineEdgeRole.INPUT,
        contractKey: 'in_b',
      },
      {
        sourceNodeKey: 't2',
        targetNodeKey: 'ds_a1',
        edgeRole: PipelineEdgeRole.OUTPUT,
        contractKey: 'out_a1',
      },
    );
    const cycleRes = await request(app.getHttpServer())
      .put(`/api/v1/pipelines/${pipelineId}/graph`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send(cyclicBody)
      .expect(400);
    expect(cycleRes.body.error.code).toBe(ErrorCode.DAG_CYCLE_DETECTED);

    // Duplicate DATA_NODE for same datasetId -> 400 VALIDATION_ERROR
    const dupRes = await request(app.getHttpServer())
      .put(`/api/v1/pipelines/${pipelineId}/graph`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({
        nodes: [
          { nodeKey: 'ds_a1', nodeType: PipelineNodeType.DATA_NODE, name: 'A1', datasetId: dsA1Id },
          {
            nodeKey: 'ds_a1_dup',
            nodeType: PipelineNodeType.DATA_NODE,
            name: 'A1 Dup',
            datasetId: dsA1Id,
          },
        ],
        edges: [],
      })
      .expect(400);
    expect(dupRes.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // Forbidden DATA_NODE -> DATA_NODE -> 400 VALIDATION_ERROR
    const dataToDataRes = await request(app.getHttpServer())
      .put(`/api/v1/pipelines/${pipelineId}/graph`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({
        nodes: [
          { nodeKey: 'ds_a1', nodeType: PipelineNodeType.DATA_NODE, name: 'A1', datasetId: dsA1Id },
          { nodeKey: 'ds_b', nodeType: PipelineNodeType.DATA_NODE, name: 'B', datasetId: dsBId },
        ],
        edges: [{ sourceNodeKey: 'ds_a1', targetNodeKey: 'ds_b' }],
      })
      .expect(400);
    expect(dataToDataRes.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // Exceeding pipeline.max_dag_nodes -> 400 DAG_NODE_LIMIT_EXCEEDED
    await setProjectConfig([{ configKey: SystemConfigKey.PIPELINE_MAX_DAG_NODES, configValue: 2 }]);
    try {
      const limitRes = await request(app.getHttpServer())
        .put(`/api/v1/pipelines/${pipelineId}/graph`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send(buildFanInFanOutGraphBody('Over node limit'))
        .expect(400);
      expect(limitRes.body.error.code).toBe(ErrorCode.DAG_NODE_LIMIT_EXCEEDED);
    } finally {
      await setProjectConfig([
        { configKey: SystemConfigKey.PIPELINE_MAX_DAG_NODES, configValue: 100 },
      ]);
    }

    // Running-node archive guard (CONFLICT-29): QUEUED run on T1 blocks PUT /graph omitting T1
    validTransVersionId = await createTransformVersion(VALID_FAN_OUT_CODE);
    const queuedRun = await triggerRun('exec-test', validTransVersionId);
    const archiveGuardRes = await request(app.getHttpServer())
      .put(`/api/v1/pipelines/${pipelineId}/graph`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({
        nodes: [
          { nodeKey: 'ds_a1', nodeType: PipelineNodeType.DATA_NODE, name: 'A1', datasetId: dsA1Id },
        ],
        edges: [],
      })
      .expect(409);
    expect(archiveGuardRes.body.error.code).toBe(ErrorCode.CONCURRENT_EXECUTION_EXISTS);

    await request(app.getHttpServer())
      .post(`/api/v1/runs/${queuedRun.runId}/cancel`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);

    // Restore v1 -> v3 ACTIVE with restoredFromVersionId === v1Id; then restore v2 -> v4 ACTIVE
    const restoreV1 = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/versions/${v1Id}/restore`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({ changeNote: 'Restore v1' })
      .expect(201);
    expect(restoreV1.body.data.version).toMatchObject({
      versionNumber: 3,
      status: EntityStatus.ACTIVE,
      restoredFromVersionId: v1Id,
    });

    const restoreV2 = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/versions/${v2Id}/restore`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({ changeNote: 'Restore v2 for execution' })
      .expect(201);
    expect(restoreV2.body.data.version).toMatchObject({
      versionNumber: 4,
      status: EntityStatus.ACTIVE,
      restoredFromVersionId: v2Id,
    });
  });

  it('Scenario 2: EXEC_TEST Redis Preview, TTL Expiry (410) & Non-Success State Guard (409)', async () => {
    const execTest = await triggerRun('exec-test', validTransVersionId);

    // Calling /test-result while QUEUED -> 409 INVALID_STATE_TRANSITION
    const queuedRes = await request(app.getHttpServer())
      .get(`/api/v1/runs/${execTest.runId}/test-result`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(409);
    expect(queuedRes.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    const workerRes = await pipelineWorker.processTransformationRun(execTest.payload, {
      jobId: execTest.jobId,
      attemptsMade: 0,
      maxAttempts: 2,
    });
    expect(workerRes).toEqual({ runId: execTest.runId, status: TransformationRunStatus.SUCCESS });

    const previewRes = await request(app.getHttpServer())
      .get(`/api/v1/runs/${execTest.runId}/test-result`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    expect(previewRes.body.data.outputs.out_b).toMatchObject({
      rowCount: 2,
      columns: ['id', 'amount'],
    });
    expect(previewRes.body.data.outputs.out_b.rows).toEqual([
      { id: 'R1', amount: 15 },
      { id: 'R2', amount: 35 },
    ]);
    expect(previewRes.body.data.outputs.out_c.rowCount).toBe(2);

    // AC-18: EXEC_TEST creates NO Draft
    const draftRes = await request(app.getHttpServer())
      .get(`/api/v1/transformers/${t1NodeId}/draft`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    expect(draftRes.body.data).toBeNull();

    // Delete Redis key -> 410 Gone (EXEC_TEST_RESULT_EXPIRED)
    await redisService.client.del(`${EXEC_TEST_REDIS_KEY_PREFIX}${execTest.runId}`);
    const expiredRes = await request(app.getHttpServer())
      .get(`/api/v1/runs/${execTest.runId}/test-result`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(410);
    expect(expiredRes.body.error.code).toBe(ErrorCode.EXEC_TEST_RESULT_EXPIRED);

    // Calling /test-result on a CANCELLED run -> 409 INVALID_STATE_TRANSITION
    const toCancel = await triggerRun('exec-test', validTransVersionId);
    await request(app.getHttpServer())
      .post(`/api/v1/runs/${toCancel.runId}/cancel`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    const cancelledRes = await request(app.getHttpServer())
      .get(`/api/v1/runs/${toCancel.runId}/test-result`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(409);
    expect(cancelledRes.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);
  });

  it('Scenario 3: EXECUTE Guards, Validation Failure Preserves Old Draft, Draft Rows Query & Reject -> S3 Cleanup', async () => {
    // 422 OUTPUT_CONTRACT_MISMATCH when outputContract points to unwired dataset
    const unwiredVersionId = await createTransformVersion(VALID_FAN_OUT_CODE, {
      out_b: { targetDatasetId: dsUnwiredId },
      out_c: { targetDatasetId: dsCId },
    });
    const mismatchRes = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${t1NodeId}/execute`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', `unwired-${randomUUID()}`)
      .send({
        transformationVersionId: unwiredVersionId,
        inputVersions: { in_a1: dsA1V1Id, in_a2: dsA2V1Id },
      })
      .expect(422);
    expect(mismatchRes.body.error.code).toBe(ErrorCode.OUTPUT_CONTRACT_MISMATCH);

    // Valid EXECUTE -> 202 QUEUED, concurrent 2nd EXECUTE -> 409 CONCURRENT_EXECUTION_EXISTS
    const exec1 = await triggerRun('execute', validTransVersionId);
    const concurrentRes = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${t1NodeId}/execute`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', `concurrent-${randomUUID()}`)
      .send({
        transformationVersionId: validTransVersionId,
        inputVersions: { in_a1: dsA1V1Id, in_a2: dsA2V1Id },
      })
      .expect(409);
    expect(concurrentRes.body.error.code).toBe(ErrorCode.CONCURRENT_EXECUTION_EXISTS);

    const exec1Res = await pipelineWorker.processTransformationRun(exec1.payload, {
      jobId: exec1.jobId,
      attemptsMade: 0,
      maxAttempts: 2,
    });
    expect(exec1Res).toEqual({ runId: exec1.runId, status: TransformationRunStatus.SUCCESS });

    // GET /draft returns 2 inputs & 2 outputs
    const draft = (
      await request(app.getHttpServer())
        .get(`/api/v1/transformers/${t1NodeId}/draft`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .expect(200)
    ).body.data as {
      id: string;
      inputs: Array<{ inputName: string; datasetId: string }>;
      outputs: Array<{ outputName: string; targetDatasetId: string; artifactS3Key: string }>;
    };
    expect(draft.inputs).toHaveLength(2);
    expect(draft.outputs).toHaveLength(2);
    expect(draft.outputs.map((o) => [o.outputName, o.targetDatasetId])).toEqual(
      expect.arrayContaining([
        ['out_b', dsBId],
        ['out_c', dsCId],
      ]),
    );
    const draftS3Keys = draft.outputs.map((o) => o.artifactS3Key);

    // GET /runs/:executeRunId/test-result -> 400 VALIDATION_ERROR (wrong runMode)
    const wrongModeRes = await request(app.getHttpServer())
      .get(`/api/v1/runs/${exec1.runId}/test-result`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(400);
    expect(wrongModeRes.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // POST /draft/outputs/out_b/rows/query returns exact rows via DuckDbHttpfsService
    const draftRowsRes = await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/outputs/out_b/rows/query`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({ sort: [{ field: 'id', direction: 'ASC' }] })
      .expect(200);
    expect(draftRowsRes.body.data.rows).toEqual([
      { id: 'R1', amount: 15 },
      { id: 'R2', amount: 35 },
    ]);

    // AC-19: Validation failure preserves existing Draft
    const brokenVersionId = await createTransformVersion(BROKEN_NULL_AMOUNT_CODE);
    const brokenExec = await triggerRun('execute', brokenVersionId);
    const brokenRes = await pipelineWorker.processTransformationRun(brokenExec.payload, {
      jobId: brokenExec.jobId,
      attemptsMade: 0,
      maxAttempts: 2,
    });
    expect(brokenRes.status).toBe(TransformationRunStatus.FAILED);

    const preservedDraft = (
      await request(app.getHttpServer())
        .get(`/api/v1/transformers/${t1NodeId}/draft`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .expect(200)
    ).body.data as { id: string };
    expect(preservedDraft.id).toBe(draft.id);

    // Reject Draft: wrong expectedDraftId -> 409 INVALID_STATE_TRANSITION
    const badReject = await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/reject`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({ expectedDraftId: '999999', reason: 'Wrong draft' })
      .expect(409);
    expect(badReject.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    // Reject Draft with matching expectedDraftId -> 200 OK + 2 DRAFT_REJECTED cleanup rows
    const rejectRes = await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/reject`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({ expectedDraftId: draft.id, reason: 'Bad transform' })
      .expect(200);
    expect(rejectRes.body.data).toMatchObject({
      deletedDraftId: draft.id,
      queuedCleanupCount: 2,
    });

    const draftAfterReject = await request(app.getHttpServer())
      .get(`/api/v1/transformers/${t1NodeId}/draft`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    expect(draftAfterReject.body.data).toBeNull();

    const pendingRows = await pool.query<{ s3_key: string; reason_type: string; status: string }>(
      `SELECT s3_key, reason_type, status FROM pending_artifact_cleanups WHERE s3_key = ANY($1::text[])`,
      [draftS3Keys],
    );
    expect(pendingRows.rows).toHaveLength(2);
    for (const row of pendingRows.rows) {
      expect(row.reason_type).toBe(ArtifactCleanupReason.DRAFT_REJECTED);
      expect(row.status).toBe(ArtifactCleanupStatus.PENDING);
    }

    const sweepRes = await artifactCleanupService.sweepPendingCleanups();
    expect(sweepRes.cleaned).toBeGreaterThanOrEqual(2);
    expect(sweepRes.failed).toBe(0);

    const cleanedRows = await pool.query<{ status: string }>(
      `SELECT status FROM pending_artifact_cleanups WHERE s3_key = ANY($1::text[])`,
      [draftS3Keys],
    );
    expect(cleanedRows.rows.every((r) => r.status === ArtifactCleanupStatus.CLEANED)).toBe(true);
    for (const key of draftS3Keys) {
      await expect(s3Service.downloadStream(key)).rejects.toThrow();
    }
  });

  it('Scenario 4: Atomic Multi-Output Publish, Anti-Partial Rollback, SM-3B, UNAVAILABLE & OUTDATED (1-hop)', async () => {
    // Run valid EXECUTE -> fresh Draft (expectedBaseVersionId = null for dsB & dsC)
    const execRun = await triggerRun('execute', validTransVersionId);
    const workerRes = await pipelineWorker.processTransformationRun(execRun.payload, {
      jobId: execRun.jobId,
      attemptsMade: 0,
      maxAttempts: 2,
    });
    expect(workerRes.status).toBe(TransformationRunStatus.SUCCESS);

    const draft = (
      await request(app.getHttpServer())
        .get(`/api/v1/transformers/${t1NodeId}/draft`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .expect(200)
    ).body.data as {
      id: string;
      outputs: Array<{ targetDatasetId: string; artifactS3Key: string }>;
    };
    const publishedArtifactKeys = draft.outputs.map((o) => o.artifactS3Key);

    // Create open Manual CR (DRAFT) on dsB
    const openCrBId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${projARequester.token}`)
        .send({ datasetId: dsBId, requestReason: 'Open CR on dsB before publish' })
        .expect(201)
    ).body.data.id as string;

    // Anti-Partial Rollback Proof: lock dsC only -> 409 DATASET_LOCKED; nothing committed on dsB
    await pool.query(
      `UPDATE datasets SET pending_commit_id = $2::uuid, lock_expires_at = NOW() + INTERVAL '5 minutes' WHERE id = $1`,
      [dsCId, randomUUID()],
    );
    try {
      const lockRes = await request(app.getHttpServer())
        .post(`/api/v1/transformers/${t1NodeId}/draft/publish`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .set('Idempotency-Key', `pub-locked-${randomUUID()}`)
        .send({ expectedDraftId: draft.id })
        .expect(409);
      expect(lockRes.body.error.code).toBe(ErrorCode.DATASET_LOCKED);

      const dsBVersions = await pool.query(`SELECT id FROM dataset_versions WHERE dataset_id = $1`, [
        dsBId,
      ]);
      expect(dsBVersions.rows).toHaveLength(0);
      const execRows = await pool.query(`SELECT id FROM executions`);
      expect(execRows.rows).toHaveLength(0);
      const crStatus = (
        await pool.query<{ status: string }>(`SELECT status FROM change_requests WHERE id = $1`, [
          openCrBId,
        ])
      ).rows[0]!.status;
      expect(crStatus).toBe(ChangeRequestStatus.DRAFT);
      const stillDraft = (
        await request(app.getHttpServer())
          .get(`/api/v1/transformers/${t1NodeId}/draft`)
          .set('Authorization', `Bearer ${projAOperator.token}`)
          .expect(200)
      ).body.data as { id: string } | null;
      expect(stillDraft?.id).toBe(draft.id);
    } finally {
      await pool.query(
        `UPDATE datasets SET pending_commit_id = NULL, lock_expires_at = NULL WHERE id = $1`,
        [dsCId],
      );
    }

    // SM-3B null -> realVersion Proof: publish v1 directly on dsC
    dsCV1Id = await seedParquetVersion(
      dsCId,
      dsCSchemaId,
      `SELECT 'C0' AS id, 1::INTEGER AS amount`,
      1,
    );

    const staleRes = await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/publish`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', `pub-stale-${randomUUID()}`)
      .send({ expectedDraftId: draft.id })
      .expect(409);
    expect(staleRes.body.error.code).toBe(ErrorCode.TARGET_VERSION_CHANGED);
    expect(staleRes.body.error.details.changedTargets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          targetDatasetId: dsCId,
          expectedBaseVersionId: null,
          currentVersionId: dsCV1Id,
        }),
      ]),
    );

    // Atomic Multi-Output Publish Success with acknowledgedTargetVersions
    const pubRes = await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/publish`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', `pub-ok-${randomUUID()}`)
      .send({
        expectedDraftId: draft.id,
        acknowledgedTargetVersions: { [dsCId]: dsCV1Id },
      })
      .expect(200);

    publishedExecutionId = pubRes.body.data.execution.id as string;
    const pubOutputs = pubRes.body.data.publishedOutputs as Array<{
      outputName: string;
      datasetId: string;
      datasetVersionId: string;
      versionNumber: number;
    }>;
    const pubB = pubOutputs.find((o) => o.datasetId === dsBId)!;
    const pubC = pubOutputs.find((o) => o.datasetId === dsCId)!;
    expect(pubB.versionNumber).toBe(1);
    expect(pubC.versionNumber).toBe(2);
    dsBV1Id = pubB.datasetVersionId;
    dsCV2Id = pubC.datasetVersionId;

    // Verify 1 execution + 2 inputs + 2 outputs in DB
    expect((await pool.query(`SELECT id FROM executions WHERE id = $1`, [publishedExecutionId])).rows).toHaveLength(1);
    expect((await pool.query(`SELECT id FROM execution_inputs WHERE execution_id = $1`, [publishedExecutionId])).rows).toHaveLength(2);
    expect((await pool.query(`SELECT id FROM execution_outputs WHERE execution_id = $1`, [publishedExecutionId])).rows).toHaveLength(2);

    // Verify dsB v1 & dsC v2 PUBLISHED, isBusinessKeyLocked = true, and readable via Phase 5 rows/query
    for (const [dsId, verId] of [
      [dsBId, dsBV1Id],
      [dsCId, dsCV2Id],
    ] as const) {
      const dsDto = (
        await request(app.getHttpServer())
          .get(`/api/v1/datasets/${dsId}`)
          .set('Authorization', `Bearer ${projAOperator.token}`)
          .expect(200)
      ).body.data as { isBusinessKeyLocked: boolean; currentVersionId: string };
      expect(dsDto.isBusinessKeyLocked).toBe(true);
      expect(dsDto.currentVersionId).toBe(verId);

      const rowsRes = await request(app.getHttpServer())
        .post(`/api/v1/versions/${verId}/rows/query`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send({ sort: [{ field: 'id', direction: 'ASC' }] })
        .expect(200);
      expect(rowsRes.body.data.rows).toHaveLength(2);
    }

    // Verify open CR on dsB transitioned to UNAVAILABLE with all 4 metadata columns
    const crRow = (
      await pool.query<{
        status: string;
        unavailable_reason: string | null;
        unavailable_at: Date | null;
        unavailable_by_version_id: string | null;
        unavailable_by_schema_version_id: string | null;
      }>(
        `SELECT status, unavailable_reason, unavailable_at, unavailable_by_version_id, unavailable_by_schema_version_id FROM change_requests WHERE id = $1`,
        [openCrBId],
      )
    ).rows[0]!;
    expect(crRow.status).toBe(ChangeRequestStatus.UNAVAILABLE);
    expect(crRow.unavailable_reason).toBeTruthy();
    expect(crRow.unavailable_at).not.toBeNull();
    expect(crRow.unavailable_by_version_id).toBe(dsBV1Id);
    expect(crRow.unavailable_by_schema_version_id).toBeNull();

    // Draft cleared, 0 pending_artifact_cleanups for published keys, AuditEvent TRANSFORM_DRAFT_PUBLISHED exists
    const draftAfterPub = await request(app.getHttpServer())
      .get(`/api/v1/transformers/${t1NodeId}/draft`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    expect(draftAfterPub.body.data).toBeNull();

    const pubCleanups = await pool.query(
      `SELECT id FROM pending_artifact_cleanups WHERE s3_key = ANY($1::text[])`,
      [publishedArtifactKeys],
    );
    expect(pubCleanups.rows).toHaveLength(0);

    const auditPub = await pool.query(
      `SELECT id FROM audit_events WHERE action = 'TRANSFORM_DRAFT_PUBLISHED' AND resource_id = $1`,
      [publishedExecutionId],
    );
    expect(auditPub.rows).toHaveLength(1);

    // AC-21 Freshness OUTDATED (1-hop) via real Manual CR Approve/Apply on dsA1 -> dsA1 v2
    const crA1Id = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${projARequester.token}`)
        .send({ datasetId: dsA1Id, requestReason: 'Update dsA1 to trigger OUTDATED' })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crA1Id}/items`)
      .set('Authorization', `Bearer ${projARequester.token}`)
      .send({
        items: [
          {
            businessKeyValues: { id: 'R1' },
            changeType: ChangeItemType.UPDATE,
            fieldName: 'amount',
            proposedValue: 100,
          },
        ],
      })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crA1Id}/submit`)
      .set('Authorization', `Bearer ${projARequester.token}`)
      .expect(200);

    enqueuedDataHeavyJobs.length = 0;
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crA1Id}/approve`)
      .set('Authorization', `Bearer ${projAApprover.token}`)
      .set('Idempotency-Key', `approve-a1-${randomUUID()}`)
      .send({ reason: 'Approve v2 for freshness test' })
      .expect(202);

    const applyPayload = enqueuedDataHeavyJobs[0]!.payload as CrApplyJobPayload;
    const applyRes = await cmWorker.processChangeRequestApply(applyPayload, {
      jobId: `cr-apply-${crA1Id}-${testDb.dbName}`,
    });
    expect(applyRes.fencedOut).toBe(false);
    expect(applyRes.versionNumber).toBe(2);

    // Verify BOTH dsB v1 and dsC v2 are is_outdated = true while status = PUBLISHED
    const downstreamVersions = await pool.query<{
      id: string;
      status: string;
      is_outdated: boolean;
      outdated_at: Date | null;
    }>(
      `SELECT id, status, is_outdated, outdated_at FROM dataset_versions WHERE id = ANY($1::bigint[])`,
      [[dsBV1Id, dsCV2Id]],
    );
    expect(downstreamVersions.rows).toHaveLength(2);
    for (const v of downstreamVersions.rows) {
      expect(v.status).toBe(DatasetVersionStatus.PUBLISHED);
      expect(v.is_outdated).toBe(true);
      expect(v.outdated_at).not.toBeNull();
    }

    const dsBAfter = (
      await request(app.getHttpServer())
        .get(`/api/v1/datasets/${dsBId}`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .expect(200)
    ).body.data as { isOutdated: boolean };
    expect(dsBAfter.isOutdated).toBe(true);

    const graphAfter = (
      await request(app.getHttpServer())
        .get(`/api/v1/pipelines/${pipelineId}/graph`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .expect(200)
    ).body.data.nodes as Array<{ nodeKey: string; isOutdated?: boolean }>;
    expect(graphAfter.find((n) => n.nodeKey === 'ds_b')!.isOutdated).toBe(true);
    expect(graphAfter.find((n) => n.nodeKey === 'ds_c')!.isOutdated).toBe(true);
  });

  it('Scenario 5: Execution History & Lazy Lineage (UPSTREAM, DOWNSTREAM cursor, deduplication & bounds)', async () => {
    const byNode = await request(app.getHttpServer())
      .get(`/api/v1/transformers/${t1NodeId}/executions`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    expect(byNode.body.data).toHaveLength(1);
    expect(byNode.body.data[0].id).toBe(publishedExecutionId);

    const byProject = await request(app.getHttpServer())
      .get(`/api/v1/executions?projectId=${projectAId}`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    expect(byProject.body.data.some((e: { id: string }) => e.id === publishedExecutionId)).toBe(
      true,
    );

    const execDetail = (
      await request(app.getHttpServer())
        .get(`/api/v1/executions/${publishedExecutionId}`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .expect(200)
    ).body.data as { inputs: unknown[]; outputs: unknown[] };
    expect(execDetail.inputs).toHaveLength(2);
    expect(execDetail.outputs).toHaveLength(2);

    // Initial lineage via data-node and version endpoints
    for (const url of [
      `/api/v1/data-nodes/${dataNodeBId}/versions/${dsBV1Id}/lineage`,
      `/api/v1/versions/${dsBV1Id}/lineage`,
    ]) {
      const lin = (
        await request(app.getHttpServer())
          .get(url)
          .set('Authorization', `Bearer ${projAOperator.token}`)
          .expect(200)
      ).body.data as {
        root: { datasetVersionId: string; isOutdated: boolean };
        initialExpansion: {
          execution: { id: string } | null;
          upstreamNodes: Array<{ datasetVersionId: string }>;
        };
      };
      expect(lin.root).toMatchObject({ datasetVersionId: dsBV1Id, isOutdated: true });
      expect(lin.initialExpansion.execution?.id).toBe(publishedExecutionId);
      expect(lin.initialExpansion.upstreamNodes.map((u) => u.datasetVersionId)).toEqual(
        expect.arrayContaining([dsA1V1Id, dsA2V1Id]),
      );
    }

    // UPSTREAM expand on CR_APPLY version (sourceExecutionId === null) -> 200 OK with MANUAL_CR provenance
    const manualExpand = (
      await request(app.getHttpServer())
        .post('/api/v1/lineage/expand')
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send({ datasetVersionId: dsA1V1Id, direction: 'UPSTREAM' })
        .expect(200)
    ).body.data as {
      execution: unknown;
      upstreamNodes: unknown[];
      hasMore: boolean;
      sourceProvenance: { originType: string } | null;
    };
    expect(manualExpand.execution).toBeNull();
    expect(manualExpand.upstreamNodes).toEqual([]);
    expect(manualExpand.hasMore).toBe(false);
    expect(manualExpand.sourceProvenance?.originType).toBe('MANUAL_CR');

    // DOWNSTREAM expand with limit=1 cursor pagination covering both dsB v1 and dsC v2
    const page1 = (
      await request(app.getHttpServer())
        .post('/api/v1/lineage/expand')
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send({ datasetVersionId: dsA1V1Id, direction: 'DOWNSTREAM', limit: 1 })
        .expect(200)
    ).body.data as {
      downstreamEdges: Array<{ targetNode: { datasetVersionId: string } }>;
      hasMore: boolean;
      nextCursor: string | null;
    };
    expect(page1.downstreamEdges).toHaveLength(1);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = (
      await request(app.getHttpServer())
        .post('/api/v1/lineage/expand')
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send({
          datasetVersionId: dsA1V1Id,
          direction: 'DOWNSTREAM',
          limit: 1,
          cursor: page1.nextCursor,
        })
        .expect(200)
    ).body.data as {
      downstreamEdges: Array<{ targetNode: { datasetVersionId: string } }>;
      hasMore: boolean;
      nextCursor: string | null;
    };
    expect(page2.downstreamEdges).toHaveLength(1);
    expect(page2.hasMore).toBe(false);
    const allTargets = [
      ...page1.downstreamEdges.map((e) => e.targetNode.datasetVersionId),
      ...page2.downstreamEdges.map((e) => e.targetNode.datasetVersionId),
    ];
    expect(allTargets).toEqual(expect.arrayContaining([dsBV1Id, dsCV2Id]));

    // Deduplication flag via visitedVersionIds
    const dedupRes = (
      await request(app.getHttpServer())
        .post('/api/v1/lineage/expand')
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send({
          datasetVersionId: dsBV1Id,
          direction: 'UPSTREAM',
          visitedVersionIds: [dsA1V1Id],
        })
        .expect(200)
    ).body.data.upstreamNodes as Array<{ datasetVersionId: string; isDeduplicated: boolean }>;
    expect(dedupRes.find((n) => n.datasetVersionId === dsA1V1Id)!.isDeduplicated).toBe(true);
    expect(dedupRes.find((n) => n.datasetVersionId === dsA2V1Id)!.isDeduplicated).toBe(false);

    // Depth & limit bounds -> 400 VALIDATION_ERROR
    for (const badBody of [
      { datasetVersionId: dsBV1Id, direction: 'UPSTREAM', currentDepth: 50 },
      { datasetVersionId: dsBV1Id, direction: 'DOWNSTREAM', limit: 51 },
    ]) {
      const boundRes = await request(app.getHttpServer())
        .post('/api/v1/lineage/expand')
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send(badBody)
        .expect(400);
      expect(boundRes.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);
    }
  });

  it('Scenario 6: RBAC (4 Project Roles), DraftPublishPolicy, Idempotency & Cross-Project Anti-IDOR', async () => {
    // PUT /graph: PROJECT_ADMIN & DATA_OPERATOR allowed; DATA_REQUESTER & APPROVER -> 403
    for (const denied of [projARequester, projAApprover]) {
      await request(app.getHttpServer())
        .put(`/api/v1/pipelines/${pipelineId}/graph`)
        .set('Authorization', `Bearer ${denied.token}`)
        .send(buildFanInFanOutGraphBody('Denied'))
        .expect(403);
    }
    await request(app.getHttpServer())
      .put(`/api/v1/pipelines/${pipelineId}/graph`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send(buildFanInFanOutGraphBody('Admin save'))
      .expect(200);

    // POST .../execute: DATA_REQUESTER & APPROVER -> 403; missing Idempotency-Key -> 400
    for (const denied of [projARequester, projAApprover]) {
      await request(app.getHttpServer())
        .post(`/api/v1/pipelines/${pipelineId}/transformers/${t1NodeId}/execute`)
        .set('Authorization', `Bearer ${denied.token}`)
        .set('Idempotency-Key', `exec-denied-${randomUUID()}`)
        .send({
          transformationVersionId: validTransVersionId,
          inputVersions: { in_a1: dsA1V1Id, in_a2: dsA2V1Id },
        })
        .expect(403);
    }
    await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${t1NodeId}/execute`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({
        transformationVersionId: validTransVersionId,
        inputVersions: { in_a1: dsA1V1Id, in_a2: dsA2V1Id },
      })
      .expect(400);

    // Idempotency replay & mismatch on execute
    const execIdemKey = `exec-idem-${randomUUID()}`;
    const execRun = await triggerRun('execute', validTransVersionId, projAOperator.token, execIdemKey);
    const execReplay = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${t1NodeId}/execute`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', execIdemKey)
      .send({
        transformationVersionId: validTransVersionId,
        inputVersions: { in_a1: dsA1V1Id, in_a2: dsA2V1Id },
      })
      .expect(202);
    expect(execReplay.body.data).toEqual(execRun.body);

    const execMismatch = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${t1NodeId}/execute`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', execIdemKey)
      .send({
        transformationVersionId: validTransVersionId,
        inputVersions: { in_a1: dsA1V1Id, in_a2: dsA2V1Id },
        parameters: { changed: true },
      })
      .expect(409);
    expect(execMismatch.body.error.code).toBe(ErrorCode.IDEMPOTENCY_PAYLOAD_MISMATCH);

    // Run worker to produce draft for publish/reject RBAC + publish idempotency checks
    const w1 = await pipelineWorker.processTransformationRun(execRun.payload, {
      jobId: execRun.jobId,
      attemptsMade: 0,
      maxAttempts: 2,
    });
    expect(w1.status).toBe(TransformationRunStatus.SUCCESS);

    const draft1 = (
      await request(app.getHttpServer())
        .get(`/api/v1/transformers/${t1NodeId}/draft`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .expect(200)
    ).body.data as { id: string };

    // DATA_REQUESTER -> 403 on draft/publish and draft/reject
    await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/publish`)
      .set('Authorization', `Bearer ${projARequester.token}`)
      .set('Idempotency-Key', `pub-req-403-${randomUUID()}`)
      .send({ expectedDraftId: draft1.id })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/reject`)
      .set('Authorization', `Bearer ${projARequester.token}`)
      .send({ expectedDraftId: draft1.id })
      .expect(403);

    // Missing Idempotency-Key on publish -> 400
    await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/publish`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({ expectedDraftId: draft1.id })
      .expect(400);

    // DATA_OPERATOR self-publish allowed (DraftPublishPolicy) + Idempotency replay & mismatch
    const pubIdemKey = `pub-idem-${randomUUID()}`;
    const pubFirst = await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/publish`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', pubIdemKey)
      .send({ expectedDraftId: draft1.id })
      .expect(200);

    const pubReplay = await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/publish`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', pubIdemKey)
      .send({ expectedDraftId: draft1.id })
      .expect(200);
    expect(pubReplay.body.data).toEqual(pubFirst.body.data);

    const pubMismatch = await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/publish`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', pubIdemKey)
      .send({ expectedDraftId: '999999' })
      .expect(409);
    expect(pubMismatch.body.error.code).toBe(ErrorCode.IDEMPOTENCY_PAYLOAD_MISMATCH);

    // Create another draft and verify APPROVER is allowed on draft/reject
    const execRun2 = await triggerRun('execute', validTransVersionId);
    const w2 = await pipelineWorker.processTransformationRun(execRun2.payload, {
      jobId: execRun2.jobId,
      attemptsMade: 0,
      maxAttempts: 2,
    });
    expect(w2.status).toBe(TransformationRunStatus.SUCCESS);
    await request(app.getHttpServer())
      .post(`/api/v1/transformers/${t1NodeId}/draft/reject`)
      .set('Authorization', `Bearer ${projAApprover.token}`)
      .send({ reason: 'Rejected by approver' })
      .expect(200);

    // All 4 project roles can read executions & expand lineage
    for (const user of [projAAdmin, projAOperator, projARequester, projAApprover]) {
      await request(app.getHttpServer())
        .get(`/api/v1/executions?projectId=${projectAId}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
      await request(app.getHttpServer())
        .post('/api/v1/lineage/expand')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ datasetVersionId: dsBV1Id, direction: 'UPSTREAM' })
        .expect(200);
    }

    // Cross-Project Anti-IDOR: projBAdmin gets 403 FORBIDDEN on all projectA endpoints
    await request(app.getHttpServer())
      .get(`/api/v1/pipelines/${pipelineId}/graph`)
      .set('Authorization', `Bearer ${projBAdmin.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/executions/${publishedExecutionId}`)
      .set('Authorization', `Bearer ${projBAdmin.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/data-nodes/${dataNodeBId}/versions/${dsBV1Id}/lineage`)
      .set('Authorization', `Bearer ${projBAdmin.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/lineage/expand')
      .set('Authorization', `Bearer ${projBAdmin.token}`)
      .send({ datasetVersionId: dsBV1Id, direction: 'UPSTREAM' })
      .expect(403);
  });
});
