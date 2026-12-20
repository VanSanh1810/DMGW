import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  ChangeRequestStatus,
  DataBatchStatus,
  ErrorCode,
  ImportMode,
  type IntakeJobPayload,
  ReconciliationConflictStatus,
  type ReconciliationJobPayload,
  ReconciliationStatus,
  RoleCode,
  SchemaFieldDataType,
} from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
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
import { ChangeManagementFacade } from '../../src/modules/change-management/facades/change-management.facade';
import { IntakeWorkerService } from '../../src/modules/intake/services/intake-worker.service';
import { ReconciliationWorkerService } from '../../src/modules/reconciliation/services/reconciliation-worker.service';
import { WorkerAppModule } from '../../src/worker.module';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

describe('Reconciliation 3-Way Conflicts, SM-1C, CR Lock, Guards, RBAC & Anti-IDOR (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let intakeWorker: IntakeWorkerService;
  let recWorker: ReconciliationWorkerService;
  let duckdbFactory: DuckDbEphemeralFactory;
  let s3Service: S3Service;
  let databaseService: DatabaseService;
  let changeManagementFacade: ChangeManagementFacade;
  let pool: Pool;

  let adminToken: string;
  let projATokenAdmin: string;
  let projATokenOp: string;
  let projATokenAppr: string;
  let projATokenReq: string;
  let projBTokenAdmin: string;

  let orgId: string;
  let projectAId: string;
  let datasetAId: string;
  let dataSourceAId: string;
  let schemaV1Id: string;
  let baseV1Id: string;

  let batch2Id: string;
  let rec2Id: string;
  let cr2Id: string;
  let conflictId: string;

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

    databaseService = apiModuleRef.get(DatabaseService);
    changeManagementFacade = apiModuleRef.get(ChangeManagementFacade);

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

    orgId = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ORG_REC_CONF', name: 'Org Rec Conflicts' })
        .expect(201)
    ).body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [roleId(RoleCode.ORG_ADMIN)] })
      .expect(201);

    projectAId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_RA', name: 'Project Rec A' })
        .expect(201)
    ).body.data.id;

    const projBId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_RB', name: 'Project Rec B' })
        .expect(201)
    ).body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectAId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [roleId(RoleCode.PROJECT_ADMIN)] })
      .expect(201);

    const createUserWithRole = async (email: string, pId: string, rCode: RoleCode) => {
      const user = (
        await request(app.getHttpServer())
          .post('/api/v1/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ email, fullName: email, password: 'Password123!' })
          .expect(201)
      ).body.data;
      await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/members`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userId: user.id, roleIds: [roleId(RoleCode.ORG_ADMIN)] })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${pId}/members`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userId: user.id, roleIds: [roleId(rCode)] })
        .expect(201);
      return (
        await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email, password: 'Password123!' })
          .expect(200)
      ).body.data.accessToken as string;
    };

    projATokenAdmin = await createUserWithRole('ra_admin@dmgw.local', projectAId, RoleCode.PROJECT_ADMIN);
    projATokenOp = await createUserWithRole('ra_op@dmgw.local', projectAId, RoleCode.DATA_OPERATOR);
    projATokenAppr = await createUserWithRole('ra_appr@dmgw.local', projectAId, RoleCode.APPROVER);
    projATokenReq = await createUserWithRole('ra_req@dmgw.local', projectAId, RoleCode.DATA_REQUESTER);
    projBTokenAdmin = await createUserWithRole('rb_admin@dmgw.local', projBId, RoleCode.PROJECT_ADMIN);

    datasetAId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId: projectAId, code: 'DS_CONF', name: 'Conflict Dataset', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id;

    dataSourceAId = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId: projectAId, code: 'SRC_CONF', name: 'Source Conf', sourceType: 'ERP_EXPORT' })
        .expect(201)
    ).body.data.id;

    schemaV1Id = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetAId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'asset_code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'asset_name', dataType: SchemaFieldDataType.STRING, nullable: true, required: false },
            { name: 'status', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
          ],
          businessKeyColumns: ['asset_code'],
        })
        .expect(201)
    ).body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetAId}/schemas/${schemaV1Id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // Seed Base Parquet v1: EQ-001 (asset_name="Pump A", status="ACTIVE")
    const seedCrId = (
      await pool.query<{ id: string }>(
        `INSERT INTO change_requests (
          dataset_id, base_dataset_version_id, schema_version_id,
          source_type, requester_id, request_reason, status
        ) VALUES ($1, NULL, $2, 'MANUAL', $3, 'Seed base v1', 'APPLIED')
        RETURNING id`,
        [datasetAId, schemaV1Id, testDb.bootstrapAdminId],
      )
    ).rows[0]!.id;

    const baseS3Key = `versions/${projectAId}/${datasetAId}/v1-${randomUUID()}.parquet`;
    const contentHash = await duckdbFactory.runWithEphemeralDb(
      `seed-conf-v1-${randomUUID()}`,
      async ({ conn, jobDir }) => {
        const parquetPath = path.join(jobDir, 'v1.parquet');
        await conn.run(
          `COPY (SELECT 'EQ-001' AS asset_code, 'Pump A' AS asset_name, 'ACTIVE' AS status) TO '${parquetPath.replace(/\\/g, '/')}' (FORMAT PARQUET);`,
        );
        const buf = await fs.readFile(parquetPath);
        await s3Service.uploadFileFromPath(baseS3Key, parquetPath, 'application/octet-stream');
        s3KeysToCleanup.push(baseS3Key);
        return createHash('sha256').update(buf).digest('hex');
      },
    );

    baseV1Id = (
      await pool.query<{ id: string }>(
        `INSERT INTO dataset_versions (
          dataset_id, version_number, schema_version_id, operation_type,
          source_change_request_id, s3_key, content_hash, record_count, status, created_by
        ) VALUES ($1, 1, $2, 'CR_APPLY', $3, $4, $5, 1, 'PUBLISHED', $6)
        RETURNING id`,
        [datasetAId, schemaV1Id, seedCrId, baseS3Key, contentHash, testDb.bootstrapAdminId],
      )
    ).rows[0]!.id;

    await pool.query(`UPDATE datasets SET current_version_id = $1 WHERE id = $2`, [
      baseV1Id,
      datasetAId,
    ]);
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
    const errKeys = await pool.query<{ error_report_s3_key: string | null }>(
      `SELECT error_report_s3_key FROM validation_runs WHERE error_report_s3_key IS NOT NULL`,
    );
    for (const r of errKeys.rows) {
      if (r.error_report_s3_key) s3KeysToCleanup.push(r.error_report_s3_key);
    }

    for (const key of new Set(s3KeysToCleanup)) {
      await s3Service.deleteObject(key).catch(() => undefined);
    }
    await workerModuleRef.close();
    await pool.end();
    await app.close();
    await testDb.cleanup();
  });

  async function uploadAndProcessCsv(csv: string, expectedStatus: DataBatchStatus): Promise<string> {
    enqueuedJobs.length = 0;
    const res = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetAId}/imports`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .set('Idempotency-Key', `imp-${randomUUID()}`)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.DELTA_IMPORT)
      .attach('file', Buffer.from(csv, 'utf8'), 'batch.csv')
      .expect(202);

    const batchId = res.body.data.resourceId as string;
    const run = intakeWorker.processBatch(enqueuedJobs[0]!.payload as IntakeJobPayload, {
      jobId: `${res.body.data.jobId}-${testDb.dbName}`,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    if (expectedStatus === DataBatchStatus.INVALID) {
      await expect(run).rejects.toThrow(UnrecoverableError);
      const row = await pool.query<{ status: string }>(
        `SELECT status FROM data_batches WHERE id = $1`,
        [batchId],
      );
      expect(row.rows[0]?.status).toBe(DataBatchStatus.INVALID);
    } else {
      const out = await run;
      expect(out.status).toBe(expectedStatus);
    }
    return batchId;
  }

  async function triggerAndRunRec(batchId: string, token = projATokenAdmin) {
    enqueuedJobs.length = 0;
    const res = await request(app.getHttpServer())
      .post(`/api/v1/imports/${batchId}/reconciliations`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', `rec-${randomUUID()}`)
      .send({})
      .expect(202);

    const recId = res.body.data.resourceId as string;
    const jobId = res.body.data.jobId as string;
    const out = await recWorker.processReconciliation(
      enqueuedJobs[0]!.payload as ReconciliationJobPayload,
      { jobId: `${jobId}-${testDb.dbName}`, attemptsMade: 0, maxAttempts: 3 },
    );
    return { recId, out };
  }

  it('detects 3-way competing open CR conflicts, resolves (OPEN->RESOLVED & SM-1C), enforces CR lock & duplicate CR guard', async () => {
    // Batch 1: EQ-001.asset_name -> "Pump A1" => auto Import CR 1 (DRAFT)
    const batch1Id = await uploadAndProcessCsv(
      'asset_code,asset_name,status\nEQ-001,Pump A1,ACTIVE\n',
      DataBatchStatus.VALID,
    );
    const r1 = await triggerAndRunRec(batch1Id);
    expect(r1.out.status).toBe(ReconciliationStatus.COMPLETED);
    expect(r1.out.counts?.updateCount).toBe(1);
    expect(r1.out.counts?.conflictCount).toBe(0);
    expect(r1.out.changeRequestId).toBeTruthy();

    // Batch 2: EQ-001.asset_name -> "Pump A2" on same Base v1 => conflictCount=1, openConflictCount=1
    batch2Id = await uploadAndProcessCsv(
      'asset_code,asset_name,status\nEQ-001,Pump A2,ACTIVE\n',
      DataBatchStatus.VALID,
    );
    const r2 = await triggerAndRunRec(batch2Id);
    rec2Id = r2.recId;
    cr2Id = r2.out.changeRequestId!;
    expect(r2.out.status).toBe(ReconciliationStatus.COMPLETED);
    expect(r2.out.counts?.conflictCount).toBe(1);

    const rec2Detail = await request(app.getHttpServer())
      .get(`/api/v1/reconciliations/${rec2Id}`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .expect(200);
    expect(rec2Detail.body.data.conflictCount).toBe(1);
    expect(rec2Detail.body.data.openConflictCount).toBe(1);

    // GET /reconciliations/:rec2Id/conflicts?status=OPEN
    const conflictsRes = await request(app.getHttpServer())
      .get(`/api/v1/reconciliations/${rec2Id}/conflicts?status=OPEN`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .expect(200);
    expect(conflictsRes.body.data).toHaveLength(1);
    expect(conflictsRes.body.data[0]).toMatchObject({
      fieldName: 'asset_name',
      currentValue: 'Pump A',
      incomingValue: 'Pump A2',
      existingProposedValue: 'Pump A1',
      status: ReconciliationConflictStatus.OPEN,
    });
    conflictId = conflictsRes.body.data[0].id as string;

    // POST /reconciliations/:rec2Id/items/query hydrates live conflictId & conflictStatus=OPEN
    const itemsBefore = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${rec2Id}/items/query`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .send({})
      .expect(200);
    expect(itemsBefore.body.data.items[0].fieldDiffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldName: 'asset_name',
          conflictId,
          conflictStatus: ReconciliationConflictStatus.OPEN,
        }),
      ]),
    );

    // OPEN -> RESOLVED
    const resolve1 = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${rec2Id}/resolve-conflicts`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .send({
        resolutions: [
          {
            conflictId,
            resolutionValue: 'Pump A Final',
            resolutionReason: 'Confirmed with plant lead',
          },
        ],
      })
      .expect(200);
    expect(resolve1.body.data.openConflictCount).toBe(0);
    expect(resolve1.body.data.conflicts[0]).toMatchObject({
      id: conflictId,
      status: ReconciliationConflictStatus.RESOLVED,
      resolutionValue: 'Pump A Final',
      previousState: expect.objectContaining({ status: ReconciliationConflictStatus.OPEN }),
    });

    const auditResolved = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'reconciliation_conflict' AND resource_id = $1 AND action = 'CONFLICT_RESOLVED'`,
      [conflictId],
    );
    expect(auditResolved.rowCount).toBe(1);

    // SM-1C: RESOLVED -> RESOLVED with nullable resolutionValue: null
    const resolve2 = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${rec2Id}/resolve-conflicts`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .send({
        resolutions: [
          {
            conflictId,
            resolutionValue: null,
            resolutionReason: 'Clear asset_name per governance review',
          },
        ],
      })
      .expect(200);
    expect(resolve2.body.data.conflicts[0]).toMatchObject({
      status: ReconciliationConflictStatus.RESOLVED,
      resolutionValue: null,
      previousState: expect.objectContaining({ resolutionValue: 'Pump A Final' }),
    });

    const auditUpdated = await pool.query<{
      before_value: Record<string, unknown>;
      after_value: Record<string, unknown>;
    }>(
      `SELECT before_value, after_value FROM audit_events WHERE resource_type = 'reconciliation_conflict' AND resource_id = $1 AND action = 'CONFLICT_RESOLUTION_UPDATED'`,
      [conflictId],
    );
    expect(auditUpdated.rowCount).toBe(1);
    expect(auditUpdated.rows[0]?.before_value?.resolutionValue).toBe('Pump A Final');
    expect(auditUpdated.rows[0]?.after_value?.resolutionValue).toBeNull();

    // items/query reflects live RESOLVED & resolutionValue: null
    const itemsAfter = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${rec2Id}/items/query`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .send({})
      .expect(200);
    expect(itemsAfter.body.data.items[0].fieldDiffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldName: 'asset_name',
          conflictStatus: ReconciliationConflictStatus.RESOLVED,
          resolutionValue: null,
        }),
      ]),
    );

    // Lock check: Import CR 2 -> SUBMITTED => 409 INVALID_STATE_TRANSITION
    await pool.query(`UPDATE change_requests SET status = $1 WHERE id = $2`, [
      ChangeRequestStatus.SUBMITTED,
      cr2Id,
    ]);
    const lockedRes = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${rec2Id}/resolve-conflicts`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .send({
        resolutions: [
          { conflictId, resolutionValue: 'Blocked', resolutionReason: 'Should fail' },
        ],
      })
      .expect(409);
    expect(lockedRes.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    // Duplicate CR check: ChangeManagementFacade.createImportChangeRequest throws 409 INVALID_STATE_TRANSITION
    await expect(
      databaseService.withTransaction((tx) =>
        changeManagementFacade.createImportChangeRequest(
          {
            datasetId: datasetAId,
            organizationId: orgId,
            projectId: projectAId,
            baseDatasetVersionId: baseV1Id,
            schemaVersionId: schemaV1Id,
            sourceBatchId: batch2Id,
            reconciliationId: rec2Id,
            requesterId: testDb.bootstrapAdminId,
            requestReason: 'Duplicate CR attempt',
          },
          tx,
        ),
      ),
    ).rejects.toMatchObject({
      status: 409,
      code: ErrorCode.INVALID_STATE_TRANSITION,
    });
  });

  it('enforces trigger guards, 4 Project roles RBAC, and cross-project Anti-IDOR', async () => {
    // 1. Trigger on INVALID batch -> 409 INVALID_STATE_TRANSITION
    const invalidBatchId = await uploadAndProcessCsv(
      'asset_code,asset_name,status\n,Missing BK,ACTIVE\n',
      DataBatchStatus.INVALID,
    );
    const invalidTrigger = await request(app.getHttpServer())
      .post(`/api/v1/imports/${invalidBatchId}/reconciliations`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .send({})
      .expect(409);
    expect(invalidTrigger.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    // 2. Duplicate trigger while open Import CR exists on (batch2Id, baseV1Id) -> 409 INVALID_STATE_TRANSITION
    const dupTrigger = await request(app.getHttpServer())
      .post(`/api/v1/imports/${batch2Id}/reconciliations`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .send({})
      .expect(409);
    expect(dupTrigger.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    // Reset CR 2 back to DRAFT so RBAC resolve-conflicts tests can exercise 200 vs 403
    await pool.query(`UPDATE change_requests SET status = $1 WHERE id = $2`, [
      ChangeRequestStatus.DRAFT,
      cr2Id,
    ]);

    // 3. 4 Project Roles RBAC: PROJECT_ADMIN & DATA_OPERATOR can trigger, read, query, list & resolve
    for (const [label, token] of [
      ['PROJECT_ADMIN', projATokenAdmin],
      ['DATA_OPERATOR', projATokenOp],
    ] as const) {
      const freshBatchId = await uploadAndProcessCsv(
        `asset_code,asset_name,status\nEQ-001,Pump ${label},ACTIVE\n`,
        DataBatchStatus.VALID,
      );
      await request(app.getHttpServer())
        .post(`/api/v1/imports/${freshBatchId}/reconciliations`)
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(202);
      await request(app.getHttpServer())
        .get(`/api/v1/reconciliations/${rec2Id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await request(app.getHttpServer())
        .post(`/api/v1/reconciliations/${rec2Id}/items/query`)
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/reconciliations/${rec2Id}/conflicts`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await request(app.getHttpServer())
        .post(`/api/v1/reconciliations/${rec2Id}/resolve-conflicts`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          resolutions: [
            { conflictId, resolutionValue: `Resolved by ${label}`, resolutionReason: 'RBAC check' },
          ],
        })
        .expect(200);
    }

    // APPROVER: read/query/list -> 200; trigger & resolve -> 403 FORBIDDEN
    await request(app.getHttpServer())
      .get(`/api/v1/reconciliations/${rec2Id}`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${rec2Id}/items/query`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({})
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/reconciliations/${rec2Id}/conflicts`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .expect(200);

    const apprTrigger = await request(app.getHttpServer())
      .post(`/api/v1/imports/${batch2Id}/reconciliations`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({})
      .expect(403);
    expect(apprTrigger.body.error.code).toBe(ErrorCode.FORBIDDEN);

    const apprResolve = await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${rec2Id}/resolve-conflicts`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({
        resolutions: [{ conflictId, resolutionValue: 'X', resolutionReason: 'No perm' }],
      })
      .expect(403);
    expect(apprResolve.body.error.code).toBe(ErrorCode.FORBIDDEN);

    // DATA_REQUESTER: 403 FORBIDDEN on all reconciliation endpoints
    await request(app.getHttpServer())
      .post(`/api/v1/imports/${batch2Id}/reconciliations`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/imports/${batch2Id}/reconciliations`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/datasets/${datasetAId}/reconciliations`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/reconciliations/${rec2Id}`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${rec2Id}/items/query`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/reconciliations/${rec2Id}/conflicts`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${rec2Id}/resolve-conflicts`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .send({
        resolutions: [{ conflictId, resolutionValue: 'X', resolutionReason: 'No perm' }],
      })
      .expect(403);

    // 4. Cross-project Anti-IDOR: Project B PROJECT_ADMIN -> 403 FORBIDDEN on all Project A endpoints
    await request(app.getHttpServer())
      .post(`/api/v1/imports/${batch2Id}/reconciliations`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/reconciliations/${rec2Id}`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${rec2Id}/items/query`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/reconciliations/${rec2Id}/conflicts`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${rec2Id}/resolve-conflicts`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .send({
        resolutions: [{ conflictId, resolutionValue: 'X', resolutionReason: 'IDOR' }],
      })
      .expect(403);

    // 5. Trigger when dataset active schema changed -> 409 SCHEMA_MISMATCH
    const oldSchemaBatchId = await uploadAndProcessCsv(
      'asset_code,asset_name,status\nEQ-001,Pump PreSchema,ACTIVE\n',
      DataBatchStatus.VALID,
    );
    const schemaV2Id = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetAId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'asset_code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'asset_name', dataType: SchemaFieldDataType.STRING, nullable: true, required: false },
            { name: 'status', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'notes', dataType: SchemaFieldDataType.STRING, nullable: true, required: false },
          ],
          businessKeyColumns: ['asset_code'],
        })
        .expect(201)
    ).body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetAId}/schemas/${schemaV2Id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const schemaMismatch = await request(app.getHttpServer())
      .post(`/api/v1/imports/${oldSchemaBatchId}/reconciliations`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .send({})
      .expect(409);
    expect(schemaMismatch.body.error.code).toBe(ErrorCode.SCHEMA_MISMATCH);
  });
});
