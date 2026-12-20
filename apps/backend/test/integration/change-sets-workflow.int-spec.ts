import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  ApprovalDecision,
  ApprovalTargetType,
  ChangeItemType,
  ChangeRequestStatus,
  ChangeSetMemberStatus,
  ChangeSetStatus,
  type CsApplyJobPayload,
  type CsValidateJobPayload,
  DataBatchStatus,
  DatasetVersionOperationType,
  DatasetVersionStatus,
  ErrorCode,
  ImportMode,
  type IntakeJobPayload,
  type ReconciliationJobPayload,
  ReconciliationStatus,
  RoleCode,
  SchemaFieldDataType,
  ValidationRunStatus,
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
import { ArtifactCleanupService } from '../../src/core/infrastructure/s3/artifact-cleanup.service';
import { S3Service } from '../../src/core/infrastructure/s3/s3.module';
import { ChangeManagementWorkerService } from '../../src/modules/change-management/services/change-management-worker.service';
import { ZombieLockRescueService } from '../../src/modules/change-management/services/zombie-lock-rescue.service';
import { IntakeWorkerService } from '../../src/modules/intake/services/intake-worker.service';
import { PipelineFacade } from '../../src/modules/pipeline/facades/pipeline.facade';
import { ReconciliationWorkerService } from '../../src/modules/reconciliation/services/reconciliation-worker.service';
import { WorkerAppModule } from '../../src/worker.module';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

describe('Change Sets Workflow, Validation, CONFLICT-17, Atomic Apply, Lineage & RBAC (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let intakeWorker: IntakeWorkerService;
  let recWorker: ReconciliationWorkerService;
  let cmWorker: ChangeManagementWorkerService;
  let duckdbFactory: DuckDbEphemeralFactory;
  let s3Service: S3Service;
  let pool: Pool;

  let adminToken: string;
  let projATokenAdmin: string;
  let projATokenOp: string;
  let projATokenAppr: string;
  let projATokenOpAppr: string;
  let projATokenReq: string;
  let projBTokenAdmin: string;

  let orgId: string;
  let projectAId: string;
  let datasetAId: string;
  let dataSourceAId: string;
  let schemaV1Id: string;
  let baseV1Id: string;

  // Shared state across ordered workflow tests
  let mainCsId: string;
  let crAId: string;
  let crBId: string;
  let crCId: string;
  let appliedV2Id: string;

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
    cmWorker = workerModuleRef.get(ChangeManagementWorkerService);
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
        .send({ code: 'ORG_CS_WF', name: 'Org CS Workflow' })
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
        .send({ organizationId: orgId, code: 'PROJ_CSA', name: 'Project CS A' })
        .expect(201)
    ).body.data.id;

    const projBId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_CSB', name: 'Project CS B' })
        .expect(201)
    ).body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectAId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [roleId(RoleCode.PROJECT_ADMIN)] })
      .expect(201);

    const createUserWithRoles = async (email: string, pId: string, rCodes: RoleCode[]) => {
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
        .send({ userId: user.id, roleIds: rCodes.map((c) => roleId(c)) })
        .expect(201);
      return (
        await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email, password: 'Password123!' })
          .expect(200)
      ).body.data.accessToken as string;
    };

    projATokenAdmin = await createUserWithRoles('csa_admin@dmgw.local', projectAId, [RoleCode.PROJECT_ADMIN]);
    projATokenOp = await createUserWithRoles('csa_op@dmgw.local', projectAId, [RoleCode.DATA_OPERATOR]);
    projATokenAppr = await createUserWithRoles('csa_appr@dmgw.local', projectAId, [RoleCode.APPROVER]);
    projATokenOpAppr = await createUserWithRoles('csa_op_appr@dmgw.local', projectAId, [
      RoleCode.DATA_OPERATOR,
      RoleCode.APPROVER,
    ]);
    projATokenReq = await createUserWithRoles('csa_req@dmgw.local', projectAId, [RoleCode.DATA_REQUESTER]);
    projBTokenAdmin = await createUserWithRoles('csb_admin@dmgw.local', projBId, [RoleCode.PROJECT_ADMIN]);

    datasetAId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId: projectAId, code: 'DS_CS_WF', name: 'CS Workflow Dataset', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id;

    dataSourceAId = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId: projectAId, code: 'SRC_CS_WF', name: 'Source CS', sourceType: 'ERP_EXPORT' })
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

    // Seed Base Parquet v1 with 3 rows (EQ-001, EQ-002, EQ-003)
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
      `seed-cs-v1-${testDb.dbName}`,
      async ({ conn, jobDir }) => {
        const parquetPath = path.join(jobDir, 'v1.parquet');
        await conn.run(
          `COPY (
            SELECT 'EQ-001' AS asset_code, 'Pump A' AS asset_name, 'ACTIVE' AS status
            UNION ALL
            SELECT 'EQ-002' AS asset_code, 'Valve B' AS asset_name, 'ACTIVE' AS status
            UNION ALL
            SELECT 'EQ-003' AS asset_code, 'Motor C' AS asset_name, 'ACTIVE' AS status
          ) TO '${parquetPath.replace(/\\/g, '/')}' (FORMAT PARQUET);`,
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
        ) VALUES ($1, 1, $2, 'CR_APPLY', $3, $4, $5, 3, 'PUBLISHED', $6)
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
    if (pool && s3Service) {
      const versionKeys = await pool
        .query<{ s3_key: string }>(`SELECT s3_key FROM dataset_versions`)
        .catch(() => ({ rows: [] }));
      for (const r of versionKeys.rows) s3KeysToCleanup.push(r.s3_key);
      const batchKeys = await pool
        .query<{ raw_file_s3_key: string }>(`SELECT raw_file_s3_key FROM data_batches`)
        .catch(() => ({ rows: [] }));
      for (const r of batchKeys.rows) s3KeysToCleanup.push(r.raw_file_s3_key);
      const diffKeys = await pool
        .query<{ diff_parquet_s3_key: string | null }>(
          `SELECT diff_parquet_s3_key FROM reconciliations WHERE diff_parquet_s3_key IS NOT NULL`,
        )
        .catch(() => ({ rows: [] }));
      for (const r of diffKeys.rows) {
        if (r.diff_parquet_s3_key) s3KeysToCleanup.push(r.diff_parquet_s3_key);
      }
      const errKeys = await pool
        .query<{ error_report_s3_key: string | null }>(
          `SELECT error_report_s3_key FROM validation_runs WHERE error_report_s3_key IS NOT NULL`,
        )
        .catch(() => ({ rows: [] }));
      for (const r of errKeys.rows) {
        if (r.error_report_s3_key) s3KeysToCleanup.push(r.error_report_s3_key);
      }

      for (const key of new Set(s3KeysToCleanup)) {
        await s3Service.deleteObject(key).catch(() => undefined);
      }
    }
    await workerModuleRef?.close();
    await pool?.end();
    await app?.close();
    await testDb?.cleanup();
  });

  async function createManualUpdateCr(params: {
    token: string;
    assetCode: string;
    fieldName: string;
    proposedValue: string;
    reason: string;
  }): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/api/v1/change-requests')
      .set('Authorization', `Bearer ${params.token}`)
      .send({
        datasetId: datasetAId,
        requestReason: params.reason,
        items: [
          {
            businessKeyValues: { asset_code: params.assetCode },
            changeType: ChangeItemType.UPDATE,
            fieldName: params.fieldName,
            proposedValue: params.proposedValue,
            reason: params.reason,
          },
        ],
      })
      .expect(201);
    return res.body.data.id as string;
  }

  async function triggerAndRunCsValidation(
    csId: string,
    opts?: { token?: string; expectFail?: boolean },
  ) {
    enqueuedJobs.length = 0;
    const res = await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csId}/validate`)
      .set('Authorization', `Bearer ${opts?.token ?? projATokenOp}`)
      .expect(202);

    const jobId = res.body.data.jobId as string;
    const validationRunId = res.body.data.validationRunId as string;
    const payload = enqueuedJobs[0]!.payload as CsValidateJobPayload;

    const run = cmWorker.processChangeSetValidation(payload, {
      jobId: `${jobId}-${testDb.dbName}`,
      attemptsMade: 0,
      maxAttempts: 3,
    });

    if (opts?.expectFail) {
      await expect(run).rejects.toThrow(UnrecoverableError);
      return { validationRunId, jobId };
    }
    const result = await run;
    return { validationRunId, jobId, result };
  }

  async function uploadAndReconcileCsv(csv: string) {
    enqueuedJobs.length = 0;
    const impRes = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetAId}/imports`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .set('Idempotency-Key', `imp-${randomUUID()}`)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.DELTA_IMPORT)
      .attach('file', Buffer.from(csv, 'utf8'), 'batch.csv')
      .expect(202);

    const batchId = impRes.body.data.resourceId as string;
    const intakeOut = await intakeWorker.processBatch(
      enqueuedJobs[0]!.payload as IntakeJobPayload,
      {
        jobId: `${impRes.body.data.jobId}-${testDb.dbName}`,
        attemptsMade: 0,
        maxAttempts: 3,
      },
    );
    expect(intakeOut.status).toBe(DataBatchStatus.VALID);

    enqueuedJobs.length = 0;
    const recRes = await request(app.getHttpServer())
      .post(`/api/v1/imports/${batchId}/reconciliations`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .set('Idempotency-Key', `rec-${randomUUID()}`)
      .send({})
      .expect(202);

    const recId = recRes.body.data.resourceId as string;
    const recOut = await recWorker.processReconciliation(
      enqueuedJobs[0]!.payload as ReconciliationJobPayload,
      {
        jobId: `${recRes.body.data.jobId}-${testDb.dbName}`,
        attemptsMade: 0,
        maxAttempts: 3,
      },
    );
    expect(recOut.status).toBe(ReconciliationStatus.COMPLETED);
    return { batchId, recId, changeRequestId: recOut.changeRequestId! };
  }

  it('1. verifies WorkerAppModule HLD-2C hygiene (0 HTTP controllers and resolves required worker services)', () => {
    const modulesContainer = workerModuleRef.get(ModulesContainer);
    const controllerCount = Array.from(modulesContainer.values()).reduce(
      (sum, mod) => sum + mod.controllers.size,
      0,
    );
    expect(controllerCount).toBe(0);

    expect(workerModuleRef.get(ChangeManagementWorkerService)).toBeDefined();
    expect(workerModuleRef.get(ZombieLockRescueService)).toBeDefined();
    expect(workerModuleRef.get(PipelineFacade)).toBeDefined();
    expect(workerModuleRef.get(ArtifactCleanupService)).toBeDefined();
  });

  it('2. handles CS bundling, CROSS_CR_CONFLICT + CSV report, reject-member, SM-2C downgrade & SM-2B auto-reject empty', async () => {
    // 2 competing Manual CRs updating EQ-001.asset_name to different values
    crAId = await createManualUpdateCr({
      token: projATokenOp,
      assetCode: 'EQ-001',
      fieldName: 'asset_name',
      proposedValue: 'Pump Alpha',
      reason: 'Update EQ-001 to Alpha',
    });
    crBId = await createManualUpdateCr({
      token: projATokenReq,
      assetCode: 'EQ-001',
      fieldName: 'asset_name',
      proposedValue: 'Pump Beta',
      reason: 'Update EQ-001 to Beta',
    });

    const subA = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crAId}/submit`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);
    expect(subA.body.meta?.groupingWarning).toBeNull();

    const subB = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crBId}/submit`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .expect(200);
    expect(subB.body.meta?.groupingWarning).toMatchObject({
      eligibleCount: 2,
      eligibleChangeRequestIds: expect.arrayContaining([crAId, crBId]),
    });

    const warnAudit = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'change_request' AND resource_id = $1 AND action = 'CS_GROUPING_WARNING'`,
      [crBId],
    );
    expect(warnAudit.rowCount).toBe(1);

    // Standalone approve blocked with 409 COMPLETENESS_CHECK_FAILED
    const blockedStandalone = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crAId}/approve`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .set('Idempotency-Key', `cr-appr-blocked-${randomUUID()}`)
      .send({ reason: 'Try standalone' })
      .expect(409);
    expect(blockedStandalone.body.error.code).toBe(ErrorCode.COMPLETENESS_CHECK_FAILED);

    // Bundle both into Change Set (DRAFT) -> both CRs locked as IN_CHANGE_SET
    const createCsRes = await request(app.getHttpServer())
      .post('/api/v1/change-sets')
      .set('Authorization', `Bearer ${projATokenOp}`)
      .send({ datasetId: datasetAId, changeRequestIds: [crAId, crBId] })
      .expect(201);
    mainCsId = createCsRes.body.data.id as string;
    expect(createCsRes.body.data.status).toBe(ChangeSetStatus.DRAFT);

    const lockedCrs = await pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM change_requests WHERE id IN ($1, $2)`,
      [crAId, crBId],
    );
    for (const row of lockedCrs.rows) {
      expect(row.status).toBe(ChangeRequestStatus.IN_CHANGE_SET);
    }

    // AC-08: direct cancel / reject / approve on IN_CHANGE_SET CR returns 409 INVALID_STATE_TRANSITION
    const directCancel = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crAId}/cancel`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(409);
    expect(directCancel.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    const directReject = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crAId}/reject`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({ reason: 'Direct reject forbidden' })
      .expect(409);
    expect(directReject.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    const directApprove = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crAId}/approve`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .set('Idempotency-Key', `cr-direct-appr-${randomUUID()}`)
      .send({ reason: 'Direct approve forbidden' })
      .expect(409);
    expect(directApprove.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    // Validate CS -> CROSS_CR_CONFLICT -> UnrecoverableError, validation_runs.status=FAILED, CS->PENDING
    const { validationRunId: failedRunId } = await triggerAndRunCsValidation(mainCsId, {
      expectFail: true,
    });

    const runRow = await pool.query<{ status: string; error_count: number }>(
      `SELECT status, error_count FROM validation_runs WHERE id = $1`,
      [failedRunId],
    );
    expect(runRow.rows[0]?.status).toBe(ValidationRunStatus.FAILED);
    expect(runRow.rows[0]?.error_count).toBeGreaterThan(0);

    const csAfterFail = await request(app.getHttpServer())
      .get(`/api/v1/change-sets/${mainCsId}`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);
    expect(csAfterFail.body.data.status).toBe(ChangeSetStatus.PENDING);

    // Download CSV error report -> UTF-8 BOM + CROSS_CR_CONFLICT
    const reportRes = await request(app.getHttpServer())
      .get(`/api/v1/change-sets/${mainCsId}/validation-error-report`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const reportBuf = reportRes.body as Buffer;
    expect(reportBuf[0]).toBe(0xef);
    expect(reportBuf[1]).toBe(0xbb);
    expect(reportBuf[2]).toBe(0xbf);
    expect(reportBuf.toString('utf8')).toContain('CROSS_CR_CONFLICT');

    // Approver rejects CR-B inside CS -> CR-B & membership REJECTED + approval recorded
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${mainCsId}/reject-member`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({ changeRequestId: crBId, reason: 'Conflict with CR-A' })
      .expect(200);

    const crBRow = await pool.query<{ status: string }>(
      `SELECT status FROM change_requests WHERE id = $1`,
      [crBId],
    );
    expect(crBRow.rows[0]?.status).toBe(ChangeRequestStatus.REJECTED);

    const memberAppr = await pool.query<{ target_type: string; decision: string }>(
      `SELECT target_type, decision FROM approvals WHERE change_set_id = $1 AND change_request_id = $2`,
      [mainCsId, crBId],
    );
    expect(memberAppr.rows[0]).toEqual({
      target_type: ApprovalTargetType.CHANGE_SET_MEMBER,
      decision: ApprovalDecision.REJECTED,
    });

    // Re-validate CS -> PASSED -> READY_FOR_APPROVAL
    const valPass = await triggerAndRunCsValidation(mainCsId);
    expect(valPass.result?.status).toBe(ChangeSetStatus.READY_FOR_APPROVAL);

    // SM-2C: Submit disjoint CR-C, add -> READY_FOR_APPROVAL -> PENDING; re-validate -> READY_FOR_APPROVAL; remove -> PENDING + REMOVED history
    crCId = await createManualUpdateCr({
      token: projATokenOp,
      assetCode: 'EQ-002',
      fieldName: 'asset_name',
      proposedValue: 'Valve Beta',
      reason: 'Disjoint update on EQ-002',
    });
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crCId}/submit`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);

    const afterAddC = await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${mainCsId}/members`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .send({ changeRequestIds: [crCId] })
      .expect(200);
    expect(afterAddC.body.data.status).toBe(ChangeSetStatus.PENDING);

    const valPass2 = await triggerAndRunCsValidation(mainCsId);
    expect(valPass2.result?.status).toBe(ChangeSetStatus.READY_FOR_APPROVAL);

    const afterRemoveC = await request(app.getHttpServer())
      .delete(`/api/v1/change-sets/${mainCsId}/members/${crCId}`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);
    expect(afterRemoveC.body.data.status).toBe(ChangeSetStatus.PENDING);

    const crCRow = await pool.query<{ status: string }>(
      `SELECT status FROM change_requests WHERE id = $1`,
      [crCId],
    );
    expect(crCRow.rows[0]?.status).toBe(ChangeRequestStatus.SUBMITTED);

    const membersRes = await request(app.getHttpServer())
      .get(`/api/v1/change-sets/${mainCsId}/members`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);
    expect(membersRes.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          changeRequestId: crCId,
          membershipStatus: ChangeSetMemberStatus.REMOVED,
        }),
      ]),
    );

    // SM-2B: 1-member CS auto-rejects to REJECTED when last active member is rejected
    const crSoloId = await createManualUpdateCr({
      token: projATokenOp,
      assetCode: 'EQ-002',
      fieldName: 'status',
      proposedValue: 'INACTIVE',
      reason: 'Solo CS test',
    });
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crSoloId}/submit`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);

    const soloCsId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-sets')
        .set('Authorization', `Bearer ${projATokenOp}`)
        .send({ datasetId: datasetAId, changeRequestIds: [crSoloId] })
        .expect(201)
    ).body.data.id as string;

    const afterSoloReject = await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${soloCsId}/reject-member`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({ changeRequestId: crSoloId, reason: 'Reject sole member' })
      .expect(200);
    expect(afterSoloReject.body.data.status).toBe(ChangeSetStatus.REJECTED);

    const autoRejectAudit = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'change_set' AND resource_id = $1 AND action = 'CS_AUTO_REJECTED_EMPTY'`,
      [soloCsId],
    );
    expect(autoRejectAudit.rowCount).toBe(1);

    const autoRejectAppr = await pool.query<{ target_type: string; decision: string }>(
      `SELECT target_type, decision FROM approvals WHERE change_set_id = $1 AND target_type = $2`,
      [soloCsId, ApprovalTargetType.CHANGE_SET],
    );
    expect(autoRejectAppr.rows[0]).toEqual({
      target_type: ApprovalTargetType.CHANGE_SET,
      decision: ApprovalDecision.REJECTED,
    });
  });

  it('3. enforces completeness check + persisted audit, CONFLICT-17 precedence, atomic CS apply (SM-2A), UNAVAILABLE (4 cols) & 1-hop is_outdated', async () => {
    // Keep CR-C in SUBMITTED outside mainCsId; also create CR-DRAFT (DRAFT) and an extra open CS (csOtherId)
    const crDraftId = await createManualUpdateCr({
      token: projATokenOp,
      assetCode: 'EQ-002',
      fieldName: 'status',
      proposedValue: 'DRAFT_ONLY',
      reason: 'Draft CR should not block completeness and becomes UNAVAILABLE on apply',
    });

    const crOtherId = await createManualUpdateCr({
      token: projATokenOp,
      assetCode: 'EQ-003',
      fieldName: 'status',
      proposedValue: 'STANDBY',
      reason: 'Member of another open CS that becomes UNAVAILABLE on apply',
    });
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crOtherId}/submit`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);
    const csOtherId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-sets')
        .set('Authorization', `Bearer ${projATokenOp}`)
        .send({ datasetId: datasetAId, changeRequestIds: [crOtherId] })
        .expect(201)
    ).body.data.id as string;

    // Re-validate mainCsId -> READY_FOR_APPROVAL; isComplete: false, missingSubmittedCount: 1 (CR-C only, not CR-DRAFT)
    await triggerAndRunCsValidation(mainCsId);
    const csIncomplete = await request(app.getHttpServer())
      .get(`/api/v1/change-sets/${mainCsId}`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .expect(200);
    expect(csIncomplete.body.data.isComplete).toBe(false);
    expect(csIncomplete.body.data.missingSubmittedCount).toBe(1);

    // Approver approve blocked with 409 COMPLETENESS_CHECK_FAILED + persisted CS_APPROVE_BLOCKED_INCOMPLETE audit
    const blockedApprove = await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${mainCsId}/approve`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .set('Idempotency-Key', `cs-appr-incomp-${randomUUID()}`)
      .send({ reason: 'Attempt incomplete approve' })
      .expect(409);
    expect(blockedApprove.body.error.code).toBe(ErrorCode.COMPLETENESS_CHECK_FAILED);
    expect(blockedApprove.body.error.details.missingChangeRequestIds).toEqual([crCId]);

    const blockedAudit = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'change_set' AND resource_id = $1 AND action = 'CS_APPROVE_BLOCKED_INCOMPLETE'`,
      [mainCsId],
    );
    expect(blockedAudit.rowCount).toBe(1);

    // Add CR-C back into mainCsId
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${mainCsId}/members`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .send({ changeRequestIds: [crCId] })
      .expect(200);

    // CONFLICT-17: 2 competing Import CRs on EQ-003.asset_name, conflict resolved on Screen 11
    const imp1 = await uploadAndReconcileCsv(
      'asset_code,asset_name,status\nEQ-003,Motor V1,ACTIVE\n',
    );
    const imp2 = await uploadAndReconcileCsv(
      'asset_code,asset_name,status\nEQ-003,Motor V2,ACTIVE\n',
    );

    const conflictsRes = await request(app.getHttpServer())
      .get(`/api/v1/reconciliations/${imp2.recId}/conflicts?status=OPEN`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);
    expect(conflictsRes.body.data).toHaveLength(1);
    const conflictId = conflictsRes.body.data[0].id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/reconciliations/${imp2.recId}/resolve-conflicts`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .send({
        resolutions: [
          {
            conflictId,
            resolutionValue: 'Motor Resolved',
            resolutionReason: 'CONFLICT-17 precedence resolution',
          },
        ],
      })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${imp1.changeRequestId}/submit`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${imp2.changeRequestId}/submit`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${mainCsId}/members`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .send({ changeRequestIds: [imp1.changeRequestId, imp2.changeRequestId] })
      .expect(200);

    // Validate CS -> PASSED (CONFLICT-17 passes cleanly!) -> READY_FOR_APPROVAL, isComplete: true
    const valC17 = await triggerAndRunCsValidation(mainCsId);
    expect(valC17.result?.status).toBe(ChangeSetStatus.READY_FOR_APPROVAL);

    const csReady = await request(app.getHttpServer())
      .get(`/api/v1/change-sets/${mainCsId}`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .expect(200);
    expect(csReady.body.data.isComplete).toBe(true);
    expect(csReady.body.data.missingSubmittedCount).toBe(0);

    // Seed minimal 1-hop downstream lineage referencing baseV1Id -> vOutId
    const dsOutId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId: projectAId, code: 'DS_OUT_1HOP', name: 'Downstream Dataset', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id as string;

    const schemaOutId = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${dsOutId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'asset_code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
          ],
          businessKeyColumns: ['asset_code'],
        })
        .expect(201)
    ).body.data.id as string;

    const runtimeImageId = (
      await pool.query<{ id: string }>(
        `INSERT INTO runtime_images (image_tag, python_version, allowed_packages, status, is_default, created_by)
         VALUES ('dmgw-py-1hop:3.11', '3.11', '{}'::jsonb, 'ACTIVE', FALSE, $1) RETURNING id`,
        [testDb.bootstrapAdminId],
      )
    ).rows[0]!.id;
    const pipelineId = (
      await pool.query<{ id: string }>(
        `INSERT INTO pipelines (project_id, code, name, created_by) VALUES ($1, 'PL_1HOP', 'Lineage Pipeline', $2) RETURNING id`,
        [projectAId, testDb.bootstrapAdminId],
      )
    ).rows[0]!.id;
    const pipelineVersionId = (
      await pool.query<{ id: string }>(
        `INSERT INTO pipeline_versions (pipeline_id, version_number, created_by) VALUES ($1, 1, $2) RETURNING id`,
        [pipelineId, testDb.bootstrapAdminId],
      )
    ).rows[0]!.id;
    const transformerNodeId = (
      await pool.query<{ id: string }>(
        `INSERT INTO pipeline_nodes (pipeline_id, node_key, node_type, name) VALUES ($1, 'tx_1', 'TRANSFORMER_NODE', 'Tx 1') RETURNING id`,
        [pipelineId],
      )
    ).rows[0]!.id;
    const transformationId = (
      await pool.query<{ id: string }>(
        `INSERT INTO transformations (transformer_node_id, created_by) VALUES ($1, $2) RETURNING id`,
        [transformerNodeId, testDb.bootstrapAdminId],
      )
    ).rows[0]!.id;
    const transformationVersionId = (
      await pool.query<{ id: string }>(
        `INSERT INTO transformation_versions (
          transformation_id, version_number, source_code, runtime_image_id,
          runtime_image_tag, dependency_manifest, input_contract, output_contract, created_by
        ) VALUES ($1, 1, 'pass', $2, 'python:3.11', '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, $3) RETURNING id`,
        [transformationId, runtimeImageId, testDb.bootstrapAdminId],
      )
    ).rows[0]!.id;
    const executionId = (
      await pool.query<{ id: string }>(
        `INSERT INTO executions (
          pipeline_version_id, transformer_node_id, transformation_version_id,
          runtime_image_tag, dependency_manifest, published_by
        ) VALUES ($1, $2, $3, 'python:3.11', '{}'::jsonb, $4) RETURNING id`,
        [pipelineVersionId, transformerNodeId, transformationVersionId, testDb.bootstrapAdminId],
      )
    ).rows[0]!.id;
    const vOutId = (
      await pool.query<{ id: string }>(
        `INSERT INTO dataset_versions (
          dataset_id, version_number, schema_version_id, operation_type,
          source_execution_id, s3_key, content_hash, record_count, status, is_outdated, created_by
        ) VALUES ($1, 1, $2, 'TRANSFORMATION_PUBLISH', $3, $4, $5, 1, 'PUBLISHED', FALSE, $6)
        RETURNING id`,
        [
          dsOutId,
          schemaOutId,
          executionId,
          `versions/${projectAId}/${dsOutId}/v1-dummy.parquet`,
          '0'.repeat(64),
          testDb.bootstrapAdminId,
        ],
      )
    ).rows[0]!.id;
    await pool.query(
      `INSERT INTO execution_inputs (execution_id, input_name, dataset_id, dataset_version_id) VALUES ($1, 'in_main', $2, $3)`,
      [executionId, datasetAId, baseV1Id],
    );
    await pool.query(
      `INSERT INTO execution_outputs (execution_id, output_name, dataset_id, dataset_version_id) VALUES ($1, 'out_main', $2, $3)`,
      [executionId, dsOutId, vOutId],
    );

    // Approver approves CS -> 202 (APPLYING), active member CRs remain IN_CHANGE_SET (SM-2A)
    enqueuedJobs.length = 0;
    const approveRes = await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${mainCsId}/approve`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .set('Idempotency-Key', `cs-appr-ok-${randomUUID()}`)
      .send({ reason: 'Approve bundled Change Set' })
      .expect(202);
    expect(approveRes.body.data.status).toBe(ChangeSetStatus.APPLYING);

    const activeMemberCrIds = [crAId, crCId, imp1.changeRequestId, imp2.changeRequestId];
    const duringApplyCrs = await pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM change_requests WHERE id = ANY($1::bigint[])`,
      [activeMemberCrIds],
    );
    for (const row of duringApplyCrs.rows) {
      expect(row.status).toBe(ChangeRequestStatus.IN_CHANGE_SET);
    }

    // Run CS Apply worker
    const applyJobId = approveRes.body.data.jobId as string;
    const applyOut = await cmWorker.processChangeSetApply(
      enqueuedJobs[0]!.payload as CsApplyJobPayload,
      { jobId: `${applyJobId}-${testDb.dbName}` },
    );
    expect(applyOut.fencedOut).toBe(false);
    expect(applyOut.versionNumber).toBe(2);
    appliedV2Id = applyOut.versionId!;

    // Verify CS -> APPLIED, active members -> APPLIED, CR-B REMAINS REJECTED
    const csFinal = await pool.query<{ status: string; applied_dataset_version_id: string }>(
      `SELECT status, applied_dataset_version_id FROM change_sets WHERE id = $1`,
      [mainCsId],
    );
    expect(csFinal.rows[0]).toEqual({
      status: ChangeSetStatus.APPLIED,
      applied_dataset_version_id: appliedV2Id,
    });

    const appliedCrs = await pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM change_requests WHERE id = ANY($1::bigint[])`,
      [activeMemberCrIds],
    );
    for (const row of appliedCrs.rows) {
      expect(row.status).toBe(ChangeRequestStatus.APPLIED);
    }

    const crBStillRejected = await pool.query<{ status: string }>(
      `SELECT status FROM change_requests WHERE id = $1`,
      [crBId],
    );
    expect(crBStillRejected.rows[0]?.status).toBe(ChangeRequestStatus.REJECTED);

    // Verify new PUBLISHED version (CS_APPLY, source_change_set_id=mainCsId), old v1 -> SUPERSEDED, BK locked, approval recorded
    const v2Row = await pool.query<{
      status: string;
      operation_type: string;
      source_change_set_id: string;
      s3_key: string;
    }>(
      `SELECT status, operation_type, source_change_set_id, s3_key FROM dataset_versions WHERE id = $1`,
      [appliedV2Id],
    );
    expect(v2Row.rows[0]).toMatchObject({
      status: DatasetVersionStatus.PUBLISHED,
      operation_type: DatasetVersionOperationType.CS_APPLY,
      source_change_set_id: mainCsId,
    });

    const v1Row = await pool.query<{ status: string }>(
      `SELECT status FROM dataset_versions WHERE id = $1`,
      [baseV1Id],
    );
    expect(v1Row.rows[0]?.status).toBe(DatasetVersionStatus.SUPERSEDED);

    const dsRow = await pool.query<{ current_version_id: string; is_business_key_locked: boolean }>(
      `SELECT current_version_id, is_business_key_locked FROM datasets WHERE id = $1`,
      [datasetAId],
    );
    expect(dsRow.rows[0]).toEqual({
      current_version_id: appliedV2Id,
      is_business_key_locked: true,
    });

    const csApproval = await pool.query<{ target_type: string; decision: string }>(
      `SELECT target_type, decision FROM approvals WHERE change_set_id = $1 AND target_type = $2 AND decision = $3`,
      [mainCsId, ApprovalTargetType.CHANGE_SET, ApprovalDecision.APPROVED],
    );
    expect(csApproval.rowCount).toBe(1);

    // Verify materialized Parquet applies CR-A, CR-C, and CONFLICT-17 resolutionValue ('Motor Resolved')
    const materializedRows = await duckdbFactory.runWithEphemeralDb(
      `verify-v2-${testDb.dbName}`,
      async ({ conn, jobDir }) => {
        const localParquet = path.join(jobDir, 'v2.parquet');
        await s3Service.downloadToFile(v2Row.rows[0]!.s3_key, localParquet);
        const reader = await conn.runAndReadAll(
          `SELECT asset_code, asset_name, status FROM read_parquet('${localParquet.replace(/\\/g, '/')}') ORDER BY asset_code`,
        );
        return reader.getRowObjectsJson() as Array<{
          asset_code: string;
          asset_name: string;
          status: string;
        }>;
      },
    );
    expect(materializedRows).toEqual([
      { asset_code: 'EQ-001', asset_name: 'Pump Alpha', status: 'ACTIVE' },
      { asset_code: 'EQ-002', asset_name: 'Valve Beta', status: 'ACTIVE' },
      { asset_code: 'EQ-003', asset_name: 'Motor Resolved', status: 'ACTIVE' },
    ]);

    // Verify CR-DRAFT & csOtherId became UNAVAILABLE with ALL 4 columns + Audit events
    const draftUnavail = await pool.query<{
      status: string;
      unavailable_reason: string;
      unavailable_at: Date | null;
      unavailable_by_version_id: string | null;
      unavailable_by_schema_version_id: string | null;
    }>(
      `SELECT status, unavailable_reason, unavailable_at, unavailable_by_version_id, unavailable_by_schema_version_id
       FROM change_requests WHERE id = $1`,
      [crDraftId],
    );
    expect(draftUnavail.rows[0]).toMatchObject({
      status: ChangeRequestStatus.UNAVAILABLE,
      unavailable_reason: 'NEW_DATASET_VERSION_PUBLISHED',
      unavailable_by_version_id: appliedV2Id,
      unavailable_by_schema_version_id: null,
    });
    expect(draftUnavail.rows[0]?.unavailable_at).not.toBeNull();

    const otherCsUnavail = await pool.query<{
      status: string;
      unavailable_reason: string;
      unavailable_at: Date | null;
      unavailable_by_version_id: string | null;
      unavailable_by_schema_version_id: string | null;
    }>(
      `SELECT status, unavailable_reason, unavailable_at, unavailable_by_version_id, unavailable_by_schema_version_id
       FROM change_sets WHERE id = $1`,
      [csOtherId],
    );
    expect(otherCsUnavail.rows[0]).toMatchObject({
      status: ChangeSetStatus.UNAVAILABLE,
      unavailable_reason: 'NEW_DATASET_VERSION_PUBLISHED',
      unavailable_by_version_id: appliedV2Id,
      unavailable_by_schema_version_id: null,
    });
    expect(otherCsUnavail.rows[0]?.unavailable_at).not.toBeNull();

    const crUnavailAudit = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'change_request' AND resource_id = $1 AND action = 'CR_MARKED_UNAVAILABLE'`,
      [crDraftId],
    );
    expect(crUnavailAudit.rowCount).toBe(1);

    const csUnavailAudit = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'change_set' AND resource_id = $1 AND action = 'CS_MARKED_UNAVAILABLE'`,
      [csOtherId],
    );
    expect(csUnavailAudit.rowCount).toBe(1);

    // Verify 1-hop downstream vOutId has is_outdated = TRUE and outdated_at IS NOT NULL
    const vOutRow = await pool.query<{ is_outdated: boolean; outdated_at: Date | null }>(
      `SELECT is_outdated, outdated_at FROM dataset_versions WHERE id = $1`,
      [vOutId],
    );
    expect(vOutRow.rows[0]?.is_outdated).toBe(true);
    expect(vOutRow.rows[0]?.outdated_at).not.toBeNull();
  });

  it('4. enforces AntiSelfApprovalPolicy, full POST /reject (preserving prior member rejections), 4 Project roles RBAC & Anti-IDOR', async () => {
    // Self-approval test: dual-role (DATA_OPERATOR + APPROVER) authors CR-SELF, bundles with CR-PEER, tries to approve CS -> 403 SELF_APPROVAL_FORBIDDEN
    const crSelfId = await createManualUpdateCr({
      token: projATokenOpAppr,
      assetCode: 'EQ-001',
      fieldName: 'status',
      proposedValue: 'INACTIVE',
      reason: 'Self-authored CR',
    });
    const crPeerId = await createManualUpdateCr({
      token: projATokenOp,
      assetCode: 'EQ-002',
      fieldName: 'status',
      proposedValue: 'INACTIVE',
      reason: 'Peer-authored CR',
    });

    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crSelfId}/submit`)
      .set('Authorization', `Bearer ${projATokenOpAppr}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crPeerId}/submit`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);

    const csSelfId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-sets')
        .set('Authorization', `Bearer ${projATokenOp}`)
        .send({ datasetId: datasetAId, changeRequestIds: [crSelfId, crPeerId] })
        .expect(201)
    ).body.data.id as string;

    await triggerAndRunCsValidation(csSelfId);

    const selfApprove = await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csSelfId}/approve`)
      .set('Authorization', `Bearer ${projATokenOpAppr}`)
      .set('Idempotency-Key', `cs-self-appr-${randomUUID()}`)
      .send({ reason: 'Self approval attempt' })
      .expect(403);
    expect(selfApprove.body.error.code).toBe(ErrorCode.SELF_APPROVAL_FORBIDDEN);

    // Full POST /reject: requires reason, forbidden when APPLYING, preserves prior member rejection
    const missingReason = await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csSelfId}/reject`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({ reason: '' })
      .expect(400);
    expect(missingReason.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csSelfId}/reject-member`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({ changeRequestId: crPeerId, reason: 'Prior member rejection' })
      .expect(200);

    await pool.query(`UPDATE change_sets SET status = $1 WHERE id = $2`, [
      ChangeSetStatus.APPLYING,
      csSelfId,
    ]);
    const rejectWhileApplying = await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csSelfId}/reject`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({ reason: 'Cannot reject applying CS' })
      .expect(409);
    expect(rejectWhileApplying.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    await pool.query(`UPDATE change_sets SET status = $1 WHERE id = $2`, [
      ChangeSetStatus.PENDING,
      csSelfId,
    ]);
    const fullReject = await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csSelfId}/reject`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({ reason: 'Full CS rejection' })
      .expect(200);
    expect(fullReject.body.data.status).toBe(ChangeSetStatus.REJECTED);

    const memberRows = await pool.query<{
      change_request_id: string;
      membership_status: string;
      rejection_reason: string | null;
    }>(
      `SELECT change_request_id, membership_status, rejection_reason FROM change_set_members WHERE change_set_id = $1`,
      [csSelfId],
    );
    expect(memberRows.rows).toEqual(
      expect.arrayContaining([
        {
          change_request_id: crSelfId,
          membership_status: ChangeSetMemberStatus.REJECTED,
          rejection_reason: 'Full CS rejection',
        },
        {
          change_request_id: crPeerId,
          membership_status: ChangeSetMemberStatus.REJECTED,
          rejection_reason: 'Prior member rejection',
        },
      ]),
    );

    // 4 Project Roles RBAC & Cross-Project Anti-IDOR
    const crRbacId = await createManualUpdateCr({
      token: projATokenOp,
      assetCode: 'EQ-003',
      fieldName: 'status',
      proposedValue: 'INACTIVE',
      reason: 'RBAC test CR',
    });
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crRbacId}/submit`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .expect(200);
    const csRbacId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-sets')
        .set('Authorization', `Bearer ${projATokenOp}`)
        .send({ datasetId: datasetAId, changeRequestIds: [crRbacId] })
        .expect(201)
    ).body.data.id as string;

    // PROJECT_ADMIN & DATA_OPERATOR: cs:read -> 200
    for (const token of [projATokenAdmin, projATokenOp]) {
      await request(app.getHttpServer())
        .get(`/api/v1/change-sets?datasetId=${datasetAId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/change-sets/${csRbacId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    }

    // DATA_OPERATOR cannot approve/reject/reject-member -> 403
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csRbacId}/reject`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .send({ reason: 'No perm' })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csRbacId}/reject-member`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .send({ changeRequestId: crRbacId, reason: 'No perm' })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csRbacId}/approve`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .set('Idempotency-Key', `op-appr-${randomUUID()}`)
      .send({})
      .expect(403);

    // DATA_REQUESTER: 403 on cs:read, cs:manage, cs:validate
    await request(app.getHttpServer())
      .get(`/api/v1/change-sets?datasetId=${datasetAId}`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/change-sets/${csRbacId}`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/change-sets')
      .set('Authorization', `Bearer ${projATokenReq}`)
      .send({ datasetId: datasetAId, changeRequestIds: [crRbacId] })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csRbacId}/members`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .send({ changeRequestIds: [crRbacId] })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csRbacId}/validate`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .expect(403);

    // APPROVER: 200 on cs:read, 403 on cs:manage & cs:validate
    await request(app.getHttpServer())
      .get(`/api/v1/change-sets?datasetId=${datasetAId}`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/change-sets/${csRbacId}`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/change-sets/${csRbacId}/members`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/change-sets')
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({ datasetId: datasetAId, changeRequestIds: [crRbacId] })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csRbacId}/members`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .send({ changeRequestIds: [crRbacId] })
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/v1/change-sets/${csRbacId}/members/${crRbacId}`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csRbacId}/validate`)
      .set('Authorization', `Bearer ${projATokenAppr}`)
      .expect(403);

    // Cross-project Anti-IDOR: Project B PROJECT_ADMIN -> 403 on all Project A CS endpoints
    await request(app.getHttpServer())
      .get(`/api/v1/change-sets?datasetId=${datasetAId}`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/change-sets/${csRbacId}`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/change-sets/${csRbacId}/members`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/change-sets')
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .send({ datasetId: datasetAId, changeRequestIds: [crRbacId] })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csRbacId}/validate`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csRbacId}/reject`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .send({ reason: 'IDOR' })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${csRbacId}/approve`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .set('Idempotency-Key', `idor-appr-${randomUUID()}`)
      .send({})
      .expect(403);
  });
});
