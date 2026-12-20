import { randomUUID } from 'crypto';
import {
  ChangeItemType,
  type CrApplyJobPayload,
  type CsApplyJobPayload,
  type CsValidateJobPayload,
  DatasetVersionOperationType,
  DatasetVersionStatus,
  ErrorCode,
  RoleCode,
  SchemaFieldDataType,
} from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { getEnv } from '../../src/core/config/env';
import { DatabaseService } from '../../src/core/infrastructure/database/database.service';
import { QueueProducerService } from '../../src/core/infrastructure/queue/queue.module';
import { S3Service } from '../../src/core/infrastructure/s3/s3.module';
import { ChangeManagementWorkerService } from '../../src/modules/change-management/services/change-management-worker.service';
import { VersioningFacade } from '../../src/modules/versioning/facades/versioning.facade';
import { WorkerAppModule } from '../../src/worker.module';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

type TestUser = { id: string; email: string; fullName: string; token: string };

describe('Dataset Versioning, Provenance, DuckDB Data Viewer & RBAC (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let cmWorker: ChangeManagementWorkerService;
  let versioningFacade: VersioningFacade;
  let workerDbService: DatabaseService;
  let s3Service: S3Service;
  let pool: Pool;

  let adminToken: string;
  let orgId: string;
  let projectAId: string;
  let projectBId: string;
  let datasetId: string;
  let activeSchemaId: string;
  let rolesByCode: Map<string, string>;

  let projAAdmin: TestUser;
  let projAOperator: TestUser;
  let projARequester: TestUser;
  let projAApprover: TestUser;
  let projBAdmin: TestUser;

  let cr1Id: string;
  let cr2Id: string;
  let cs2Id: string;
  let v1Id: string;
  let v2Id: string;
  let v3Id: string;

  const s3KeysToCleanup: string[] = [];
  const enqueuedJobs: Array<{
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

  async function createAndSubmitManualCr(
    reason: string,
    items: Array<Record<string, unknown>>,
  ): Promise<string> {
    const crId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${projARequester.token}`)
        .send({ datasetId, requestReason: reason })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crId}/items`)
      .set('Authorization', `Bearer ${projARequester.token}`)
      .send({ items })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${crId}/submit`)
      .set('Authorization', `Bearer ${projARequester.token}`)
      .expect(200);

    return crId;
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

    cmWorker = workerModuleRef.get(ChangeManagementWorkerService);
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
        .send({ code: 'ORG_VER_VIEW', name: 'Versioning Org' })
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
        .send({ organizationId: orgId, code: 'PROJ_VER_A', name: 'Versioning Project A' })
        .expect(201)
    ).body.data.id as string;

    projectBId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_VER_B', name: 'Versioning Project B' })
        .expect(201)
    ).body.data.id as string;

    projAAdmin = await createProjectUser(
      'ver-admin-a@dmgw.local',
      'Project A Admin',
      projectAId,
      [RoleCode.PROJECT_ADMIN],
    );
    projAOperator = await createProjectUser(
      'ver-op-a@dmgw.local',
      'Project A Operator',
      projectAId,
      [RoleCode.DATA_OPERATOR],
    );
    projARequester = await createProjectUser(
      'ver-req-a@dmgw.local',
      'Project A Requester',
      projectAId,
      [RoleCode.DATA_REQUESTER],
    );
    projAApprover = await createProjectUser(
      'ver-appr-a@dmgw.local',
      'Project A Approver',
      projectAId,
      [RoleCode.APPROVER],
    );
    projBAdmin = await createProjectUser(
      'ver-admin-b@dmgw.local',
      'Project B Admin',
      projectBId,
      [RoleCode.PROJECT_ADMIN],
    );

    // Create Dataset in Project A with Active Schema covering all 7 SchemaFieldDataTypes
    datasetId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${projAAdmin.token}`)
        .set('Idempotency-Key', `ds-${randomUUID()}`)
        .send({
          projectId: projectAId,
          code: 'TYPED_ASSETS',
          name: 'Typed Assets Dataset',
          domainType: 'MASTER',
        })
        .expect(201)
    ).body.data.id as string;

    activeSchemaId = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${projAAdmin.token}`)
        .send({
          businessKeyColumns: ['code'],
          fieldsDefinition: [
            { name: 'code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'label', dataType: SchemaFieldDataType.STRING, nullable: true, required: false },
            { name: 'qty', dataType: SchemaFieldDataType.INTEGER, nullable: true, required: false },
            { name: 'amount', dataType: SchemaFieldDataType.DECIMAL, nullable: true, required: false },
            { name: 'is_active', dataType: SchemaFieldDataType.BOOLEAN, nullable: true, required: false },
            { name: 'effective_date', dataType: SchemaFieldDataType.DATE, nullable: true, required: false },
            { name: 'updated_ts', dataType: SchemaFieldDataType.TIMESTAMP, nullable: true, required: false },
            { name: 'meta_json', dataType: SchemaFieldDataType.JSON, nullable: true, required: false },
          ],
        })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${activeSchemaId}/activate`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);

    // 1. Produce v1 via CR_APPLY (3 rows: 2 fully typed + 1 row with nulls for nullable columns)
    cr1Id = await createAndSubmitManualCr('Seed v1 typed rows', [
      {
        businessKeyValues: { code: 'ASSET-001' },
        changeType: ChangeItemType.INSERT,
        proposedValue: {
          code: 'ASSET-001',
          label: 'Alpha Turbine',
          qty: 10,
          amount: 125.5,
          is_active: true,
          effective_date: '2026-01-15',
          updated_ts: '2026-01-15T10:30:00Z',
          meta_json: { tier: 'gold', tags: ['core'] },
        },
      },
      {
        businessKeyValues: { code: 'ASSET-002' },
        changeType: ChangeItemType.INSERT,
        proposedValue: {
          code: 'ASSET-002',
          label: 'Beta Compressor',
          qty: 25,
          amount: 350.75,
          is_active: false,
          effective_date: '2026-02-20',
          updated_ts: '2026-02-20T14:45:00Z',
          meta_json: { tier: 'silver', activeCount: 2 },
        },
      },
      {
        businessKeyValues: { code: 'ASSET-003' },
        changeType: ChangeItemType.INSERT,
        proposedValue: {
          code: 'ASSET-003',
          label: null,
          qty: null,
          amount: null,
          is_active: null,
          effective_date: null,
          updated_ts: null,
          meta_json: null,
        },
      },
    ]);

    enqueuedJobs.length = 0;
    const approveCr1 = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr1Id}/approve`)
      .set('Authorization', `Bearer ${projAApprover.token}`)
      .set('Idempotency-Key', `appr-cr1-${randomUUID()}`)
      .send({ reason: 'Approve v1' })
      .expect(202);

    const cr1Out = await cmWorker.processChangeRequestApply(
      enqueuedJobs[0]!.payload as CrApplyJobPayload,
      { jobId: `${approveCr1.body.data.jobId as string}-${testDb.dbName}` },
    );
    expect(cr1Out.fencedOut).toBe(false);
    expect(cr1Out.versionNumber).toBe(1);
    v1Id = cr1Out.versionId!;

    // 2. Produce v2 via CS_APPLY (updates ASSET-002 and inserts ASSET-004) -> v1 becomes SUPERSEDED
    cr2Id = await createAndSubmitManualCr('Bundle v2 changes via CS', [
      {
        businessKeyValues: { code: 'ASSET-002' },
        changeType: ChangeItemType.UPDATE,
        fieldName: 'label',
        proposedValue: 'Beta Compressor v2',
      },
      {
        businessKeyValues: { code: 'ASSET-004' },
        changeType: ChangeItemType.INSERT,
        proposedValue: {
          code: 'ASSET-004',
          label: 'Delta Generator',
          qty: 40,
          amount: 999.25,
          is_active: true,
          effective_date: '2026-03-10',
          updated_ts: '2026-03-10T08:00:00Z',
          meta_json: { tier: 'platinum' },
        },
      },
    ]);

    cs2Id = (
      await request(app.getHttpServer())
        .post('/api/v1/change-sets')
        .set('Authorization', `Bearer ${projAOperator.token}`)
        .send({ datasetId, changeRequestIds: [cr2Id] })
        .expect(201)
    ).body.data.id as string;

    enqueuedJobs.length = 0;
    const valRes = await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${cs2Id}/validate`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(202);
    await cmWorker.processChangeSetValidation(
      enqueuedJobs[0]!.payload as CsValidateJobPayload,
      {
        jobId: `${valRes.body.data.jobId as string}-${testDb.dbName}`,
        attemptsMade: 0,
        maxAttempts: 3,
      },
    );

    enqueuedJobs.length = 0;
    const approveCs2 = await request(app.getHttpServer())
      .post(`/api/v1/change-sets/${cs2Id}/approve`)
      .set('Authorization', `Bearer ${projAApprover.token}`)
      .set('Idempotency-Key', `appr-cs2-${randomUUID()}`)
      .send({ reason: 'Approve v2 CS' })
      .expect(202);

    const cs2Out = await cmWorker.processChangeSetApply(
      enqueuedJobs[0]!.payload as CsApplyJobPayload,
      { jobId: `${approveCs2.body.data.jobId as string}-${testDb.dbName}` },
    );
    expect(cs2Out.fencedOut).toBe(false);
    expect(cs2Out.versionNumber).toBe(2);
    v2Id = cs2Out.versionId!;

    // Mark v1 outdated via VersioningFacade.markVersionsOutdated
    const marked = await workerDbService.withTransaction((tx) =>
      versioningFacade.markVersionsOutdated([v1Id], tx),
    );
    expect(marked).toBe(1);

    // 3. Produce 0-row v3 via CR_APPLY deleting all 4 rows -> v2 becomes SUPERSEDED, v3 is PUBLISHED (recordCount = 0)
    const cr3Id = await createAndSubmitManualCr('Delete all rows for 0-row v3', [
      { businessKeyValues: { code: 'ASSET-001' }, changeType: ChangeItemType.DELETE },
      { businessKeyValues: { code: 'ASSET-002' }, changeType: ChangeItemType.DELETE },
      { businessKeyValues: { code: 'ASSET-003' }, changeType: ChangeItemType.DELETE },
      { businessKeyValues: { code: 'ASSET-004' }, changeType: ChangeItemType.DELETE },
    ]);

    enqueuedJobs.length = 0;
    const approveCr3 = await request(app.getHttpServer())
      .post(`/api/v1/change-requests/${cr3Id}/approve`)
      .set('Authorization', `Bearer ${projAApprover.token}`)
      .set('Idempotency-Key', `appr-cr3-${randomUUID()}`)
      .send({ reason: 'Approve 0-row v3' })
      .expect(202);

    const cr3Out = await cmWorker.processChangeRequestApply(
      enqueuedJobs[0]!.payload as CrApplyJobPayload,
      { jobId: `${approveCr3.body.data.jobId as string}-${testDb.dbName}` },
    );
    expect(cr3Out.fencedOut).toBe(false);
    expect(cr3Out.versionNumber).toBe(3);
    v3Id = cr3Out.versionId!;
  }, 60_000);

  afterAll(async () => {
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

  it('1. lists dataset versions with DESC ordering, status/operationType/isOutdated filters, hydration, pagination ceiling, and no s3Key leak', async () => {
    // Default list: versionNumber DESC -> [3, 2, 1]
    const allRes = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${datasetId}/versions`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);

    const items = allRes.body.data as Array<Record<string, unknown>>;
    expect(items.map((v) => v.versionNumber)).toEqual([3, 2, 1]);
    expect(allRes.body.meta).toMatchObject({ page: 1, total: 3 });

    for (const v of items) {
      expect(v).not.toHaveProperty('s3Key');
      expect(v.schemaVersionNumber).toBe(1);
      expect(typeof v.createdByName).toBe('string');
    }

    // status filter
    const pubRes = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${datasetId}/versions?status=${DatasetVersionStatus.PUBLISHED}`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);
    expect((pubRes.body.data as Array<{ id: string }>).map((v) => v.id)).toEqual([v3Id]);

    const supRes = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${datasetId}/versions?status=${DatasetVersionStatus.SUPERSEDED}`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);
    expect((supRes.body.data as Array<{ id: string }>).map((v) => v.id)).toEqual([v2Id, v1Id]);

    // operationType filter
    const csRes = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${datasetId}/versions?operationType=${DatasetVersionOperationType.CS_APPLY}`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);
    expect((csRes.body.data as Array<{ id: string }>).map((v) => v.id)).toEqual([v2Id]);

    const crRes = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${datasetId}/versions?operationType=${DatasetVersionOperationType.CR_APPLY}`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);
    expect((crRes.body.data as Array<{ id: string }>).map((v) => v.id)).toEqual([v3Id, v1Id]);

    // isOutdated filter
    const outdatedRes = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${datasetId}/versions?isOutdated=true`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);
    expect(outdatedRes.body.data).toHaveLength(1);
    expect(outdatedRes.body.data[0]).toMatchObject({ id: v1Id, isOutdated: true });
    expect(outdatedRes.body.data[0].outdatedAt).not.toBeNull();

    const freshRes = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${datasetId}/versions?isOutdated=false`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);
    expect((freshRes.body.data as Array<{ id: string }>).map((v) => v.id)).toEqual([v3Id, v2Id]);

    // pagination.max_limit ceiling (default max_limit = 100)
    const badLimit = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${datasetId}/versions?limit=101`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(400);
    expect(badLimit.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);
  });

  it('2. returns hydrated version detail and changes for CR_APPLY (v1) and CS_APPLY (v2) with provenance', async () => {
    // v1 detail & changes (CR_APPLY)
    const v1Detail = await request(app.getHttpServer())
      .get(`/api/v1/versions/${v1Id}`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);

    expect(v1Detail.body.data).not.toHaveProperty('s3Key');
    expect(v1Detail.body.data).toMatchObject({
      id: v1Id,
      versionNumber: 1,
      parentVersion: null,
      isOutdated: true,
      operationType: DatasetVersionOperationType.CR_APPLY,
      recordCount: 3,
    });
    expect(v1Detail.body.data.schemaVersion.fieldsDefinition).toHaveLength(8);
    expect(v1Detail.body.data.provenance).toMatchObject({
      operationType: DatasetVersionOperationType.CR_APPLY,
      changeSet: null,
      execution: null,
      changeRequest: {
        id: cr1Id,
        requesterId: projARequester.id,
        requesterName: projARequester.fullName,
        itemsQueryEndpoint: `/api/v1/change-requests/${cr1Id}/items/query`,
      },
    });

    const v1Changes = await request(app.getHttpServer())
      .get(`/api/v1/versions/${v1Id}/changes`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);
    expect(v1Changes.body.data).toMatchObject({
      versionId: v1Id,
      parentVersionId: null,
      parentVersion: null,
      schemaChangedFromParent: false,
      operationType: DatasetVersionOperationType.CR_APPLY,
    });
    expect(v1Changes.body.data.changeSummary).toBeTruthy();

    // v2 detail & changes (CS_APPLY)
    const v2Detail = await request(app.getHttpServer())
      .get(`/api/v1/versions/${v2Id}`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);

    expect(v2Detail.body.data).not.toHaveProperty('s3Key');
    expect(v2Detail.body.data.parentVersion).toMatchObject({ id: v1Id, versionNumber: 1 });
    expect(v2Detail.body.data.provenance).toMatchObject({
      operationType: DatasetVersionOperationType.CS_APPLY,
      changeRequest: null,
      execution: null,
      changeSet: {
        id: cs2Id,
        createdBy: projAOperator.id,
        createdByName: projAOperator.fullName,
      },
    });
    expect(v2Detail.body.data.provenance.changeSet.appliedChangeRequests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: cr2Id,
          requesterId: projARequester.id,
          itemsQueryEndpoint: `/api/v1/change-requests/${cr2Id}/items/query`,
        }),
      ]),
    );

    const v2Changes = await request(app.getHttpServer())
      .get(`/api/v1/versions/${v2Id}/changes`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);
    expect(v2Changes.body.data).toMatchObject({
      versionId: v2Id,
      parentVersionId: v1Id,
      schemaChangedFromParent: false,
      operationType: DatasetVersionOperationType.CS_APPLY,
    });
    expect(v2Changes.body.data.parentVersion).toMatchObject({ id: v1Id, versionNumber: 1 });
    expect(v2Changes.body.data.provenance.changeSet.appliedChangeRequests).toHaveLength(1);
  });

  it('3. queries live MinIO Parquet via DuckDB httpfs: all 7 types, projection, all 8 filter ops, BK search, sort, pagination ceiling, and 0-row Parquet', async () => {
    // Default query on v2: all 4 rows, default BK ASC, all 7 data types serialized cleanly
    const defaultRes = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({})
      .expect(200);

    expect(defaultRes.body.meta).toMatchObject({ page: 1, total: 4 });
    const rows = defaultRes.body.data.rows as Array<Record<string, unknown>>;
    expect(rows.map((r) => r.code)).toEqual(['ASSET-001', 'ASSET-002', 'ASSET-003', 'ASSET-004']);

    // Verify all 7 data types on ASSET-001
    const row1 = rows[0]!;
    expect(row1.code).toBe('ASSET-001'); // STRING
    expect(row1.label).toBe('Alpha Turbine'); // STRING
    expect(row1.qty).toBe(10); // INTEGER
    expect(row1.amount).toBe(125.5); // DECIMAL
    expect(row1.is_active).toBe(true); // BOOLEAN
    expect(String(row1.effective_date)).toContain('2026-01-15'); // DATE
    expect(String(row1.updated_ts)).toContain('2026-01-15'); // TIMESTAMP
    expect(row1.meta_json).toEqual({ tier: 'gold', tags: ['core'] }); // JSON

    // Column projection
    const projRes = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ columns: ['code', 'qty', 'is_active'] })
      .expect(200);
    expect(projRes.body.data.columns).toEqual(['code', 'qty', 'is_active']);
    expect(Object.keys(projRes.body.data.rows[0] as Record<string, unknown>)).toEqual([
      'code',
      'qty',
      'is_active',
    ]);

    // Filter ops: EQ, NEQ, IN, CONTAINS, GTE, LTE, IS_NULL, IS_NOT_NULL
    const eqRes = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ filters: [{ field: 'is_active', op: 'EQ', value: true }] })
      .expect(200);
    expect((eqRes.body.data.rows as Array<{ code: string }>).map((r) => r.code)).toEqual([
      'ASSET-001',
      'ASSET-004',
    ]);

    const neqRes = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ filters: [{ field: 'code', op: 'NEQ', value: 'ASSET-001' }] })
      .expect(200);
    expect((neqRes.body.data.rows as Array<{ code: string }>).map((r) => r.code)).toEqual([
      'ASSET-002',
      'ASSET-003',
      'ASSET-004',
    ]);

    const inRes = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ filters: [{ field: 'qty', op: 'IN', value: [10, 40] }] })
      .expect(200);
    expect((inRes.body.data.rows as Array<{ code: string }>).map((r) => r.code)).toEqual([
      'ASSET-001',
      'ASSET-004',
    ]);

    const containsRes = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ filters: [{ field: 'label', op: 'CONTAINS', value: 'compressor' }] })
      .expect(200);
    expect((containsRes.body.data.rows as Array<{ code: string }>).map((r) => r.code)).toEqual([
      'ASSET-002',
    ]);

    const rangeRes = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({
        filters: [
          { field: 'amount', op: 'GTE', value: 125.5 },
          { field: 'amount', op: 'LTE', value: 400 },
        ],
      })
      .expect(200);
    expect((rangeRes.body.data.rows as Array<{ code: string }>).map((r) => r.code)).toEqual([
      'ASSET-001',
      'ASSET-002',
    ]);

    const isNullRes = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ filters: [{ field: 'label', op: 'IS_NULL' }] })
      .expect(200);
    expect((isNullRes.body.data.rows as Array<{ code: string }>).map((r) => r.code)).toEqual([
      'ASSET-003',
    ]);

    const isNotNullRes = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ filters: [{ field: 'label', op: 'IS_NOT_NULL' }] })
      .expect(200);
    expect((isNotNullRes.body.data.rows as Array<{ code: string }>).map((r) => r.code)).toEqual([
      'ASSET-001',
      'ASSET-002',
      'ASSET-004',
    ]);

    // BK search (ILIKE)
    const searchRes = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ search: 'asset-004' })
      .expect(200);
    expect((searchRes.body.data.rows as Array<{ code: string }>).map((r) => r.code)).toEqual([
      'ASSET-004',
    ]);

    // Explicit sort DESC + ASC
    const sortDesc = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ sort: [{ field: 'code', direction: 'DESC' }] })
      .expect(200);
    expect((sortDesc.body.data.rows as Array<{ code: string }>).map((r) => r.code)).toEqual([
      'ASSET-004',
      'ASSET-003',
      'ASSET-002',
      'ASSET-001',
    ]);

    // Pagination ceiling (pagination.data_max_limit = 200)
    const overLimit = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ limit: 201 })
      .expect(400);
    expect(overLimit.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // 0-row Parquet (v3) returns empty rows + meta.total === 0, and still rejects invalid columns
    const emptyRes = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v3Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ columns: ['code', 'label'] })
      .expect(200);
    expect(emptyRes.body.data).toMatchObject({
      versionId: v3Id,
      columns: ['code', 'label'],
      rows: [],
    });
    expect(emptyRes.body.meta).toMatchObject({ total: 0, totalPages: 0 });

    const emptyBadCol = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v3Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ columns: ['nonexistent_col'] })
      .expect(400);
    expect(emptyBadCol.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);
  });

  it('4. enforces SQL injection and column/operator allowlist guards on rows/query', async () => {
    const sqliPayload = "' OR 1=1; DROP TABLE x; --";

    // Unknown column in columns / filters / sort -> 400
    for (const body of [
      { columns: ['unknown_col'] },
      { filters: [{ field: 'unknown_col', op: 'EQ', value: 'x' }] },
      { sort: [{ field: 'unknown_col', direction: 'ASC' }] },
      { sort: [{ field: 'meta_json', direction: 'ASC' }] },
      { filters: [{ field: 'is_active', op: 'GTE', value: true }] },
    ]) {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/versions/${v2Id}/rows/query`)
        .set('Authorization', `Bearer ${projAAdmin.token}`)
        .send(body)
        .expect(400);
      expect(res.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);
    }

    // SQL injection payload in filter value and search treated strictly as literal (0 rows, 200 OK)
    const sqliFilter = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ filters: [{ field: 'label', op: 'EQ', value: sqliPayload }] })
      .expect(200);
    expect(sqliFilter.body.data.rows).toEqual([]);
    expect(sqliFilter.body.meta.total).toBe(0);

    const sqliSearch = await request(app.getHttpServer())
      .post(`/api/v1/versions/${v2Id}/rows/query`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .send({ search: sqliPayload })
      .expect(200);
    expect(sqliSearch.body.data.rows).toEqual([]);
    expect(sqliSearch.body.meta.total).toBe(0);
  });

  it('5. enforces RBAC (all 4 Project A roles -> 200) and Cross-Project Anti-IDOR (Project B Admin -> 403)', async () => {
    for (const user of [projAAdmin, projAOperator, projARequester, projAApprover]) {
      await request(app.getHttpServer())
        .get(`/api/v1/datasets/${datasetId}/versions`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      await request(app.getHttpServer())
        .get(`/api/v1/versions/${v2Id}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      await request(app.getHttpServer())
        .get(`/api/v1/versions/${v2Id}/changes`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      await request(app.getHttpServer())
        .post(`/api/v1/versions/${v2Id}/rows/query`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ limit: 5 })
        .expect(200);
    }

    // Project B PROJECT_ADMIN -> 403 FORBIDDEN on all 4 endpoints
    for (const reqPromise of [
      request(app.getHttpServer())
        .get(`/api/v1/datasets/${datasetId}/versions`)
        .set('Authorization', `Bearer ${projBAdmin.token}`),
      request(app.getHttpServer())
        .get(`/api/v1/versions/${v2Id}`)
        .set('Authorization', `Bearer ${projBAdmin.token}`),
      request(app.getHttpServer())
        .get(`/api/v1/versions/${v2Id}/changes`)
        .set('Authorization', `Bearer ${projBAdmin.token}`),
      request(app.getHttpServer())
        .post(`/api/v1/versions/${v2Id}/rows/query`)
        .set('Authorization', `Bearer ${projBAdmin.token}`)
        .send({ limit: 5 }),
    ]) {
      const res = await reqPromise.expect(403);
      expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
    }
  });
});
