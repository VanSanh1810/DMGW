import { randomUUID } from 'crypto';
import {
  ErrorCode,
  ImportMode,
  RoleCode,
  SchemaFieldDataType,
  SystemConfigKey,
} from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { getEnv } from '../../src/core/config/env';
import { DatabaseService } from '../../src/core/infrastructure/database/database.service';
import { QueueProducerService } from '../../src/core/infrastructure/queue/queue.module';
import { S3Service } from '../../src/core/infrastructure/s3/s3.module';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

describe('Intake API Guards, Idempotency & Project RBAC / Anti-IDOR (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let s3Service: S3Service;
  let pool: Pool;

  let adminToken: string;
  let projATokenAdmin: string;
  let projATokenOp: string;
  let projATokenReq: string;
  let projATokenAppr: string;
  let projBTokenAdmin: string;

  let projectAId: string;
  let datasetNoSchemaId: string;
  let datasetActiveId: string;
  let dataSourceAId: string;
  let validBatchId: string;
  const s3KeysToCleanup: string[] = [];

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    pool = new Pool({ connectionString: testDb.databaseUrl });

    const mockQueueProducer = {
      enqueueDataHeavy: jest.fn(async (_name: string, _payload: unknown, opts?: { jobId?: string }) =>
        String(opts?.jobId ?? 'mock-job'),
      ),
      enqueueTransformExec: jest.fn(async () => 'mock-tx'),
      enqueueMaintenance: jest.fn(async () => 'mock-maint'),
    };

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useFactory({ factory: () => new DatabaseService({ connectionString: testDb.databaseUrl }) })
      .overrideProvider(QueueProducerService)
      .useValue(mockQueueProducer)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    await app.init();

    s3Service = moduleRef.get(S3Service);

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
        .send({ code: 'ORG_IRBAC', name: 'Org Intake RBAC' })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org.id}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [roleId(RoleCode.ORG_ADMIN)] })
      .expect(201);

    const projA = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: org.id, code: 'PROJ_IA', name: 'Project A' })
        .expect(201)
    ).body.data;
    projectAId = projA.id;

    const projB = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: org.id, code: 'PROJ_IB', name: 'Project B' })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectAId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [roleId(RoleCode.PROJECT_ADMIN)] })
      .expect(201);

    const createUserWithProjectRole = async (email: string, pId: string, rCode: RoleCode) => {
      const user = (
        await request(app.getHttpServer())
          .post('/api/v1/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ email, fullName: email, password: 'Password123!' })
          .expect(201)
      ).body.data;

      await request(app.getHttpServer())
        .post(`/api/v1/organizations/${org.id}/members`)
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

    projATokenAdmin = await createUserWithProjectRole('ia_admin@dmgw.local', projectAId, RoleCode.PROJECT_ADMIN);
    projATokenOp = await createUserWithProjectRole('ia_op@dmgw.local', projectAId, RoleCode.DATA_OPERATOR);
    projATokenReq = await createUserWithProjectRole('ia_req@dmgw.local', projectAId, RoleCode.DATA_REQUESTER);
    projATokenAppr = await createUserWithProjectRole('ia_appr@dmgw.local', projectAId, RoleCode.APPROVER);
    projBTokenAdmin = await createUserWithProjectRole('ib_admin@dmgw.local', projB.id, RoleCode.PROJECT_ADMIN);

    dataSourceAId = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId: projectAId, code: 'SRC_IA', name: 'Source A', sourceType: 'CSV_FEED' })
        .expect(201)
    ).body.data.id;

    datasetNoSchemaId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId: projectAId, code: 'DS_NOSCHEMA', name: 'No Schema', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id;

    datasetActiveId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId: projectAId, code: 'DS_ACTIVE', name: 'Active Schema', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id;

    const schema = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetActiveId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'region', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
          ],
          businessKeyColumns: ['code'],
        })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetActiveId}/schemas/${schema.id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // Lower Project A CSV max size to 1 MB so we can test 400 FILE_SIZE_EXCEEDED quickly
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${projectAId}/config`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        configs: [{ configKey: SystemConfigKey.UPLOAD_MAX_CSV_SIZE_MB, configValue: 1 }],
      })
      .expect(200);
  });

  afterAll(async () => {
    const keys = await pool.query<{ raw_file_s3_key: string }>(
      `SELECT raw_file_s3_key FROM data_batches`,
    );
    for (const row of keys.rows) s3KeysToCleanup.push(row.raw_file_s3_key);
    for (const key of s3KeysToCleanup) {
      await s3Service.deleteObject(key).catch(() => undefined);
    }
    await pool.end();
    await app.close();
    await testDb.cleanup();
  });

  it('enforces upload API guards (no active schema, bad ext, size limit, sourceScope, missing Idempotency-Key)', async () => {
    const smallCsv = Buffer.from('code,region\nA1,US\n', 'utf8');

    // Missing Idempotency-Key -> 400 VALIDATION_ERROR
    const noIdem = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetActiveId}/imports`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', smallCsv, 'test.csv')
      .expect(400);
    expect(noIdem.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // Invalid extension .txt -> 400 INVALID_FILE_FORMAT
    const badExt = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetActiveId}/imports`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .set('Idempotency-Key', `ext-${randomUUID()}`)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', smallCsv, 'test.txt')
      .expect(400);
    expect(badExt.body.error.code).toBe(ErrorCode.INVALID_FILE_FORMAT);

    // Dataset with no active schema -> 409 SCHEMA_MISMATCH
    const noSchema = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetNoSchemaId}/imports`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .set('Idempotency-Key', `nosch-${randomUUID()}`)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', smallCsv, 'test.csv')
      .expect(409);
    expect(noSchema.body.error.code).toBe(ErrorCode.SCHEMA_MISMATCH);

    // Non-null sourceScope with DELTA_IMPORT -> 400 VALIDATION_ERROR
    const deltaScope = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetActiveId}/imports`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .set('Idempotency-Key', `delta-${randomUUID()}`)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.DELTA_IMPORT)
      .field('sourceScope', JSON.stringify({ mode: 'ENTIRE_DATASET' }))
      .attach('file', smallCsv, 'test.csv')
      .expect(400);
    expect(deltaScope.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // FILTER field not in schema -> 400 VALIDATION_ERROR
    const badFilter = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetActiveId}/imports`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .set('Idempotency-Key', `badflt-${randomUUID()}`)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .field(
        'sourceScope',
        JSON.stringify({ mode: 'FILTER', conditions: [{ field: 'unknown_col', op: 'EQ', value: 'US' }] }),
      )
      .attach('file', smallCsv, 'test.csv')
      .expect(400);
    expect(badFilter.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // File exceeding ProjectConfig upload.max_csv_size_mb (1 MB) -> 400 FILE_SIZE_EXCEEDED
    const oversizedBuf = Buffer.alloc(1.1 * 1024 * 1024, 'a');
    const tooBig = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetActiveId}/imports`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .set('Idempotency-Key', `big-${randomUUID()}`)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', oversizedBuf, 'big.csv')
      .expect(400);
    expect(tooBig.body.error.code).toBe(ErrorCode.FILE_SIZE_EXCEEDED);

    // Valid FULL_IMPORT with FILTER scope -> 202
    const okFilter = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetActiveId}/imports`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .set('Idempotency-Key', `okflt-${randomUUID()}`)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .field(
        'sourceScope',
        JSON.stringify({ mode: 'FILTER', conditions: [{ field: 'region', op: 'EQ', value: 'US' }] }),
      )
      .attach('file', smallCsv, 'filtered.csv')
      .expect(202);
    validBatchId = okFilter.body.data.resourceId;
  });

  it('replays identical Idempotency-Key and rejects modified payload with 409 IDEMPOTENCY_PAYLOAD_MISMATCH', async () => {
    const idemKey = `idem-${randomUUID()}`;
    const csv1 = Buffer.from('code,region\nID1,EU\n', 'utf8');
    const csv2 = Buffer.from('code,region\nID2,APAC\n', 'utf8');

    const first = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetActiveId}/imports`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .set('Idempotency-Key', idemKey)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', csv1, 'idem.csv')
      .expect(202);

    const replay = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetActiveId}/imports`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .set('Idempotency-Key', idemKey)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', csv1, 'idem.csv')
      .expect(202);

    expect(replay.body.data.resourceId).toBe(first.body.data.resourceId);

    const mismatch = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetActiveId}/imports`)
      .set('Authorization', `Bearer ${projATokenAdmin}`)
      .set('Idempotency-Key', idemKey)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', csv2, 'idem.csv')
      .expect(409);

    expect(mismatch.body.error.code).toBe(ErrorCode.IDEMPOTENCY_PAYLOAD_MISMATCH);
  });

  it('enforces 4 Project roles RBAC and cross-project anti-IDOR on all intake endpoints', async () => {
    const csv = Buffer.from('code,region\nRB1,US\n', 'utf8');

    // DATA_OPERATOR can upload (202)
    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetActiveId}/imports`)
      .set('Authorization', `Bearer ${projATokenOp}`)
      .set('Idempotency-Key', `op-${randomUUID()}`)
      .field('dataSourceId', dataSourceAId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', csv, 'op.csv')
      .expect(202);

    // DATA_REQUESTER & APPROVER cannot upload (403)
    for (const token of [projATokenReq, projATokenAppr]) {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetActiveId}/imports`)
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', `deny-${randomUUID()}`)
        .field('dataSourceId', dataSourceAId)
        .field('importMode', ImportMode.FULL_IMPORT)
        .attach('file', csv, 'deny.csv')
        .expect(403);
      expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
    }

    // PROJECT_ADMIN, DATA_OPERATOR, APPROVER can read imports & profiling; DATA_REQUESTER gets 403
    for (const token of [projATokenAdmin, projATokenOp, projATokenAppr]) {
      await request(app.getHttpServer())
        .get(`/api/v1/datasets/${datasetActiveId}/imports`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/imports/${validBatchId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/imports/${validBatchId}/profiling`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    }

    await request(app.getHttpServer())
      .get(`/api/v1/imports/${validBatchId}`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/imports/${validBatchId}/profiling`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/imports/${validBatchId}/error-report`)
      .set('Authorization', `Bearer ${projATokenReq}`)
      .expect(403);

    // Anti-IDOR: Project B admin gets 403 on Project A batch endpoints
    await request(app.getHttpServer())
      .get(`/api/v1/imports/${validBatchId}`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/imports/${validBatchId}/profiling`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/imports/${validBatchId}/error-report`)
      .set('Authorization', `Bearer ${projBTokenAdmin}`)
      .expect(403);
  });
});
