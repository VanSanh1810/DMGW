import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import {
  ApprovalDecision,
  ApprovalTargetType,
  ArtifactCleanupReason,
  CR_APPLY_JOB,
  ChangeItemType,
  ChangeRequestSourceType,
  ChangeRequestStatus,
  type CrApplyJobPayload,
  DataBatchStatus,
  DatasetVersionOperationType,
  DatasetVersionStatus,
  DeleteCandidateDecision,
  ErrorCode,
  ImportMode,
  type IntakeJobPayload,
  ReconciliationClassification,
  type ReconciliationJobPayload,
  ReconciliationStatus,
  RoleCode,
  SchemaFieldDataType,
  type SourceScopeDto,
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
import {
  DuckDbEphemeralFactory,
  DuckDbHttpfsService,
} from '../../src/core/infrastructure/duckdb/duckdb.module';
import { QueueProducerService } from '../../src/core/infrastructure/queue/queue.module';
import { S3Service } from '../../src/core/infrastructure/s3/s3.module';
import { ChangeManagementWorkerService } from '../../src/modules/change-management/services/change-management-worker.service';
import { ZombieLockRescueService } from '../../src/modules/change-management/services/zombie-lock-rescue.service';
import { IntakeWorkerService } from '../../src/modules/intake/services/intake-worker.service';
import { ReconciliationWorkerService } from '../../src/modules/reconciliation/services/reconciliation-worker.service';
import { VersioningFacade } from '../../src/modules/versioning/facades/versioning.facade';
import { WorkerAppModule } from '../../src/worker.module';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

type TestUser = { id: string; email: string; token: string };

describe('Change Requests, Two-Phase Apply, Delete Candidates, Locking & RBAC (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let intakeWorker: IntakeWorkerService;
  let recWorker: ReconciliationWorkerService;
  let cmWorker: ChangeManagementWorkerService;
  let zombieLockRescue: ZombieLockRescueService;
  let versioningFacadeWorker: VersioningFacade;
  let duckdbFactory: DuckDbEphemeralFactory;
  let duckDbHttpfs: DuckDbHttpfsService;
  let s3Service: S3Service;
  let pool: Pool;

  let adminToken: string;
  let orgId: string;
  let projectId: string;
  let projectBId: string;
  let datasetId: string;
  let dataSourceId: string;
  let activeSchemaId: string;
  let rolesByCode: Map<string, string>;

  let requesterUser: TestUser;
  let operatorUser: TestUser;
  let approverUser: TestUser;
  let projectAdminUser: TestUser;
  let dualRoleUser: TestUser;
  let otherProjectUser: TestUser;

  const s3KeysToCleanup: string[] = [];
  const enqueuedJobs: Array<{
    name: string;
    payload: unknown;
    opts: Record<string, unknown> | undefined;
  }> = [];

  async function createProjectUser(
    email: string,
    targetProjectId: string,
    roleCodes: RoleCode[],
  ): Promise<TestUser> {
    const user = (
      await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ email, fullName: email, password: 'Password123!' })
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

    return { id: user.id, email: user.email, token };
  }

  async function readParquetFromS3(s3Key: string): Promise<Array<Record<string, unknown>>> {
    const s3Uri = `s3://${s3Service.bucket}/${s3Key}`;
    return duckDbHttpfs.withHttpfsConnection(
      async (conn) => {
        const reader = await conn.runAndReadAll(
          `SELECT * FROM read_parquet('${s3Uri.replace(/'/g, "''")}') ORDER BY plant_code, asset_code;`,
        );
        return reader.getRowObjectsJson() as Array<Record<string, unknown>>;
      },
      { loadHttpfs: true },
    );
  }

  async function uploadValidateAndReconcileCsv(
    csvContent: string,
    importMode: ImportMode,
    sourceScope?: SourceScopeDto | null,
  ) {
    enqueuedJobs.length = 0;
    const req = request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/imports`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .set('Idempotency-Key', `imp-${randomUUID()}`)
      .field('dataSourceId', dataSourceId)
      .field('importMode', importMode);

    if (sourceScope !== undefined && sourceScope !== null) {
      req.field('sourceScope', JSON.stringify(sourceScope));
    }

    const impRes = await req
      .attach('file', Buffer.from(csvContent, 'utf8'), 'import.csv')
      .expect(202);
    const batchId = impRes.body.data.resourceId as string;
    const intakeOut = await intakeWorker.processBatch(enqueuedJobs[0]!.payload as IntakeJobPayload, {
      jobId: `${impRes.body.data.jobId}-${testDb.dbName}`,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    expect(intakeOut.status).toBe(DataBatchStatus.VALID);

    enqueuedJobs.length = 0;
    const recRes = await request(app.getHttpServer())
      .post(`/api/v1/imports/${batchId}/reconciliations`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .set('Idempotency-Key', `rec-${randomUUID()}`)
      .send({})
      .expect(202);

    const recOut = await recWorker.processReconciliation(
      enqueuedJobs[0]!.payload as ReconciliationJobPayload,
      {
        jobId: `${recRes.body.data.jobId}-${testDb.dbName}`,
        attemptsMade: 0,
        maxAttempts: 3,
      },
    );
    expect(recOut.status).toBe(ReconciliationStatus.COMPLETED);
    return { batchId, recId: recRes.body.data.resourceId as string, recOut };
  }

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
    zombieLockRescue = workerModuleRef.get(ZombieLockRescueService);
    versioningFacadeWorker = workerModuleRef.get(VersioningFacade);
    duckdbFactory = workerModuleRef.get(DuckDbEphemeralFactory);
    duckDbHttpfs = apiModuleRef.get(DuckDbHttpfsService);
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
    rolesByCode = new Map(roles.map((r) => [r.code, r.id]));

    orgId = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ORG_CR_APPLY', name: 'Org CR Apply' })
        .expect(201)
    ).body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [rolesByCode.get(RoleCode.ORG_ADMIN)!] })
      .expect(201);

    projectId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_CR_A', name: 'Project CR A' })
        .expect(201)
    ).body.data.id;

    projectBId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_CR_B', name: 'Project CR B' })
        .expect(201)
    ).body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [rolesByCode.get(RoleCode.PROJECT_ADMIN)!] })
      .expect(201);

    requesterUser = await createProjectUser('req@dmgw.local', projectId, [RoleCode.DATA_REQUESTER]);
    operatorUser = await createProjectUser('op@dmgw.local', projectId, [RoleCode.DATA_OPERATOR]);
    approverUser = await createProjectUser('appr@dmgw.local', projectId, [RoleCode.APPROVER]);
    projectAdminUser = await createProjectUser('padmin@dmgw.local', projectId, [
      RoleCode.PROJECT_ADMIN,
    ]);
    dualRoleUser = await createProjectUser('dual@dmgw.local', projectId, [
      RoleCode.DATA_REQUESTER,
      RoleCode.APPROVER,
    ]);
    otherProjectUser = await createProjectUser('other@dmgw.local', projectBId, [
      RoleCode.PROJECT_ADMIN,
      RoleCode.APPROVER,
    ]);

    datasetId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: 'DS_CR_ASSET', name: 'CR Asset Master', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id;

    dataSourceId = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: 'SRC_CR_ERP', name: 'ERP Source', sourceType: 'ERP_EXPORT' })
        .expect(201)
    ).body.data.id;

    activeSchemaId = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'plant_code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'asset_code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'asset_name', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'qty', dataType: SchemaFieldDataType.INTEGER, nullable: false, required: true },
            { name: 'active', dataType: SchemaFieldDataType.BOOLEAN, nullable: false, required: true },
          ],
          businessKeyColumns: ['plant_code', 'asset_code'],
        })
        .expect(201)
    ).body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${activeSchemaId}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  afterAll(async () => {
    if (pool && s3Service) {
      const [batchKeys, diffKeys, versionKeys, cleanupKeys] = await Promise.all([
        pool.query<{ k: string }>(`SELECT raw_file_s3_key AS k FROM data_batches`),
        pool.query<{ k: string }>(
          `SELECT diff_parquet_s3_key AS k FROM reconciliations WHERE diff_parquet_s3_key IS NOT NULL`,
        ),
        pool.query<{ k: string }>(`SELECT s3_key AS k FROM dataset_versions WHERE s3_key IS NOT NULL`),
        pool.query<{ k: string }>(`SELECT s3_key AS k FROM pending_artifact_cleanups`),
      ]);

      for (const r of [
        ...batchKeys.rows,
        ...diffKeys.rows,
        ...versionKeys.rows,
        ...cleanupKeys.rows,
      ]) {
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

  it('1. executes Manual CR full lifecycle, idempotent 202 Approve, Two-Phase Apply to typed Parquet v1, and auto-hydrated UPDATE/DELETE to v2 (AC-12)', async () => {
    // Create Manual CR (DRAFT)
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/change-requests')
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .send({ datasetId, requestReason: 'Initial manual load' })
      .expect(201);
    const cr1Id = createRes.body.data.id as string;
    expect(createRes.body.data).toMatchObject({
      datasetId,
      sourceType: ChangeRequestSourceType.MANUAL,
      status: ChangeRequestStatus.DRAFT,
      baseDatasetVersionId: null,
    });

    // PATCH requestReason
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/change-requests/${cr1Id}`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .send({ requestReason: 'Initial manual load (revised)' })
      .expect(200);
    expect(patchRes.body.data.requestReason).toBe('Initial manual load (revised)');

    // Add 4 INSERT items (one to be deleted)
    const upsertRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr1Id}/items`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .send({
        items: [
          {
            businessKeyValues: { plant_code: 'PLANT_A', asset_code: 'EQ-001' },
            changeType: ChangeItemType.INSERT,
            proposedValue: {
              plant_code: 'PLANT_A',
              asset_code: 'EQ-001',
              asset_name: 'Pump Alpha',
              qty: 5,
              active: true,
            },
          },
          {
            businessKeyValues: { plant_code: 'PLANT_A', asset_code: 'EQ-002' },
            changeType: ChangeItemType.INSERT,
            proposedValue: {
              plant_code: 'PLANT_A',
              asset_code: 'EQ-002',
              asset_name: 'Valve Beta',
              qty: 10,
              active: true,
            },
          },
          {
            businessKeyValues: { plant_code: 'PLANT_B', asset_code: 'EQ-003' },
            changeType: ChangeItemType.INSERT,
            proposedValue: {
              plant_code: 'PLANT_B',
              asset_code: 'EQ-003',
              asset_name: 'Motor Gamma',
              qty: 20,
              active: false,
            },
          },
          {
            businessKeyValues: { plant_code: 'PLANT_B', asset_code: 'EQ-TEMP' },
            changeType: ChangeItemType.INSERT,
            proposedValue: {
              plant_code: 'PLANT_B',
              asset_code: 'EQ-TEMP',
              asset_name: 'Temp Row',
              qty: 1,
              active: false,
            },
          },
        ],
      })
      .expect(200);
    expect(upsertRes.body.data.items).toHaveLength(4);
    const tempItem = (upsertRes.body.data.items as Array<{ id: string; businessKeyValues: Record<string, unknown> }>).find(
      (i) => i.businessKeyValues.asset_code === 'EQ-TEMP',
    )!;

    // DELETE item
    await request(app.getHttpServer())
      .delete(`/api/v1/change-requests/${cr1Id}/items/${tempItem.id}`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(204);

    // Validation rejection: UPDATE on BK column -> 400
    const badBkUpdate = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr1Id}/items`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .send({
        items: [
          {
            businessKeyValues: { plant_code: 'PLANT_A', asset_code: 'EQ-999' },
            changeType: ChangeItemType.UPDATE,
            fieldName: 'asset_code',
            proposedValue: 'EQ-NEW',
          },
        ],
      })
      .expect(400);
    expect(badBkUpdate.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // Validation rejection: mixing UPDATE with existing INSERT on same BK -> 400
    const badMix = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr1Id}/items`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .send({
        items: [
          {
            businessKeyValues: { plant_code: 'PLANT_A', asset_code: 'EQ-001' },
            changeType: ChangeItemType.UPDATE,
            fieldName: 'asset_name',
            proposedValue: 'Pump Mixed',
          },
        ],
      })
      .expect(400);
    expect(badMix.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // Query items
    const queryRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr1Id}/items/query`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .send({ page: 1, limit: 10, sort: [{ field: 'businessKey', direction: 'ASC' }] })
      .expect(200);
    expect(queryRes.body.meta.total).toBe(3);
    expect(queryRes.body.data.sourceType).toBe(ChangeRequestSourceType.MANUAL);
    expect(queryRes.body.data.items).toHaveLength(3);

    // Submit CR1 -> SUBMITTED
    const submitRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr1Id}/submit`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(200);
    expect(submitRes.body.data.status).toBe(ChangeRequestStatus.SUBMITTED);

    // Approver (different user) calls Approve with Idempotency-Key -> 202 Accepted
    enqueuedJobs.length = 0;
    const idemKey1 = `cr-approve-${randomUUID()}`;
    const approveRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr1Id}/approve`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .set('Idempotency-Key', idemKey1)
      .send({ reason: 'Approved v1 baseline' })
      .expect(202);
    expect(approveRes.body.data).toMatchObject({
      resourceId: cr1Id,
      status: 'APPLYING',
    });
    expect(approveRes.body.data.commitId).toBeTruthy();
    expect(enqueuedJobs).toHaveLength(1);
    expect(enqueuedJobs[0]!.name).toBe(CR_APPLY_JOB);
    expect(enqueuedJobs[0]!.opts).toMatchObject({ attempts: 1 });

    // Verify dataset pending_commit_id locked
    const dsLocked = await pool.query<{ pending_commit_id: string | null }>(
      `SELECT pending_commit_id FROM datasets WHERE id = $1`,
      [datasetId],
    );
    expect(dsLocked.rows[0]?.pending_commit_id).toBe(approveRes.body.data.commitId);

    // Idempotency replay returns identical 202 payload without re-locking or re-enqueueing
    const replayRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr1Id}/approve`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .set('Idempotency-Key', idemKey1)
      .send({ reason: 'Approved v1 baseline' })
      .expect(202);
    expect(replayRes.body.data).toEqual(approveRes.body.data);
    expect(enqueuedJobs).toHaveLength(1);

    // Invoke Worker Pha 2 + Pha 3
    const jobId1 = `cr-apply-1-${testDb.dbName}`;
    const applyOut1 = await cmWorker.processChangeRequestApply(
      enqueuedJobs[0]!.payload as CrApplyJobPayload,
      { jobId: jobId1 },
    );
    expect(applyOut1.fencedOut).toBe(false);
    expect(applyOut1.versionNumber).toBe(1);
    const v1Id = applyOut1.versionId!;

    // Ephemeral job dir deleted
    await expect(fs.access(duckdbFactory.getJobDir(jobId1))).rejects.toThrow();

    // Verify DB state: CR APPLIED, dataset_versions v1 PUBLISHED, datasets updated, approvals, audit
    const [crRow1, verRow1, dsRow1, apprRow1, auditRow1] = await Promise.all([
      pool.query<{ status: string; applied_dataset_version_id: string }>(
        `SELECT status, applied_dataset_version_id FROM change_requests WHERE id = $1`,
        [cr1Id],
      ),
      pool.query<{
        version_number: number;
        status: string;
        operation_type: string;
        source_change_request_id: string;
        s3_key: string;
        record_count: number;
      }>(
        `SELECT version_number, status, operation_type, source_change_request_id, s3_key, record_count FROM dataset_versions WHERE id = $1`,
        [v1Id],
      ),
      pool.query<{
        current_version_id: string;
        is_business_key_locked: boolean;
        pending_commit_id: string | null;
      }>(
        `SELECT current_version_id, is_business_key_locked, pending_commit_id FROM datasets WHERE id = $1`,
        [datasetId],
      ),
      pool.query<{ target_type: string; decision: string; actor_id: string }>(
        `SELECT target_type, decision, actor_id FROM approvals WHERE change_request_id = $1`,
        [cr1Id],
      ),
      pool.query<{ action: string }>(
        `SELECT action FROM audit_events WHERE resource_type = 'change_request' AND resource_id = $1 AND action = 'CR_APPROVED_APPLIED'`,
        [cr1Id],
      ),
    ]);

    expect(crRow1.rows[0]).toEqual({
      status: ChangeRequestStatus.APPLIED,
      applied_dataset_version_id: v1Id,
    });
    expect(verRow1.rows[0]).toMatchObject({
      version_number: 1,
      status: DatasetVersionStatus.PUBLISHED,
      operation_type: DatasetVersionOperationType.CR_APPLY,
      source_change_request_id: cr1Id,
      record_count: 3,
    });
    expect(dsRow1.rows[0]).toEqual({
      current_version_id: v1Id,
      is_business_key_locked: true,
      pending_commit_id: null,
    });
    expect(apprRow1.rows[0]).toEqual({
      target_type: ApprovalTargetType.CHANGE_REQUEST,
      decision: ApprovalDecision.APPROVED,
      actor_id: approverUser.id,
    });
    expect(auditRow1.rowCount).toBe(1);

    // Read published v1 Parquet from MinIO with DuckDB & verify exact typed rows
    const v1S3Key = verRow1.rows[0]!.s3_key;
    const v1Rows = await readParquetFromS3(v1S3Key);
    expect(v1Rows).toHaveLength(3);
    expect(v1Rows.map((r) => ({ ...r, qty: Number(r.qty) }))).toEqual([
      { plant_code: 'PLANT_A', asset_code: 'EQ-001', asset_name: 'Pump Alpha', qty: 5, active: true },
      { plant_code: 'PLANT_A', asset_code: 'EQ-002', asset_name: 'Valve Beta', qty: 10, active: true },
      { plant_code: 'PLANT_B', asset_code: 'EQ-003', asset_name: 'Motor Gamma', qty: 20, active: false },
    ]);

    // 2nd Manual CR on v1: UPDATE EQ-001 + DELETE EQ-003 (omitting oldValue) + INSERT EQ-004
    const cr2Res = await request(app.getHttpServer())
      .post('/api/v1/change-requests')
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .send({
        datasetId,
        requestReason: 'Update EQ-001, delete EQ-003, insert EQ-004',
        items: [
          {
            businessKeyValues: { plant_code: 'PLANT_A', asset_code: 'EQ-001' },
            changeType: ChangeItemType.UPDATE,
            fieldName: 'asset_name',
            proposedValue: 'Pump Alpha v2',
          },
          {
            businessKeyValues: { plant_code: 'PLANT_B', asset_code: 'EQ-003' },
            changeType: ChangeItemType.DELETE,
          },
          {
            businessKeyValues: { plant_code: 'PLANT_B', asset_code: 'EQ-004' },
            changeType: ChangeItemType.INSERT,
            proposedValue: {
              plant_code: 'PLANT_B',
              asset_code: 'EQ-004',
              asset_name: 'Sensor Delta',
              qty: 12,
              active: true,
            },
          },
        ],
      })
      .expect(201);
    const cr2Id = cr2Res.body.data.id as string;

    // Verify oldValue auto-hydrated via DuckDbHttpfsService
    const cr2ItemsRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr2Id}/items/query`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .send({})
      .expect(200);
    const cr2Items = cr2ItemsRes.body.data.items as Array<{
      changeType: string;
      oldValue: unknown;
      businessKeyValues: Record<string, unknown>;
    }>;
    const updItem = cr2Items.find((i) => i.changeType === ChangeItemType.UPDATE)!;
    const delItem = cr2Items.find((i) => i.changeType === ChangeItemType.DELETE)!;
    expect(updItem.oldValue).toBe('Pump Alpha');
    expect(delItem.oldValue).toMatchObject({
      plant_code: 'PLANT_B',
      asset_code: 'EQ-003',
      asset_name: 'Motor Gamma',
      qty: 20,
      active: false,
    });

    // Submit & Approve CR2 -> v2 PUBLISHED, v1 SUPERSEDED
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr2Id}/submit`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(200);

    enqueuedJobs.length = 0;
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr2Id}/approve`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .set('Idempotency-Key', `cr2-approve-${randomUUID()}`)
      .send({})
      .expect(202);

    const applyOut2 = await cmWorker.processChangeRequestApply(
      enqueuedJobs[0]!.payload as CrApplyJobPayload,
      { jobId: `cr-apply-2-${testDb.dbName}` },
    );
    expect(applyOut2.fencedOut).toBe(false);
    expect(applyOut2.versionNumber).toBe(2);
    const v2Id = applyOut2.versionId!;

    const [v1StatusRow, v2Row] = await Promise.all([
      pool.query<{ status: string }>(`SELECT status FROM dataset_versions WHERE id = $1`, [v1Id]),
      pool.query<{ status: string; s3_key: string; parent_version_id: string }>(
        `SELECT status, s3_key, parent_version_id FROM dataset_versions WHERE id = $1`,
        [v2Id],
      ),
    ]);
    expect(v1StatusRow.rows[0]?.status).toBe(DatasetVersionStatus.SUPERSEDED);
    expect(v2Row.rows[0]).toMatchObject({
      status: DatasetVersionStatus.PUBLISHED,
      parent_version_id: v1Id,
    });

    // Deleted EQ-003 absent from v2 Parquet, preserved in v1 Parquet (AC-12)
    const v2Rows = await readParquetFromS3(v2Row.rows[0]!.s3_key);
    expect(v2Rows.map((r) => ({ ...r, qty: Number(r.qty) }))).toEqual([
      { plant_code: 'PLANT_A', asset_code: 'EQ-001', asset_name: 'Pump Alpha v2', qty: 5, active: true },
      { plant_code: 'PLANT_A', asset_code: 'EQ-002', asset_name: 'Valve Beta', qty: 10, active: true },
      { plant_code: 'PLANT_B', asset_code: 'EQ-004', asset_name: 'Sensor Delta', qty: 12, active: true },
    ]);
    const v1RowsAfter = await readParquetFromS3(v1S3Key);
    expect(v1RowsAfter.some((r) => r.asset_code === 'EQ-003')).toBe(true);
  });

  it('2. handles Import CR DELETE_CANDIDATE (INDIVIDUAL + BULK), httpfs items/query, EMPTY_CHANGE_REQUEST, REJECTED, and CANCELLED', async () => {
    // Current v2 has EQ-001, EQ-002, EQ-004. Upload FULL_IMPORT with only EQ-001 (unchanged) -> 2 DELETE_CANDIDATEs
    const csv = [
      'plant_code,asset_code,asset_name,qty,active',
      'PLANT_A,EQ-001,Pump Alpha v2,5,true',
    ].join('\n');
    const { recOut } = await uploadValidateAndReconcileCsv(csv, ImportMode.FULL_IMPORT, {
      mode: 'ENTIRE_DATASET',
    });
    expect(recOut.counts).toMatchObject({
      insertCount: 0,
      updateCount: 0,
      unchangedCount: 1,
      deleteCandidateCount: 2,
      conflictCount: 0,
    });
    const importCrId = recOut.changeRequestId!;

    // Submit blocked -> 422 UNRESOLVED_DELETE_CANDIDATES
    const blockedRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/submit`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .expect(422);
    expect(blockedRes.body.error.code).toBe(ErrorCode.UNRESOLVED_DELETE_CANDIDATES);

    // INDIVIDUAL with unknown BK -> 400 VALIDATION_ERROR
    const unknownBkRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/delete-candidates/decide`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .send({
        mode: 'INDIVIDUAL',
        decisions: [
          {
            businessKeyValues: { plant_code: 'PLANT_Z', asset_code: 'NO-SUCH-KEY' },
            decision: DeleteCandidateDecision.KEEP,
          },
        ],
      })
      .expect(400);
    expect(unknownBkRes.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // INDIVIDUAL KEEP on EQ-002 -> 200
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/delete-candidates/decide`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .send({
        mode: 'INDIVIDUAL',
        decisions: [
          {
            businessKeyValues: { plant_code: 'PLANT_A', asset_code: 'EQ-002' },
            decision: DeleteCandidateDecision.KEEP,
            reason: 'Keep EQ-002 explicitly',
          },
        ],
      })
      .expect(200);

    // BULK KEEP preserves individual override on EQ-002
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/delete-candidates/decide`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .send({
        mode: 'BULK',
        decision: DeleteCandidateDecision.KEEP,
      })
      .expect(200);

    // Query items via httpfs: hydrated deleteDecision & deleteDecisionSource
    const q1 = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/items/query`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .send({ changeTypes: [ReconciliationClassification.DELETE_CANDIDATE] })
      .expect(200);
    expect(q1.body.data.sourceType).toBe(ChangeRequestSourceType.IMPORT);
    expect(q1.body.data.items).toHaveLength(2);
    const eq002Item = (q1.body.data.items as Array<Record<string, unknown>>).find(
      (i) => (i.businessKeyValues as Record<string, unknown>).asset_code === 'EQ-002',
    )!;
    const eq004Item = (q1.body.data.items as Array<Record<string, unknown>>).find(
      (i) => (i.businessKeyValues as Record<string, unknown>).asset_code === 'EQ-004',
    )!;
    expect(eq002Item).toMatchObject({
      deleteDecision: DeleteCandidateDecision.KEEP,
      deleteDecisionSource: 'INDIVIDUAL',
    });
    expect(eq004Item).toMatchObject({
      deleteDecision: DeleteCandidateDecision.KEEP,
      deleteDecisionSource: 'BULK',
    });

    // BULK KEEP with clearIndividualOverrides: true clears EQ-002 override -> both BULK
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/delete-candidates/decide`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .send({
        mode: 'BULK',
        decision: DeleteCandidateDecision.KEEP,
        clearIndividualOverrides: true,
      })
      .expect(200);
    const q2 = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/items/query`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .send({})
      .expect(200);
    for (const item of q2.body.data.items as Array<Record<string, unknown>>) {
      expect(item.deleteDecisionSource).toBe('BULK');
    }

    // 100% KEEP with 0 insert/update/conflict -> 422 EMPTY_CHANGE_REQUEST (CONFLICT-16)
    const emptySubmit = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/submit`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .expect(422);
    expect(emptySubmit.body.error.code).toBe(ErrorCode.EMPTY_CHANGE_REQUEST);

    // Switch 1 candidate to CONFIRM_DELETE -> Submit succeeds
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/delete-candidates/decide`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .send({
        mode: 'INDIVIDUAL',
        decisions: [
          {
            businessKeyValues: { plant_code: 'PLANT_B', asset_code: 'EQ-004' },
            decision: DeleteCandidateDecision.CONFIRM_DELETE,
          },
        ],
      })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/submit`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .expect(200);

    // Reject requires non-empty reason
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/reject`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .send({ reason: '' })
      .expect(400);

    const rejectRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${importCrId}/reject`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .send({ reason: 'Do not delete EQ-004 yet' })
      .expect(200);
    expect(rejectRes.body.data.status).toBe(ChangeRequestStatus.REJECTED);

    const rejApproval = await pool.query<{ decision: string; reason: string }>(
      `SELECT decision, reason FROM approvals WHERE change_request_id = $1`,
      [importCrId],
    );
    expect(rejApproval.rows[0]).toEqual({
      decision: ApprovalDecision.REJECTED,
      reason: 'Do not delete EQ-004 yet',
    });

    // Cancel DRAFT CR & SUBMITTED CR -> CANCELLED
    const draftCrId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${requesterUser.token}`)
        .send({ datasetId, requestReason: 'Draft to cancel' })
        .expect(201)
    ).body.data.id as string;
    const cancelDraftRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${draftCrId}/cancel`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(200);
    expect(cancelDraftRes.body.data.status).toBe(ChangeRequestStatus.CANCELLED);

    const subCrId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${requesterUser.token}`)
        .send({
          datasetId,
          requestReason: 'Submitted to cancel',
          items: [
            {
              businessKeyValues: { plant_code: 'PLANT_A', asset_code: 'EQ-001' },
              changeType: ChangeItemType.UPDATE,
              fieldName: 'qty',
              proposedValue: 99,
            },
          ],
        })
        .expect(201)
    ).body.data.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${subCrId}/submit`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(200);
    const cancelSubRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${subCrId}/cancel`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(200);
    expect(cancelSubRes.body.data.status).toBe(ChangeRequestStatus.CANCELLED);
  });

  it('3. enforces Concurrency Lock (409 DATASET_LOCKED), Pha 2 Rollback + pending_artifact_cleanups, Fencing Check, and Zombie Lock Rescue', async () => {
    // CR-A: updates non-existent BK -> fails Pha 2 validation
    const crAId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${requesterUser.token}`)
        .send({
          datasetId,
          requestReason: 'Invalid BK update for rollback test',
          items: [
            {
              businessKeyValues: { plant_code: 'PLANT_Z', asset_code: 'MISSING-BK' },
              changeType: ChangeItemType.UPDATE,
              fieldName: 'asset_name',
              proposedValue: 'Ghost',
            },
          ],
        })
        .expect(201)
    ).body.data.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crAId}/submit`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(200);

    // CR-B: DRAFT CR to test concurrent Submit rejection while dataset is locked
    const crBId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${requesterUser.token}`)
        .send({
          datasetId,
          requestReason: 'Concurrent CR while locked',
          items: [
            {
              businessKeyValues: { plant_code: 'PLANT_A', asset_code: 'EQ-001' },
              changeType: ChangeItemType.UPDATE,
              fieldName: 'qty',
              proposedValue: 55,
            },
          ],
        })
        .expect(201)
    ).body.data.id as string;

    // Approve CR-A -> APPLYING & dataset locked
    enqueuedJobs.length = 0;
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crAId}/approve`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .set('Idempotency-Key', `crA-approve-${randomUUID()}`)
      .send({})
      .expect(202);

    // Concurrent Submit on locked dataset -> 409 DATASET_LOCKED
    const lockedSubmitRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crBId}/submit`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(409);
    expect(lockedSubmitRes.body.error.code).toBe(ErrorCode.DATASET_LOCKED);

    // Pha 2 failure (missing BK) -> UnrecoverableError, lock released, CR rolled back to SUBMITTED, Audit CR_APPLY_ROLLBACK
    await expect(
      cmWorker.processChangeRequestApply(enqueuedJobs[0]!.payload as CrApplyJobPayload, {
        jobId: `cr-apply-fail-bk-${testDb.dbName}`,
      }),
    ).rejects.toThrow(UnrecoverableError);

    const [crAAfter, dsAfterA, auditRollbackA] = await Promise.all([
      pool.query<{ status: string }>(`SELECT status FROM change_requests WHERE id = $1`, [crAId]),
      pool.query<{ pending_commit_id: string | null }>(
        `SELECT pending_commit_id FROM datasets WHERE id = $1`,
        [datasetId],
      ),
      pool.query<{ action: string }>(
        `SELECT action FROM audit_events WHERE resource_type = 'change_request' AND resource_id = $1 AND action = 'CR_APPLY_ROLLBACK'`,
        [crAId],
      ),
    ]);
    expect(crAAfter.rows[0]?.status).toBe(ChangeRequestStatus.SUBMITTED);
    expect(dsAfterA.rows[0]?.pending_commit_id).toBeNull();
    expect(auditRollbackA.rowCount).toBe(1);

    // Cancel CR-A so CR-B can be approved standalone
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crAId}/cancel`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(200);

    // Submit & Approve CR-B -> simulate failure AFTER S3 upload (spy on VersioningFacade.publishVersion)
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crBId}/submit`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(200);

    enqueuedJobs.length = 0;
    const approveB1 = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crBId}/approve`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .set('Idempotency-Key', `crB-approve-1-${randomUUID()}`)
      .send({})
      .expect(202);
    const commitIdB1 = approveB1.body.data.commitId as string;

    const publishSpy = jest
      .spyOn(versioningFacadeWorker, 'publishVersion')
      .mockRejectedValueOnce(new Error('Simulated DB error after S3 upload'));

    await expect(
      cmWorker.processChangeRequestApply(enqueuedJobs[0]!.payload as CrApplyJobPayload, {
        jobId: `cr-apply-fail-post-s3-${testDb.dbName}`,
      }),
    ).rejects.toThrow(UnrecoverableError);
    publishSpy.mockRestore();

    const [cleanupPostS3, crBAfter1, dsAfterB1] = await Promise.all([
      pool.query<{ s3_key: string; reason_type: string }>(
        `SELECT s3_key, reason_type FROM pending_artifact_cleanups WHERE s3_key LIKE $1`,
        [`%commit-${commitIdB1}.parquet`],
      ),
      pool.query<{ status: string }>(`SELECT status FROM change_requests WHERE id = $1`, [crBId]),
      pool.query<{ pending_commit_id: string | null }>(
        `SELECT pending_commit_id FROM datasets WHERE id = $1`,
        [datasetId],
      ),
    ]);
    expect(cleanupPostS3.rowCount).toBe(1);
    expect(cleanupPostS3.rows[0]?.reason_type).toBe(ArtifactCleanupReason.APPLY_FAILED);
    expect(crBAfter1.rows[0]?.status).toBe(ChangeRequestStatus.SUBMITTED);
    expect(dsAfterB1.rows[0]?.pending_commit_id).toBeNull();

    // Fencing Check failure: Approve CR-B again, then replace datasets.pending_commit_id before worker Pha 3
    const versionCountBefore = (
      await pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM dataset_versions WHERE dataset_id = $1`,
        [datasetId],
      )
    ).rows[0]!.cnt;

    enqueuedJobs.length = 0;
    const approveB2 = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crBId}/approve`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .set('Idempotency-Key', `crB-approve-2-${randomUUID()}`)
      .send({})
      .expect(202);
    const commitIdB2 = approveB2.body.data.commitId as string;

    // Simulate lost lease by replacing pending_commit_id
    await pool.query(`UPDATE datasets SET pending_commit_id = $1 WHERE id = $2`, [
      randomUUID(),
      datasetId,
    ]);

    const fenceOut = await cmWorker.processChangeRequestApply(
      enqueuedJobs[0]!.payload as CrApplyJobPayload,
      { jobId: `cr-apply-fence-${testDb.dbName}` },
    );
    expect(fenceOut.fencedOut).toBe(true);

    const [cleanupFence, auditFence, versionCountAfter] = await Promise.all([
      pool.query<{ reason_type: string }>(
        `SELECT reason_type FROM pending_artifact_cleanups WHERE s3_key LIKE $1`,
        [`%commit-${commitIdB2}.parquet`],
      ),
      pool.query<{ action: string }>(
        `SELECT action FROM audit_events WHERE resource_type = 'change_request' AND resource_id = $1 AND action = 'CR_APPLY_FENCING_FAILED'`,
        [crBId],
      ),
      pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM dataset_versions WHERE dataset_id = $1`,
        [datasetId],
      ),
    ]);
    expect(cleanupFence.rowCount).toBe(1);
    expect(cleanupFence.rows[0]?.reason_type).toBe(ArtifactCleanupReason.APPLY_FAILED);
    expect(auditFence.rowCount).toBe(1);
    expect(versionCountAfter.rows[0]?.cnt).toBe(versionCountBefore);

    // Concurrent Approve on another SUBMITTED CR while dataset still locked -> 409 DATASET_LOCKED
    const crCId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${requesterUser.token}`)
        .send({ datasetId, requestReason: 'CR-C for approve lock check' })
        .expect(201)
    ).body.data.id as string;
    await pool.query(`UPDATE change_requests SET status = 'SUBMITTED' WHERE id = $1`, [crCId]);
    const lockedApproveRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crCId}/approve`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .set('Idempotency-Key', `crC-locked-${randomUUID()}`)
      .send({})
      .expect(409);
    expect(lockedApproveRes.body.error.code).toBe(ErrorCode.DATASET_LOCKED);
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crCId}/cancel`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(200);

    // Zombie Lock Rescue: expire lock_expires_at on APPLYING CR-B -> rescueExpiredLocks()
    await pool.query(
      `UPDATE datasets SET lock_expires_at = NOW() - interval '5 minutes' WHERE id = $1`,
      [datasetId],
    );
    const rescueOut = await zombieLockRescue.rescueExpiredLocks();
    expect(rescueOut.rescuedCount).toBe(1);
    expect(rescueOut.rescuedDatasetIds).toContain(datasetId);

    const [dsRescued, crBRescued, auditZombie] = await Promise.all([
      pool.query<{ pending_commit_id: string | null; lock_expires_at: Date | null }>(
        `SELECT pending_commit_id, lock_expires_at FROM datasets WHERE id = $1`,
        [datasetId],
      ),
      pool.query<{ status: string }>(`SELECT status FROM change_requests WHERE id = $1`, [crBId]),
      pool.query<{ system_actor_name: string }>(
        `SELECT system_actor_name FROM audit_events WHERE resource_type = 'change_request' AND resource_id = $1 AND action = 'CR_APPLY_ROLLBACK' AND system_actor_name = 'ZOMBIE_LOCK_RESCUE'`,
        [crBId],
      ),
    ]);
    expect(dsRescued.rows[0]).toEqual({ pending_commit_id: null, lock_expires_at: null });
    expect(crBRescued.rows[0]?.status).toBe(ChangeRequestStatus.SUBMITTED);
    expect(auditZombie.rowCount).toBe(1);

    // Clean up CR-B
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crBId}/cancel`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(200);
  });

  it('4. enforces AntiSelfApprovalPolicy, required Idempotency-Key, 4 Project Roles RBAC, and Cross-Project Anti-IDOR', async () => {
    // Dual-role user (DATA_REQUESTER + APPROVER) creates & submits CR -> self-approve -> 403 SELF_APPROVAL_FORBIDDEN
    const dualCrId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${dualRoleUser.token}`)
        .send({
          datasetId,
          requestReason: 'Dual-role CR for self-approval test',
          items: [
            {
              businessKeyValues: { plant_code: 'PLANT_A', asset_code: 'EQ-001' },
              changeType: ChangeItemType.UPDATE,
              fieldName: 'qty',
              proposedValue: 77,
            },
          ],
        })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${dualCrId}/submit`)
      .set('Authorization', `Bearer ${dualRoleUser.token}`)
      .expect(200);

    const selfApproveRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${dualCrId}/approve`)
      .set('Authorization', `Bearer ${dualRoleUser.token}`)
      .set('Idempotency-Key', `self-appr-${randomUUID()}`)
      .send({})
      .expect(403);
    expect(selfApproveRes.body.error.code).toBe(ErrorCode.SELF_APPROVAL_FORBIDDEN);

    // Approve without Idempotency-Key -> 400 VALIDATION_ERROR
    const missingIdemRes = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${dualCrId}/approve`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .send({})
      .expect(400);
    expect(missingIdemRes.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // 4 Project Roles RBAC checks on dualCrId (SUBMITTED)
    // DATA_REQUESTER -> 403 on approve & reject
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${dualCrId}/approve`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .set('Idempotency-Key', `req-appr-${randomUUID()}`)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${dualCrId}/reject`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .send({ reason: 'Not allowed' })
      .expect(403);

    // PROJECT_ADMIN (without APPROVER) -> 403 on approve & reject
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${dualCrId}/approve`)
      .set('Authorization', `Bearer ${projectAdminUser.token}`)
      .set('Idempotency-Key', `pa-appr-${randomUUID()}`)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${dualCrId}/reject`)
      .set('Authorization', `Bearer ${projectAdminUser.token}`)
      .send({ reason: 'Not allowed' })
      .expect(403);

    // DATA_OPERATOR -> 403 on approve & reject
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${dualCrId}/approve`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .set('Idempotency-Key', `op-appr-${randomUUID()}`)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${dualCrId}/reject`)
      .set('Authorization', `Bearer ${operatorUser.token}`)
      .send({ reason: 'Not allowed' })
      .expect(403);

    // APPROVER -> 403 on create, update, submit, cancel
    await request(app.getHttpServer())
      .post('/api/v1/change-requests')
      .set('Authorization', `Bearer ${approverUser.token}`)
      .send({ datasetId, requestReason: 'Approver cannot create' })
      .expect(403);

    const reqDraftId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${requesterUser.token}`)
        .send({ datasetId, requestReason: 'Requester draft' })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .patch(`/api/v1/change-requests/${reqDraftId}`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .send({ requestReason: 'Approver cannot update' })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${reqDraftId}/submit`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${reqDraftId}/cancel`)
      .set('Authorization', `Bearer ${approverUser.token}`)
      .expect(403);

    // DATA_REQUESTER can update & cancel their own draft (200)
    await request(app.getHttpServer())
      .patch(`/api/v1/change-requests/${reqDraftId}`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .send({ requestReason: 'Requester updated' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${reqDraftId}/cancel`)
      .set('Authorization', `Bearer ${requesterUser.token}`)
      .expect(200);

    // Cross-Project Anti-IDOR: user from Project B gets 403 on GET & POST /change-requests/:crId
    await request(app.getHttpServer())
      .get(`/api/v1/change-requests/${dualCrId}`)
      .set('Authorization', `Bearer ${otherProjectUser.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/change-requests?datasetId=${datasetId}`)
      .set('Authorization', `Bearer ${otherProjectUser.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${dualCrId}/items/query`)
      .set('Authorization', `Bearer ${otherProjectUser.token}`)
      .send({})
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${dualCrId}/approve`)
      .set('Authorization', `Bearer ${otherProjectUser.token}`)
      .set('Idempotency-Key', `idor-appr-${randomUUID()}`)
      .send({})
      .expect(403);
  });
});
