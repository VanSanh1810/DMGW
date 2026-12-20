import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  AuditActorType,
  ChangeRequestStatus,
  DataBatchStatus,
  ErrorCode,
  ImportMode,
  type IntakeJobPayload,
  RECONCILIATION_RUN_JOB,
  ReconciliationClassification,
  type ReconciliationJobPayload,
  ReconciliationStatus,
  RoleCode,
  SchemaFieldDataType,
  type SourceScopeDto,
} from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { UnrecoverableError } from 'bullmq';
import cookieParser from 'cookie-parser';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { getEnv } from '../../src/core/config/env';
import { DatabaseService } from '../../src/core/infrastructure/database/database.service';
import { DuckDbEphemeralFactory } from '../../src/core/infrastructure/duckdb/duckdb.module';
import { QueueProducerService } from '../../src/core/infrastructure/queue/queue.module';
import { S3Service } from '../../src/core/infrastructure/s3/s3.module';
import { IntakeWorkerService } from '../../src/modules/intake/services/intake-worker.service';
import { ReconciliationWorkerService } from '../../src/modules/reconciliation/services/reconciliation-worker.service';
import { WorkerAppModule } from '../../src/worker.module';
import { DataHeavyProcessor } from '../../src/worker/worker.processors';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

type BaseRow = {
  plant_code: string;
  asset_code: string;
  asset_name: string;
  qty: number;
  status: string;
};

describe('Reconciliation Engine, Diff Parquet httpfs Query, Scopes & Drift Guard (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let intakeWorker: IntakeWorkerService;
  let recWorker: ReconciliationWorkerService;
  let duckdbFactory: DuckDbEphemeralFactory;
  let s3Service: S3Service;
  let pool: Pool;

  let adminToken: string;
  let projectId: string;
  let datasetId: string;
  let dataSourceId: string;
  let activeSchemaId: string;
  let initialCrId: string;
  let baseV1Id: string;

  const s3KeysToCleanup: string[] = [];
  const enqueuedJobs: Array<{
    name: string;
    payload: unknown;
    opts: Record<string, unknown> | undefined;
  }> = [];

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    pool = new Pool({ connectionString: testDb.databaseUrl });

    const mockQueueProducer = {
      enqueueDataHeavy: jest.fn(
        async (name: string, payload: unknown, opts?: Record<string, unknown>) => {
          enqueuedJobs.push({ name, payload, opts });
          return String(opts?.jobId ?? 'mock-job');
        },
      ),
      enqueueTransformExec: jest.fn(async () => 'mock-tx'),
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
    duckdbFactory = workerModuleRef.get(DuckDbEphemeralFactory);
    s3Service = workerModuleRef.get(S3Service);

    const env = getEnv();
    adminToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: env.BOOTSTRAP_ADMIN_EMAIL, password: env.BOOTSTRAP_ADMIN_PASSWORD })
        .expect(200)
    ).body.data.accessToken;

    const roles = (
      await request(app.getHttpServer())
        .get('/api/v1/roles')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200)
    ).body.data as Array<{ id: string; code: string }>;
    const roleId = (code: RoleCode) => roles.find((r) => r.code === code)!.id;

    const org = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ORG_REC_ENG', name: 'Org Reconciliation Engine' })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org.id}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [roleId(RoleCode.ORG_ADMIN)] })
      .expect(201);

    projectId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: org.id, code: 'PROJ_REC_ENG', name: 'Project Reconciliation' })
        .expect(201)
    ).body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [roleId(RoleCode.PROJECT_ADMIN)] })
      .expect(201);

    datasetId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: 'DS_ASSET', name: 'Asset Master', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id;

    dataSourceId = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: 'SRC_SAP', name: 'SAP PM', sourceType: 'ERP_EXPORT' })
        .expect(201)
    ).body.data.id;

    const schema = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'plant_code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'asset_code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'asset_name', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'qty', dataType: SchemaFieldDataType.INTEGER, nullable: false, required: true },
            { name: 'status', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
          ],
          businessKeyColumns: ['plant_code', 'asset_code'],
        })
        .expect(201)
    ).body.data;
    activeSchemaId = schema.id;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${activeSchemaId}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  afterAll(async () => {
    const batchKeys = await pool.query<{ raw_file_s3_key: string }>(
      `SELECT raw_file_s3_key FROM data_batches`,
    );
    for (const r of batchKeys.rows) s3KeysToCleanup.push(r.raw_file_s3_key);
    const diffKeys = await pool.query<{ diff_parquet_s3_key: string | null }>(
      `SELECT diff_parquet_s3_key FROM reconciliations WHERE diff_parquet_s3_key IS NOT NULL`,
    );
    for (const r of diffKeys.rows) {
      if (r.diff_parquet_s3_key) s3KeysToCleanup.push(r.diff_parquet_s3_key);
    }

    for (const key of new Set(s3KeysToCleanup)) {
      await s3Service.deleteObject(key).catch(() => undefined);
    }
    await workerModuleRef.close();
    await pool.end();
    await app.close();
    await testDb.cleanup();
  });

  async function uploadAndValidateCsv(
    csvContent: string,
    importMode: ImportMode,
    sourceScope?: SourceScopeDto | null,
  ): Promise<string> {
    enqueuedJobs.length = 0;
    const req = request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/imports`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `imp-${randomUUID()}`)
      .field('dataSourceId', dataSourceId)
      .field('importMode', importMode);

    if (sourceScope !== undefined && sourceScope !== null) {
      req.field('sourceScope', JSON.stringify(sourceScope));
    }

    const res = await req.attach('file', Buffer.from(csvContent, 'utf8'), 'batch.csv').expect(202);
    const batchId = res.body.data.resourceId as string;
    const job = enqueuedJobs[0]!;
    const out = await intakeWorker.processBatch(job.payload as IntakeJobPayload, {
      jobId: `${res.body.data.jobId}-${testDb.dbName}`,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    expect(out.status).toBe(DataBatchStatus.VALID);
    return batchId;
  }

  async function triggerAndRunReconciliation(batchId: string) {
    enqueuedJobs.length = 0;
    const triggerRes = await request(app.getHttpServer())
      .post(`/api/v1/imports/${batchId}/reconciliations`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `rec-${randomUUID()}`)
      .send({})
      .expect(202);

    const jobId = triggerRes.body.data.jobId as string;
    const workerJobId = `${jobId}-${testDb.dbName}`;
    const recId = triggerRes.body.data.resourceId as string;
    const job = enqueuedJobs[0]!;
    const out = await recWorker.processReconciliation(job.payload as ReconciliationJobPayload, {
      jobId: workerJobId,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    return { recId, jobId, out };
  }

  async function writeAndPublishBaseParquet(
    rows: BaseRow[],
    versionNumber: number,
    sourceCrId: string,
    parentVersionId: string | null = null,
  ): Promise<string> {
    const s3Key = `versions/${projectId}/${datasetId}/v${versionNumber}-${randomUUID()}.parquet`;
    const { contentHash } = await duckdbFactory.runWithEphemeralDb(
      `seed-parquet-${randomUUID()}`,
      async ({ conn, jobDir }) => {
        const parquetPath = path.join(jobDir, `v${versionNumber}.parquet`);
        const valuesSql = rows
          .map(
            (r) =>
              `('${r.plant_code}', '${r.asset_code}', '${r.asset_name}', CAST(${r.qty} AS INTEGER), '${r.status}')`,
          )
          .join(', ');
        await conn.run(
          `COPY (SELECT * FROM (VALUES ${valuesSql}) AS t(plant_code, asset_code, asset_name, qty, status)) TO '${parquetPath.replace(/\\/g, '/')}' (FORMAT PARQUET);`,
        );
        const buf = await fs.readFile(parquetPath);
        const hash = createHash('sha256').update(buf).digest('hex');
        await s3Service.uploadFileFromPath(s3Key, parquetPath, 'application/octet-stream');
        s3KeysToCleanup.push(s3Key);
        return { contentHash: hash };
      },
    );

    if (parentVersionId) {
      await pool.query(
        `UPDATE dataset_versions SET status = 'SUPERSEDED' WHERE id = $1`,
        [parentVersionId],
      );
    }

    const verRes = await pool.query<{ id: string }>(
      `INSERT INTO dataset_versions (
        dataset_id, version_number, parent_version_id, schema_version_id,
        operation_type, source_change_request_id, s3_key, content_hash,
        record_count, status, created_by
      ) VALUES ($1, $2, $3, $4, 'CR_APPLY', $5, $6, $7, $8, 'PUBLISHED', $9)
      RETURNING id`,
      [
        datasetId,
        versionNumber,
        parentVersionId,
        activeSchemaId,
        sourceCrId,
        s3Key,
        contentHash,
        rows.length,
        testDb.bootstrapAdminId,
      ],
    );
    const versionId = verRes.rows[0]!.id;
    await pool.query(`UPDATE datasets SET current_version_id = $1 WHERE id = $2`, [
      versionId,
      datasetId,
    ]);
    return versionId;
  }

  it('compiles WorkerAppModule with ReconciliationWorkerService, DataHeavyProcessor, and 0 HTTP controllers (HLD-2C)', () => {
    expect(recWorker).toBeDefined();
    expect(workerModuleRef.get(DataHeavyProcessor)).toBeDefined();

    const modulesContainer = workerModuleRef.get(ModulesContainer);
    const totalControllers = Array.from(modulesContainer.values()).reduce(
      (sum, mod) => sum + mod.controllers.size,
      0,
    );
    expect(totalControllers).toBe(0);
  });

  it('runs initial import (base=null) with idempotency, DuckDB httpfs query, audit events, and jobDir cleanup', async () => {
    const csv = [
      'plant_code,asset_code,asset_name,qty,status',
      'PLANT_A,EQ-001,Pump Alpha,5,ACTIVE',
      'PLANT_A,EQ-002,Valve Beta,10,ACTIVE',
      'PLANT_B,EQ-003,Motor Gamma,20,INACTIVE',
    ].join('\n');

    const batchId = await uploadAndValidateCsv(csv, ImportMode.FULL_IMPORT, {
      mode: 'ENTIRE_DATASET',
    });

    enqueuedJobs.length = 0;
    const idemKey = `rec-init-${randomUUID()}`;

    const first = await request(app.getHttpServer())
      .post(`/api/v1/imports/${batchId}/reconciliations`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', idemKey)
      .send({})
      .expect(202);

    const recId = first.body.data.resourceId as string;
    const jobId = first.body.data.jobId as string;
    expect(first.body.data.status).toBe('QUEUED');
    expect(enqueuedJobs).toHaveLength(1);
    expect(enqueuedJobs[0]!.name).toBe(RECONCILIATION_RUN_JOB);

    const auditTriggered = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'reconciliation' AND resource_id = $1 AND action = 'RECONCILIATION_TRIGGERED'`,
      [recId],
    );
    expect(auditTriggered.rowCount).toBe(1);

    // Replay exact same Idempotency-Key -> same 202 & resourceId, no second row
    const replay = await request(app.getHttpServer())
      .post(`/api/v1/imports/${batchId}/reconciliations`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', idemKey)
      .send({})
      .expect(202);
    expect(replay.body.data.resourceId).toBe(recId);
    expect(enqueuedJobs).toHaveLength(1);

    const recCount = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM reconciliations WHERE data_batch_id = $1`,
      [batchId],
    );
    expect(recCount.rows[0]?.cnt).toBe(1);

    // Different payload with same Idempotency-Key -> 409 IDEMPOTENCY_PAYLOAD_MISMATCH
    const mismatch = await request(app.getHttpServer())
      .post(`/api/v1/imports/${batchId}/reconciliations`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ extra: 1 })
      .expect(409);
    expect(mismatch.body.error.code).toBe(ErrorCode.IDEMPOTENCY_PAYLOAD_MISMATCH);

    // Run ReconciliationWorkerService
    const workerJobId = `${jobId}-${testDb.dbName}`;
    const out = await recWorker.processReconciliation(
      enqueuedJobs[0]!.payload as ReconciliationJobPayload,
      { jobId: workerJobId, attemptsMade: 0, maxAttempts: 3 },
    );
    expect(out.status).toBe(ReconciliationStatus.COMPLETED);
    expect(out.changeRequestId).toBeTruthy();
    expect(out.counts).toMatchObject({
      insertCount: 3,
      updateCount: 0,
      unchangedCount: 0,
      deleteCandidateCount: 0,
      conflictCount: 0,
    });
    initialCrId = out.changeRequestId!;

    // Verify ephemeral jobDir deleted in finally
    await expect(fs.access(duckdbFactory.getJobDir(workerJobId))).rejects.toThrow();

    // Verify Audit RECONCILIATION_COMPLETED + CR_CREATED
    const auditDone = await pool.query(
      `SELECT actor_type FROM audit_events WHERE resource_type = 'reconciliation' AND resource_id = $1 AND action = 'RECONCILIATION_COMPLETED'`,
      [recId],
    );
    expect(auditDone.rows[0]?.actor_type).toBe(AuditActorType.SYSTEM);

    const auditCr = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'change_request' AND resource_id = $1 AND action = 'CR_CREATED'`,
      [initialCrId],
    );
    expect(auditCr.rowCount).toBe(1);

    // Read endpoints: by batch, by dataset, by id
    const byBatch = await request(app.getHttpServer())
      .get(`/api/v1/imports/${batchId}/reconciliations`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(byBatch.body.data).toHaveLength(1);
    expect(byBatch.body.data[0].id).toBe(recId);

    const byDataset = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${datasetId}/reconciliations`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(byDataset.body.data[0].id).toBe(recId);

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/reconciliations/${recId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(detail.body.data).toMatchObject({
      id: recId,
      status: ReconciliationStatus.COMPLETED,
      insertCount: 3,
      updateCount: 0,
      unchangedCount: 0,
      deleteCandidateCount: 0,
      conflictCount: 0,
      noChange: false,
      changeRequestId: initialCrId,
    });
    expect(detail.body.data.changeRequest).toMatchObject({
      id: initialCrId,
      status: ChangeRequestStatus.DRAFT,
    });

    // Real DuckDbHttpfsService query reading Diff Parquet from MinIO
    const qPage = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${recId}/items/query`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        page: 1,
        limit: 2,
        classifications: [ReconciliationClassification.INSERT],
        sort: [{ field: 'businessKey', direction: 'DESC' }],
      })
      .expect(200);
    expect(qPage.body.meta).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(qPage.body.data.items).toHaveLength(2);
    expect(qPage.body.data.items[0].businessKeyDisplay).toContain('EQ-003');

    const qSearch = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${recId}/items/query`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ searchBusinessKey: 'EQ-002' })
      .expect(200);
    expect(qSearch.body.meta.total).toBe(1);
    expect(qSearch.body.data.items[0].businessKeyValues).toEqual({
      plant_code: 'PLANT_A',
      asset_code: 'EQ-002',
    });

    // limit: 201 -> 400 VALIDATION_ERROR
    const qTooBig = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${recId}/items/query`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ limit: 201 })
      .expect(400);
    expect(qTooBig.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);
  });

  it('reconciles FULL_IMPORT (ENTIRE_DATASET, FILTER, null), DELTA_IMPORT, and 100% UNCHANGED against PUBLISHED Base Parquet v1', async () => {
    await pool.query(`UPDATE change_requests SET status = 'APPLIED' WHERE id = $1`, [initialCrId]);

    baseV1Id = await writeAndPublishBaseParquet(
      [
        { plant_code: 'PLANT_A', asset_code: 'EQ-001', asset_name: 'Pump Alpha', qty: 5, status: 'ACTIVE' },
        { plant_code: 'PLANT_A', asset_code: 'EQ-002', asset_name: 'Valve Beta', qty: 10, status: 'ACTIVE' },
        { plant_code: 'PLANT_B', asset_code: 'EQ-003', asset_name: 'Motor Gamma', qty: 20, status: 'INACTIVE' },
      ],
      1,
      initialCrId,
    );

    // 1. FULL_IMPORT + ENTIRE_DATASET: update EQ-001, keep EQ-002 ("10" == 10), insert EQ-004, omit EQ-003
    const b1 = await uploadAndValidateCsv(
      [
        'plant_code,asset_code,asset_name,qty,status',
        'PLANT_A,EQ-001,Pump Alpha Rev2,7,ACTIVE',
        'PLANT_A,EQ-002,Valve Beta,10,ACTIVE',
        'PLANT_A,EQ-004,Sensor Delta,1,ACTIVE',
      ].join('\n'),
      ImportMode.FULL_IMPORT,
      { mode: 'ENTIRE_DATASET' },
    );
    const r1 = await triggerAndRunReconciliation(b1);
    expect(r1.out.counts).toEqual({
      insertCount: 1,
      updateCount: 1,
      unchangedCount: 1,
      deleteCandidateCount: 1,
      conflictCount: 0,
    });

    const diffRes = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${r1.recId}/items/query`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ classifications: [ReconciliationClassification.UPDATE] })
      .expect(200);
    expect(diffRes.body.data.items).toHaveLength(1);
    expect(diffRes.body.data.items[0].fieldDiffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldName: 'asset_name',
          currentValue: 'Pump Alpha',
          incomingValue: 'Pump Alpha Rev2',
        }),
        expect.objectContaining({
          fieldName: 'qty',
          currentValue: 5,
          incomingValue: 7,
        }),
      ]),
    );
    // Withdraw CR so subsequent Base v1 scenarios don't trigger competing-CR conflicts
    await pool.query(`UPDATE change_requests SET status = 'CANCELLED' WHERE id = $1`, [
      r1.out.changeRequestId,
    ]);

    // 2. FULL_IMPORT + FILTER (plant_code EQ PLANT_A): only PLANT_A/EQ-002 is DELETE_CANDIDATE
    const b2 = await uploadAndValidateCsv(
      [
        'plant_code,asset_code,asset_name,qty,status',
        'PLANT_A,EQ-001,Pump Alpha,5,ACTIVE',
      ].join('\n'),
      ImportMode.FULL_IMPORT,
      { mode: 'FILTER', conditions: [{ field: 'plant_code', op: 'EQ', value: 'PLANT_A' }] },
    );
    const r2 = await triggerAndRunReconciliation(b2);
    expect(r2.out.counts).toEqual({
      insertCount: 0,
      updateCount: 0,
      unchangedCount: 1,
      deleteCandidateCount: 1,
      conflictCount: 0,
    });
    const delItems = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${r2.recId}/items/query`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ classifications: [ReconciliationClassification.DELETE_CANDIDATE] })
      .expect(200);
    expect(delItems.body.data.items).toHaveLength(1);
    expect(delItems.body.data.items[0].businessKeyValues).toEqual({
      plant_code: 'PLANT_A',
      asset_code: 'EQ-002',
    });
    await pool.query(`UPDATE change_requests SET status = 'CANCELLED' WHERE id = $1`, [
      r2.out.changeRequestId,
    ]);

    // 3. FULL_IMPORT + sourceScope = null -> deleteCandidateCount = 0 (SRS §6.2)
    const b3 = await uploadAndValidateCsv(
      [
        'plant_code,asset_code,asset_name,qty,status',
        'PLANT_A,EQ-001,Pump Alpha vNullScope,5,ACTIVE',
        'PLANT_A,EQ-002,Valve Beta,10,ACTIVE',
      ].join('\n'),
      ImportMode.FULL_IMPORT,
      null,
    );
    const r3 = await triggerAndRunReconciliation(b3);
    expect(r3.out.counts).toMatchObject({
      updateCount: 1,
      unchangedCount: 1,
      deleteCandidateCount: 0,
    });
    await pool.query(`UPDATE change_requests SET status = 'CANCELLED' WHERE id = $1`, [
      r3.out.changeRequestId,
    ]);

    // 4. DELTA_IMPORT -> deleteCandidateCount = 0
    const b4 = await uploadAndValidateCsv(
      [
        'plant_code,asset_code,asset_name,qty,status',
        'PLANT_A,EQ-001,Pump Alpha Delta,6,ACTIVE',
      ].join('\n'),
      ImportMode.DELTA_IMPORT,
    );
    const r4 = await triggerAndRunReconciliation(b4);
    expect(r4.out.counts).toEqual({
      insertCount: 0,
      updateCount: 1,
      unchangedCount: 0,
      deleteCandidateCount: 0,
      conflictCount: 0,
    });
    await pool.query(`UPDATE change_requests SET status = 'CANCELLED' WHERE id = $1`, [
      r4.out.changeRequestId,
    ]);

    // 5. 100% UNCHANGED -> noChange = true, changeRequestId = null, 0 new CR
    const crCountBefore = (
      await pool.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM change_requests`)
    ).rows[0]!.cnt;

    const b5 = await uploadAndValidateCsv(
      [
        'plant_code,asset_code,asset_name,qty,status',
        'PLANT_A,EQ-001,Pump Alpha,5,ACTIVE',
        'PLANT_A,EQ-002,Valve Beta,10,ACTIVE',
        'PLANT_B,EQ-003,Motor Gamma,20,INACTIVE',
      ].join('\n'),
      ImportMode.FULL_IMPORT,
      { mode: 'ENTIRE_DATASET' },
    );
    const r5 = await triggerAndRunReconciliation(b5);
    expect(r5.out.changeRequestId).toBeNull();
    expect(r5.out.counts).toEqual({
      insertCount: 0,
      updateCount: 0,
      unchangedCount: 3,
      deleteCandidateCount: 0,
      conflictCount: 0,
    });

    const detail5 = await request(app.getHttpServer())
      .get(`/api/v1/reconciliations/${r5.recId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(detail5.body.data.noChange).toBe(true);
    expect(detail5.body.data.changeRequestId).toBeNull();

    const crCountAfter = (
      await pool.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM change_requests`)
    ).rows[0]!.cnt;
    expect(crCountAfter).toBe(crCountBefore);
  });

  it('enforces HLD-4A drift guard when datasets.current_version_id advances before worker commits', async () => {
    const batchId = await uploadAndValidateCsv(
      [
        'plant_code,asset_code,asset_name,qty,status',
        'PLANT_A,EQ-001,Pump Drift,9,ACTIVE',
      ].join('\n'),
      ImportMode.DELTA_IMPORT,
    );

    enqueuedJobs.length = 0;
    const triggerRes = await request(app.getHttpServer())
      .post(`/api/v1/imports/${batchId}/reconciliations`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `rec-drift-${randomUUID()}`)
      .send({})
      .expect(202);

    const recId = triggerRes.body.data.resourceId as string;
    const jobId = triggerRes.body.data.jobId as string;
    const workerJobId = `${jobId}-${testDb.dbName}`;
    const jobPayload = enqueuedJobs[0]!.payload as ReconciliationJobPayload;

    // Advance dataset current_version_id to Base v2 before running worker
    await writeAndPublishBaseParquet(
      [
        { plant_code: 'PLANT_A', asset_code: 'EQ-001', asset_name: 'Pump V2', qty: 5, status: 'ACTIVE' },
      ],
      2,
      initialCrId,
      baseV1Id,
    );

    await expect(
      recWorker.processReconciliation(jobPayload, { jobId: workerJobId, attemptsMade: 0, maxAttempts: 3 }),
    ).rejects.toThrow(UnrecoverableError);

    await expect(fs.access(duckdbFactory.getJobDir(workerJobId))).rejects.toThrow();

    const recRow = await pool.query<{ status: string }>(
      `SELECT status FROM reconciliations WHERE id = $1`,
      [recId],
    );
    expect(recRow.rows[0]?.status).toBe(ReconciliationStatus.FAILED);

    const crRow = await pool.query(
      `SELECT id FROM change_requests WHERE reconciliation_id = $1`,
      [recId],
    );
    expect(crRow.rowCount).toBe(0);

    const auditFail = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'reconciliation' AND resource_id = $1 AND action = 'RECONCILIATION_FAILED'`,
      [recId],
    );
    expect(auditFail.rowCount).toBe(1);
  });
});
