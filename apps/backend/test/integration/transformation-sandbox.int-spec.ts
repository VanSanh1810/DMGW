import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import * as path from 'node:path';
import {
  AuditActorType,
  DatasetVersionOperationType,
  ErrorCode,
  LogStreamType,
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
import { resolveSandboxWorkRoot } from '../../src/core/infrastructure/sandbox/sandbox-path.helper';
import {
  SANDBOX_RUNNER_PORT,
  type SandboxContainerInspectInfo,
  type SandboxRunnerPort,
} from '../../src/core/infrastructure/sandbox/sandbox-runner.port';
import { PipelineWorkerService } from '../../src/modules/pipeline/services/pipeline-worker.service';
import { SandboxReaperService } from '../../src/modules/pipeline/services/sandbox-reaper.service';
import { VersioningFacade } from '../../src/modules/versioning/facades/versioning.facade';
import { WorkerAppModule } from '../../src/worker.module';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

jest.setTimeout(180_000);

type TestUser = { id: string; email: string; fullName: string; token: string };

function dockerProxyRequest(
  method: string,
  reqPath: string,
  body?: unknown,
): Promise<{ statusCode: number; body: string }> {
  const base = new URL(getEnv().DOCKER_PROXY_URL || 'http://127.0.0.1:2375');
  const payload = body !== undefined ? JSON.stringify(body) : undefined;
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: base.hostname,
        port: base.port ? Number(base.port) : 2375,
        path: reqPath,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
          : undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          resolve({ statusCode: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        );
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('Transformation Sandbox, Pipeline Worker & Reaper (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let pipelineWorker: PipelineWorkerService;
  let sandboxReaper: SandboxReaperService;
  let sandboxRunner: SandboxRunnerPort;
  let duckDbFactory: DuckDbEphemeralFactory;
  let versioningFacade: VersioningFacade;
  let workerDbService: DatabaseService;
  let s3Service: S3Service;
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
  let runtimeImageTag: string;
  let pandasAllowedVersion: string;

  let sourceDatasetId: string;
  let targetDatasetId: string;
  let sourceV1Id: string;
  let targetV1Id: string;

  let pipelineId: string;
  let transformerNodeId: string;
  let happyVersionId: string;
  let happyRunId: string;

  const s3KeysToCleanup: string[] = [];
  const createdRunIds = new Set<string>();
  const createdContainerIds = new Set<string>();
  const enqueuedJobs: Array<{
    name: string;
    payload: TransformRunJobPayload;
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

  async function createDatasetWithActiveSchema(code: string, name: string) {
    const dsId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${projAAdmin.token}`)
        .set('Idempotency-Key', `ds-${code}-${randomUUID()}`)
        .send({ projectId: projectAId, code, name, domainType: 'MASTER' })
        .expect(201)
    ).body.data.id as string;

    const schemaId = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${dsId}/schemas`)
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
      .post(`/api/v1/datasets/${dsId}/schemas/${schemaId}/activate`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);

    return { datasetId: dsId, schemaId };
  }

  async function seedParquetVersion(
    datasetId: string,
    schemaVersionId: string,
    rowsSql: string,
    recordCount: number,
  ): Promise<string> {
    const s3Key = `tests/${testDb.dbName}/${datasetId}/v1-${randomUUID()}.parquet`;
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

    const published = await workerDbService.withTransaction((tx) =>
      versioningFacade.publishVersion(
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
      ),
    );
    return published.version.id;
  }

  async function createTransformVersion(sourceCode: string, token = projAOperator.token) {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/transformers/${transformerNodeId}/versions`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        sourceCode,
        runtimeImageId,
        dependencyManifest: { pandas: pandasAllowedVersion },
        inputContract: { src: { datasetId: sourceDatasetId } },
        outputContract: { out_data: { targetDatasetId } },
      })
      .expect(201);
    return res.body.data.id as string;
  }

  async function triggerExecTest(versionId: string, token = projAOperator.token) {
    enqueuedJobs.length = 0;
    const res = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${transformerNodeId}/exec-test`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', `exec-${randomUUID()}`)
      .send({
        transformationVersionId: versionId,
        inputVersions: { src: sourceV1Id },
      })
      .expect(202);

    const runId = res.body.data.resourceId as string;
    const jobId = res.body.data.jobId as string;
    createdRunIds.add(runId);
    const payload = enqueuedJobs[0]!.payload;
    return { runId, jobId: `${jobId}-${testDb.dbName}`, payload };
  }

  async function getAuditActionsForRun(runId: string): Promise<Array<{ action: string; actorType: string }>> {
    const res = await pool.query<{ action: string; actor_type: string }>(
      `SELECT action, actor_type FROM audit_events WHERE resource_id = $1 ORDER BY created_at ASC, id ASC`,
      [runId],
    );
    return res.rows.map((r) => ({ action: r.action, actorType: r.actor_type }));
  }

  async function setProjectConfig(configs: Array<{ configKey: string; configValue: number }>) {
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${projectAId}/config`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ configs })
      .expect(200);
  }

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    pool = new Pool({ connectionString: testDb.databaseUrl });

    const mockQueueProducer = {
      enqueueDataHeavy: jest.fn(async () => 'mock-data-heavy'),
      enqueueTransformExec: jest.fn(
        async (name: string, payload: TransformRunJobPayload, opts?: Record<string, unknown>) => {
          enqueuedJobs.push({ name, payload, opts });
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
    sandboxReaper = workerModuleRef.get(SandboxReaperService);
    sandboxRunner = workerModuleRef.get<SandboxRunnerPort>(SANDBOX_RUNNER_PORT);
    duckDbFactory = workerModuleRef.get(DuckDbEphemeralFactory);
    versioningFacade = workerModuleRef.get(VersioningFacade);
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
        .send({ code: 'ORG_SBX_INT', name: 'Sandbox Org' })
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
        .send({ organizationId: orgId, code: 'PROJ_SBX_A', name: 'Sandbox Project A' })
        .expect(201)
    ).body.data.id as string;

    projectBId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_SBX_B', name: 'Sandbox Project B' })
        .expect(201)
    ).body.data.id as string;

    projAAdmin = await createProjectUser(
      'sbx-admin-a@dmgw.local',
      'Project A Admin',
      projectAId,
      [RoleCode.PROJECT_ADMIN],
    );
    projAOperator = await createProjectUser(
      'sbx-op-a@dmgw.local',
      'Project A Operator',
      projectAId,
      [RoleCode.DATA_OPERATOR],
    );
    projARequester = await createProjectUser(
      'sbx-req-a@dmgw.local',
      'Project A Requester',
      projectAId,
      [RoleCode.DATA_REQUESTER],
    );
    projAApprover = await createProjectUser(
      'sbx-appr-a@dmgw.local',
      'Project A Approver',
      projectAId,
      [RoleCode.APPROVER],
    );
    projBAdmin = await createProjectUser(
      'sbx-admin-b@dmgw.local',
      'Project B Admin',
      projectBId,
      [RoleCode.PROJECT_ADMIN],
    );

    // Override Project A sandbox limits for Windows 8 GB RAM host BEFORE running any container
    await setProjectConfig([
      { configKey: SystemConfigKey.SANDBOX_MAX_VCPU, configValue: 0.5 },
      { configKey: SystemConfigKey.SANDBOX_MAX_MEMORY_GB, configValue: 0.5 },
    ]);

    // Verify seeded default runtime image
    const imagesRes = await request(app.getHttpServer())
      .get('/api/v1/runtime-images')
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);
    const images = imagesRes.body.data as Array<{
      id: string;
      imageTag: string;
      status: string;
      isDefault: boolean;
      allowedPackages: Record<string, string>;
    }>;
    const defaultImg = images.find((img) => img.imageTag === 'dmgw-py-runtime:1.0.0');
    expect(defaultImg).toBeDefined();
    expect(defaultImg!.isDefault).toBe(true);
    expect(defaultImg!.allowedPackages.pandas).toBeTruthy();

    runtimeImageId = defaultImg!.id;
    runtimeImageTag = defaultImg!.imageTag;
    pandasAllowedVersion = defaultImg!.allowedPackages.pandas!;

    // Seed source_ds and target_ds with real Parquet v1 versions
    const src = await createDatasetWithActiveSchema('SOURCE_DS', 'Source Dataset');
    const tgt = await createDatasetWithActiveSchema('TARGET_DS', 'Target Dataset');
    sourceDatasetId = src.datasetId;
    targetDatasetId = tgt.datasetId;

    sourceV1Id = await seedParquetVersion(
      sourceDatasetId,
      src.schemaId,
      `SELECT 'R1' AS id, 10::INTEGER AS amount UNION ALL SELECT 'R2' AS id, 25::INTEGER AS amount`,
      2,
    );
    targetV1Id = await seedParquetVersion(
      targetDatasetId,
      tgt.schemaId,
      `SELECT 'T1' AS id, 99::INTEGER AS amount`,
      1,
    );

    // Create Pipeline + Transformer Node
    pipelineId = (
      await request(app.getHttpServer())
        .post('/api/v1/pipelines')
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send({ projectId: projectAId, code: 'PIPE_SBX_1', name: 'Sandbox Pipeline' })
        .expect(201)
    ).body.data.id as string;

    transformerNodeId = (
      await request(app.getHttpServer())
        .post(`/api/v1/pipelines/${pipelineId}/transformers`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send({ nodeKey: 'double_amount', name: 'Double Amount Transformer' })
        .expect(201)
    ).body.data.id as string;
  });

  afterAll(async () => {
    if (sandboxRunner) {
      const belongsToSuite = (c: { id: string; labels?: Record<string, string> }) =>
        createdContainerIds.has(c.id) ||
        Object.values(c.labels ?? {}).some((v) => v.includes(testDb.dbName));
      const managed = await sandboxRunner.listManagedContainers().catch(() => []);
      const lingering = managed.filter(
        (c) =>
          belongsToSuite(c) &&
          ((c.executionId && createdRunIds.has(c.executionId)) || createdContainerIds.has(c.id)),
      );
      for (const c of lingering) {
        await sandboxRunner.removeContainer(c.id, true).catch(() => undefined);
      }
      expect(lingering).toHaveLength(0);
    }

    if (pool && s3Service) {
      const [versionKeys, cleanupKeys] = await Promise.all([
        pool.query<{ k: string }>(`SELECT s3_key AS k FROM dataset_versions WHERE s3_key IS NOT NULL`),
        pool.query<{ k: string }>(`SELECT s3_key AS k FROM pending_artifact_cleanups`),
      ]);
      for (const r of [...versionKeys.rows, ...cleanupKeys.rows]) {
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

  it('1. enforces allowlist, idempotency, AC-17 inputVersions, and PIPELINE_MAX_DAG_NODES guards', async () => {
    // Disallowed package & wrong version -> 422 DISALLOWED_DEPENDENCY
    for (const dependencyManifest of [{ requests: '2.31.0' }, { pandas: '1.0.0' }]) {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/transformers/${transformerNodeId}/versions`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send({
          sourceCode: 'def transform(inputs, context):\n    return {"out_data": inputs["src"]}',
          runtimeImageId,
          dependencyManifest,
          inputContract: { src: { datasetId: sourceDatasetId } },
          outputContract: { out_data: { targetDatasetId } },
        })
        .expect(422);
      expect(res.body.error.code).toBe(ErrorCode.DISALLOWED_DEPENDENCY);
    }

    const vId = await createTransformVersion(
      'def transform(inputs, context):\n    return {"out_data": inputs["src"]}',
    );

    // Missing Idempotency-Key -> 400 VALIDATION_ERROR
    const noKey = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${transformerNodeId}/exec-test`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({ transformationVersionId: vId, inputVersions: { src: sourceV1Id } })
      .expect(400);
    expect(noKey.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // Idempotency replay returns identical 202 payload; payload mismatch returns 409
    const idemKey = `idem-exec-${randomUUID()}`;
    const first = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${transformerNodeId}/exec-test`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ transformationVersionId: vId, inputVersions: { src: sourceV1Id } })
      .expect(202);
    createdRunIds.add(first.body.data.resourceId as string);

    const replay = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${transformerNodeId}/exec-test`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ transformationVersionId: vId, inputVersions: { src: sourceV1Id } })
      .expect(202);
    expect(replay.body.data).toEqual(first.body.data);

    const mismatch = await request(app.getHttpServer())
      .post(`/api/v1/pipelines/${pipelineId}/transformers/${transformerNodeId}/exec-test`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', idemKey)
      .send({
        transformationVersionId: vId,
        inputVersions: { src: sourceV1Id },
        parameters: { diff: true },
      })
      .expect(409);
    expect(mismatch.body.error.code).toBe(ErrorCode.IDEMPOTENCY_PAYLOAD_MISMATCH);

    // Cancel the queued idempotency test run to keep state tidy
    await request(app.getHttpServer())
      .post(`/api/v1/runs/${first.body.data.resourceId as string}/cancel`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);

    // AC-17: missing, extra, or wrong-dataset inputVersions -> 400 VALIDATION_ERROR
    for (const inputVersions of [
      {},
      { src: sourceV1Id, extra: sourceV1Id },
      { src: targetV1Id },
    ]) {
      const badInput = await request(app.getHttpServer())
        .post(`/api/v1/pipelines/${pipelineId}/transformers/${transformerNodeId}/exec-test`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .set('Idempotency-Key', `ac17-${randomUUID()}`)
        .send({ transformationVersionId: vId, inputVersions })
        .expect(400);
      expect(badInput.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);
    }

    // PIPELINE_MAX_DAG_NODES = 1 blocks 2nd transformer node, then restore to 100
    await setProjectConfig([{ configKey: SystemConfigKey.PIPELINE_MAX_DAG_NODES, configValue: 1 }]);
    try {
      const limitRes = await request(app.getHttpServer())
        .post(`/api/v1/pipelines/${pipelineId}/transformers`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send({ nodeKey: 'second_node', name: 'Blocked Node' })
        .expect(400);
      expect(limitRes.body.error.code).toBe(ErrorCode.DAG_NODE_LIMIT_EXCEEDED);
    } finally {
      await setProjectConfig([
        { configKey: SystemConfigKey.PIPELINE_MAX_DAG_NODES, configValue: 100 },
      ]);
    }
  });

  it('2. Scenario 1: executes happy-path pandas EXEC_TEST -> SUCCESS with incremental logs, audit, and full cleanup', async () => {
    happyVersionId = await createTransformVersion(
      [
        'import time',
        'import pandas as pd',
        'def transform(inputs, context):',
        '    df = inputs["src"].copy()',
        '    df["doubled"] = df["amount"] * 2',
        '    print("LINE_ONE")',
        '    time.sleep(0.15)',
        '    print("LINE_TWO")',
        '    return {"out_data": df}',
      ].join('\n'),
    );

    const { runId, jobId, payload } = await triggerExecTest(happyVersionId);
    happyRunId = runId;

    const result = await pipelineWorker.processTransformationRun(payload, {
      jobId,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    expect(result).toEqual({ runId, status: TransformationRunStatus.SUCCESS });

    const runRes = await request(app.getHttpServer())
      .get(`/api/v1/runs/${runId}`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    expect(runRes.body.data.status).toBe(TransformationRunStatus.SUCCESS);
    expect(runRes.body.data.containerId).toBeTruthy();
    expect(runRes.body.data.completedAt).toBeTruthy();

    // Incremental log polling with cursor
    const page1 = await request(app.getHttpServer())
      .get(`/api/v1/runs/${runId}/logs?afterOffset=0&limit=1`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    expect(page1.body.data.entries).toHaveLength(1);
    const firstOffset = page1.body.data.nextOffset as number;
    expect(firstOffset).toBeGreaterThan(0);

    const page2 = await request(app.getHttpServer())
      .get(`/api/v1/runs/${runId}/logs?afterOffset=${firstOffset}&limit=100`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);

    const allEntries = [
      ...(page1.body.data.entries as Array<{ seqOffset: number; content: string }>),
      ...(page2.body.data.entries as Array<{ seqOffset: number; content: string }>),
    ];
    for (let i = 1; i < allEntries.length; i += 1) {
      expect(allEntries[i]!.seqOffset).toBeGreaterThan(allEntries[i - 1]!.seqOffset);
    }
    const combinedOutput = allEntries.map((e) => e.content).join('\n');
    expect(combinedOutput).toContain('LINE_ONE');
    expect(combinedOutput).toContain('LINE_TWO');

    // Audit trail
    const actions = (await getAuditActionsForRun(runId)).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'TRANSFORMATION_RUN_QUEUED',
        'TRANSFORMATION_RUN_STARTED',
        'TRANSFORMATION_RUN_SUCCEEDED',
      ]),
    );

    // Container and temp dir cleanup
    expect(await sandboxRunner.inspectContainer(runRes.body.data.containerId as string)).toBeNull();
    const workRoot = resolveSandboxWorkRoot(getEnv().SANDBOX_WORK_DIR);
    const rootEntries = await fs.readdir(workRoot).catch(() => []);
    expect(rootEntries.some((name) => name.includes(jobId))).toBe(false);
  });

  it('3. Scenario 2: enforces TWO-LAYER isolation (Import Guard + Docker RO mounts/rootfs + --network=none)', async () => {
    // Layer 1: Import Guard blocks os, socket, subprocess, requests (exit code 42)
    for (const forbiddenMod of ['os', 'socket', 'subprocess', 'requests']) {
      const vId = await createTransformVersion(
        `import ${forbiddenMod}\ndef transform(inputs, context):\n    return {"out_data": inputs["src"]}`,
      );
      const { runId, jobId, payload } = await triggerExecTest(vId);
      const res = await pipelineWorker.processTransformationRun(payload, {
        jobId,
        attemptsMade: 0,
        maxAttempts: 3,
      });
      expect(res.status).toBe(TransformationRunStatus.FAILED);

      const runDetail = (
        await request(app.getHttpServer())
          .get(`/api/v1/runs/${runId}`)
          .set('Authorization', `Bearer ${projAOperator.token}`)
          .expect(200)
      ).body.data as { errorSummary: string | null };
      expect(runDetail.errorSummary).toMatch(/42|Import Guard/i);

      const logs = (
        await request(app.getHttpServer())
          .get(`/api/v1/runs/${runId}/logs?afterOffset=0&limit=100`)
          .set('Authorization', `Bearer ${projAOperator.token}`)
          .expect(200)
      ).body.data.entries as Array<{ streamType: string; content: string }>;
      const stderrText = logs
        .filter((l) => l.streamType === LogStreamType.STDERR)
        .map((l) => l.content)
        .join('\n');
      expect(stderrText).toContain('[IMPORT_GUARD]');
    }

    // Layer 2a: Real Docker :ro /inputs and --read-only rootfs trigger Linux EROFS
    for (const evilPath of ['/inputs/evil.parquet', '/evil.parquet']) {
      const vId = await createTransformVersion(
        [
          'def transform(inputs, context):',
          `    inputs["src"].to_parquet("${evilPath}")`,
          '    return {"out_data": inputs["src"]}',
        ].join('\n'),
      );
      const { runId, jobId, payload } = await triggerExecTest(vId);
      const res = await pipelineWorker.processTransformationRun(payload, {
        jobId,
        attemptsMade: 0,
        maxAttempts: 3,
      });
      expect(res.status).toBe(TransformationRunStatus.FAILED);

      const logs = (
        await request(app.getHttpServer())
          .get(`/api/v1/runs/${runId}/logs?afterOffset=0&limit=100`)
          .set('Authorization', `Bearer ${projAOperator.token}`)
          .expect(200)
      ).body.data.entries as Array<{ streamType: string; content: string }>;
      const stderrText = logs
        .filter((l) => l.streamType === LogStreamType.STDERR)
        .map((l) => l.content)
        .join('\n');
      expect(stderrText).toContain('Read-only file system');
    }

    // Layer 2b: Real Docker --network=none + inspectContainer at namespace level
    const directJobDir = path.join(
      resolveSandboxWorkRoot(getEnv().SANDBOX_WORK_DIR),
      `net-none-${testDb.dbName}-${Date.now()}`,
    );
    await fs.mkdir(path.join(directJobDir, 'inputs'), { recursive: true });
    await fs.mkdir(path.join(directJobDir, 'outputs'), { recursive: true });

    let inspected: SandboxContainerInspectInfo | null = null;
    let directContainerId: string | undefined;
    const stderrChunks: string[] = [];
    try {
      const execResult = await sandboxRunner.execute({
        runId: `net-check-${testDb.dbName}`,
        jobDir: directJobDir,
        runtimeImageTag,
        dependencyManifest: { pandas: pandasAllowedVersion },
        maxVcpu: 0.5,
        maxMemoryGb: 0.5,
        timeoutSec: 15,
        entrypointOverride: [
          'python',
          '-c',
          "import socket; s=socket.socket(); s.settimeout(2); s.connect(('1.1.1.1', 53))",
        ],
        onContainerCreated: async (cid) => {
          directContainerId = cid;
          createdContainerIds.add(cid);
          inspected = await sandboxRunner.inspectContainer(cid);
        },
        onLogChunk: (streamType, chunk) => {
          if (streamType === 'STDERR') stderrChunks.push(chunk);
        },
      });

      expect(inspected).not.toBeNull();
      expect(inspected!.networkMode).toBe('none');
      expect(inspected!.readonlyRootfs).toBe(true);
      expect(inspected!.user).toBe('10001:10001');
      expect(inspected!.nanoCpus).toBe(500_000_000);
      expect(inspected!.mounts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ destination: '/inputs', rw: false }),
          expect.objectContaining({ destination: '/outputs', rw: true }),
        ]),
      );

      expect(execResult.exitCode).not.toBe(0);
      expect(stderrChunks.join('\n')).toMatch(/Network is unreachable|OSError/i);
    } finally {
      if (directContainerId) {
        await sandboxRunner.removeContainer(directContainerId, true).catch(() => undefined);
      }
      await fs.rm(directJobDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('4. Scenario 3: enforces TIMEOUT with force kill/remove, audit event, and temp dir cleanup', async () => {
    await setProjectConfig([
      { configKey: SystemConfigKey.TRANSFORM_EXEC_TEST_TIMEOUT_SEC, configValue: 2 },
    ]);

    try {
      const vId = await createTransformVersion(
        [
          'import time',
          'def transform(inputs, context):',
          '    print("START_SLEEP")',
          '    time.sleep(30)',
          '    return {"out_data": inputs["src"]}',
        ].join('\n'),
      );
      const { runId, jobId, payload } = await triggerExecTest(vId);
      const res = await pipelineWorker.processTransformationRun(payload, {
        jobId,
        attemptsMade: 0,
        maxAttempts: 3,
      });
      expect(res.status).toBe(TransformationRunStatus.TIMEOUT);

      const runDetail = (
        await request(app.getHttpServer())
          .get(`/api/v1/runs/${runId}`)
          .set('Authorization', `Bearer ${projAOperator.token}`)
          .expect(200)
      ).body.data as { status: string; containerId: string | null };
      expect(runDetail.status).toBe(TransformationRunStatus.TIMEOUT);
      expect(runDetail.containerId).toBeTruthy();
      expect(await sandboxRunner.inspectContainer(runDetail.containerId!)).toBeNull();

      const actions = (await getAuditActionsForRun(runId)).map((a) => a.action);
      expect(actions).toContain('TRANSFORMATION_RUN_TIMED_OUT');

      const workRoot = resolveSandboxWorkRoot(getEnv().SANDBOX_WORK_DIR);
      const rootEntries = await fs.readdir(workRoot).catch(() => []);
      expect(rootEntries.some((name) => name.includes(jobId))).toBe(false);
    } finally {
      await setProjectConfig([
        { configKey: SystemConfigKey.TRANSFORM_EXEC_TEST_TIMEOUT_SEC, configValue: 60 },
      ]);
    }
  });

  it('5. Scenario 4: handles QUEUED -> CANCELLED, RUNNING -> CANCELLING -> CANCELLED via heartbeat, and rejects terminal cancel', async () => {
    // 5a. QUEUED -> CANCELLED
    const sleepVersionId = await createTransformVersion(
      [
        'import time',
        'def transform(inputs, context):',
        '    print("SLEEPING")',
        '    time.sleep(30)',
        '    return {"out_data": inputs["src"]}',
      ].join('\n'),
    );

    const queued = await triggerExecTest(sleepVersionId);
    const cancelQueued = await request(app.getHttpServer())
      .post(`/api/v1/runs/${queued.runId}/cancel`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    expect(cancelQueued.body.data.run.status).toBe(TransformationRunStatus.CANCELLED);

    const queuedAudit = (await getAuditActionsForRun(queued.runId)).map((a) => a.action);
    expect(queuedAudit).toContain('TRANSFORMATION_RUN_CANCELLED');

    const skippedRes = await pipelineWorker.processTransformationRun(queued.payload, {
      jobId: queued.jobId,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    expect(skippedRes).toMatchObject({
      runId: queued.runId,
      status: TransformationRunStatus.CANCELLED,
      skipped: true,
    });

    // 5b. RUNNING -> CANCELLING -> CANCELLED via heartbeat
    const running = await triggerExecTest(sleepVersionId);
    const workerPromise = pipelineWorker.processTransformationRun(running.payload, {
      jobId: running.jobId,
      attemptsMade: 0,
      maxAttempts: 3,
    });

    let containerId: string | null = null;
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const poll = await request(app.getHttpServer())
        .get(`/api/v1/runs/${running.runId}`)
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .expect(200);
      if (
        poll.body.data.status === TransformationRunStatus.RUNNING &&
        poll.body.data.containerId
      ) {
        containerId = poll.body.data.containerId as string;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(containerId).toBeTruthy();

    const cancelRunning = await request(app.getHttpServer())
      .post(`/api/v1/runs/${running.runId}/cancel`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    expect(cancelRunning.body.data.run.status).toBe(TransformationRunStatus.CANCELLING);

    const finalRes = await workerPromise;
    expect(finalRes.status).toBe(TransformationRunStatus.CANCELLED);
    expect(await sandboxRunner.inspectContainer(containerId!)).toBeNull();

    const runningAudit = (await getAuditActionsForRun(running.runId)).map((a) => a.action);
    expect(runningAudit).toEqual(
      expect.arrayContaining([
        'TRANSFORMATION_RUN_CANCEL_REQUESTED',
        'TRANSFORMATION_RUN_CANCELLED',
      ]),
    );

    // 5c. Cancelling a terminal run -> 409 INVALID_STATE_TRANSITION
    const terminalCancel = await request(app.getHttpServer())
      .post(`/api/v1/runs/${running.runId}/cancel`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(409);
    expect(terminalCancel.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);
  });

  it('6. Scenario 5: SandboxReaperService reaps expired managed container and marks run SYSTEM_ERROR with audit', async () => {
    const { runId } = await triggerExecTest(happyVersionId);
    await pool.query(
      `UPDATE transformation_runs SET status = 'RUNNING', started_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [runId],
    );

    const createRes = await dockerProxyRequest('POST', '/containers/create', {
      Image: runtimeImageTag,
      Entrypoint: ['python', '-c', 'import time; time.sleep(60)'],
      Labels: {
        'dmgw.managed': 'true',
        'dmgw.execution_id': runId,
        'dmgw.expires_at': new Date(Date.now() - 60_000).toISOString(),
      },
      HostConfig: {
        NetworkMode: 'none',
        NanoCpus: 500_000_000,
        Memory: 512 * 1024 * 1024,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const orphanContainerId = (JSON.parse(createRes.body) as { Id: string }).Id;
    createdContainerIds.add(orphanContainerId);

    try {
      const startRes = await dockerProxyRequest(
        'POST',
        `/containers/${encodeURIComponent(orphanContainerId)}/start`,
      );
      expect([204, 304]).toContain(startRes.statusCode);

      const reapResult = await sandboxReaper.reapExpiredContainers();
      expect(reapResult.reapedContainerIds).toContain(orphanContainerId);
      expect(await sandboxRunner.inspectContainer(orphanContainerId)).toBeNull();

      const runDetail = (
        await request(app.getHttpServer())
          .get(`/api/v1/runs/${runId}`)
          .set('Authorization', `Bearer ${projAOperator.token}`)
          .expect(200)
      ).body.data as { status: string };
      expect(runDetail.status).toBe(TransformationRunStatus.SYSTEM_ERROR);

      const auditRows = await getAuditActionsForRun(runId);
      expect(auditRows).toEqual(
        expect.arrayContaining([
          { action: 'SANDBOX_CONTAINER_REAPED', actorType: AuditActorType.SYSTEM },
        ]),
      );
    } finally {
      await sandboxRunner.removeContainer(orphanContainerId, true).catch(() => undefined);
    }
  });

  it('7. Scenario 6: enforces 4-role RBAC matrix and Cross-Project Anti-IDOR', async () => {
    // All 4 Project A roles have PIPELINE_READ & TRANSFORM_READ
    for (const user of [projAAdmin, projAOperator, projARequester, projAApprover]) {
      await request(app.getHttpServer())
        .get(`/api/v1/pipelines/${pipelineId}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/transformers/${transformerNodeId}/versions`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/runs/${happyRunId}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/runs/${happyRunId}/logs`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);
    }

    // PROJECT_ADMIN can manage/execute/cancel; DATA_REQUESTER & APPROVER get 403 on write/execute/cancel
    const adminRun = await triggerExecTest(happyVersionId, projAAdmin.token);
    await request(app.getHttpServer())
      .post(`/api/v1/runs/${adminRun.runId}/cancel`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);

    for (const readOnlyUser of [projARequester, projAApprover]) {
      const createPipe = await request(app.getHttpServer())
        .post('/api/v1/pipelines')
        .set('Authorization', `Bearer ${readOnlyUser.token}`)
        .send({ projectId: projectAId, code: 'FORBIDDEN_PIPE', name: 'Forbidden' })
        .expect(403);
      expect(createPipe.body.error.code).toBe(ErrorCode.FORBIDDEN);

      const createVer = await request(app.getHttpServer())
        .post(`/api/v1/transformers/${transformerNodeId}/versions`)
        .set('Authorization', `Bearer ${readOnlyUser.token}`)
        .send({
          sourceCode: 'def transform(inputs, context):\n    return {"out_data": inputs["src"]}',
          runtimeImageId,
          dependencyManifest: { pandas: pandasAllowedVersion },
          inputContract: { src: { datasetId: sourceDatasetId } },
          outputContract: { out_data: { targetDatasetId } },
        })
        .expect(403);
      expect(createVer.body.error.code).toBe(ErrorCode.FORBIDDEN);

      const execTest = await request(app.getHttpServer())
        .post(`/api/v1/pipelines/${pipelineId}/transformers/${transformerNodeId}/exec-test`)
        .set('Authorization', `Bearer ${readOnlyUser.token}`)
        .set('Idempotency-Key', `forbid-${randomUUID()}`)
        .send({ transformationVersionId: happyVersionId, inputVersions: { src: sourceV1Id } })
        .expect(403);
      expect(execTest.body.error.code).toBe(ErrorCode.FORBIDDEN);

      const cancel = await request(app.getHttpServer())
        .post(`/api/v1/runs/${happyRunId}/cancel`)
        .set('Authorization', `Bearer ${readOnlyUser.token}`)
        .expect(403);
      expect(cancel.body.error.code).toBe(ErrorCode.FORBIDDEN);
    }

    // Cross-Project Anti-IDOR: Project B Admin gets 403 on all Project A pipeline/run endpoints
    const crossProjectChecks = [
      request(app.getHttpServer())
        .get(`/api/v1/pipelines/${pipelineId}`)
        .set('Authorization', `Bearer ${projBAdmin.token}`),
      request(app.getHttpServer())
        .get(`/api/v1/transformers/${transformerNodeId}/versions`)
        .set('Authorization', `Bearer ${projBAdmin.token}`),
      request(app.getHttpServer())
        .post(`/api/v1/transformers/${transformerNodeId}/versions`)
        .set('Authorization', `Bearer ${projBAdmin.token}`)
        .send({
          sourceCode: 'def transform(inputs, context):\n    return {"out_data": inputs["src"]}',
          runtimeImageId,
          dependencyManifest: { pandas: pandasAllowedVersion },
          inputContract: { src: { datasetId: sourceDatasetId } },
          outputContract: { out_data: { targetDatasetId } },
        }),
      request(app.getHttpServer())
        .post(`/api/v1/pipelines/${pipelineId}/transformers/${transformerNodeId}/exec-test`)
        .set('Authorization', `Bearer ${projBAdmin.token}`)
        .set('Idempotency-Key', `idor-${randomUUID()}`)
        .send({ transformationVersionId: happyVersionId, inputVersions: { src: sourceV1Id } }),
      request(app.getHttpServer())
        .get(`/api/v1/runs/${happyRunId}`)
        .set('Authorization', `Bearer ${projBAdmin.token}`),
      request(app.getHttpServer())
        .get(`/api/v1/runs/${happyRunId}/logs`)
        .set('Authorization', `Bearer ${projBAdmin.token}`),
      request(app.getHttpServer())
        .post(`/api/v1/runs/${happyRunId}/cancel`)
        .set('Authorization', `Bearer ${projBAdmin.token}`),
    ];

    for (const reqPromise of crossProjectChecks) {
      const res = await reqPromise.expect(403);
      expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
    }
  });
});
