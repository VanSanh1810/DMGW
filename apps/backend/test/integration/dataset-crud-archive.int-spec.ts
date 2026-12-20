import { DataSourceStatus, DatasetStatus, ErrorCode, RoleCode, SchemaFieldDataType } from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import request from 'supertest';
import { getEnv } from '../../src/core/config/env';
import {
  createIsolatedTestDb,
  createTestApiApp,
  type IsolatedTestDb,
} from './test-db.helper';

describe('Dataset & DataSource CRUD, Archive & Partial Unique Index (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let pool: Pool;
  let adminToken: string;
  let projectId: string;

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    app = await createTestApiApp(testDb.databaseUrl);
    pool = new Pool({ connectionString: testDb.databaseUrl });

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
    const orgAdminRoleId = roles.find((r) => r.code === RoleCode.ORG_ADMIN)!.id;
    const projectAdminRoleId = roles.find((r) => r.code === RoleCode.PROJECT_ADMIN)!.id;

    const org = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ORG_CRUD', name: 'Org CRUD' })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org.id}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [orgAdminRoleId] })
      .expect(201);

    const project = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: org.id, code: 'PROJ_CRUD', name: 'Project CRUD' })
        .expect(201)
    ).body.data;
    projectId = project.id;

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [projectAdminRoleId] })
      .expect(201);
  });

  afterAll(async () => {
    await pool.end();
    await app.close();
    await testDb.cleanup();
  });

  it('enforces Dataset CRUD, partial unique index on archive/reactivate, and hydrates VersioningFacade fields', async () => {
    // Create Dataset 1
    const ds1 = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId,
          code: 'ASSET_MASTER',
          name: 'Asset Master',
          domainType: 'MASTER',
          description: 'Initial description',
        })
        .expect(201)
    ).body.data;
    expect(ds1.code).toBe('ASSET_MASTER');
    expect(ds1.status).toBe(DatasetStatus.ACTIVE);
    expect(ds1.activeSchemaVersion).toBeNull();
    expect(ds1.currentVersion).toBeNull();
    expect(ds1.isBusinessKeyLocked).toBe(false);
    expect(ds1.isOutdated).toBe(false);

    // Duplicate active code -> 409 DUPLICATE_RESOURCE_CODE
    const dupRes = await request(app.getHttpServer())
      .post('/api/v1/datasets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        projectId,
        code: 'ASSET_MASTER',
        name: 'Asset Master Dup',
        domainType: 'MASTER',
      })
      .expect(409);
    expect(dupRes.body.error.code).toBe(ErrorCode.DUPLICATE_RESOURCE_CODE);

    // Archive Dataset 1
    const archived = (
      await request(app.getHttpServer())
        .patch(`/api/v1/datasets/${ds1.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: DatasetStatus.ARCHIVED, name: 'Asset Master Old' })
        .expect(200)
    ).body.data;
    expect(archived.status).toBe(DatasetStatus.ARCHIVED);

    // Reuse exact same code while ds1 is ARCHIVED -> succeeds via Partial Unique Index
    const ds2 = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId,
          code: 'ASSET_MASTER',
          name: 'Asset Master v2',
          domainType: 'MASTER',
        })
        .expect(201)
    ).body.data;
    expect(ds2.id).not.toBe(ds1.id);

    // Reactivating archived ds1 while ds2 is ACTIVE -> 409 DUPLICATE_RESOURCE_CODE
    const reactivateRes = await request(app.getHttpServer())
      .patch(`/api/v1/datasets/${ds1.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: DatasetStatus.ACTIVE })
      .expect(409);
    expect(reactivateRes.body.error.code).toBe(ErrorCode.DUPLICATE_RESOURCE_CODE);

    // Create & activate schema on ds2, then seed a dataset_versions row with is_outdated = true
    const schema = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${ds2.id}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'asset_id', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
          ],
          businessKeyColumns: ['asset_id'],
        })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds2.id}/schemas/${schema.id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // Seed dataset_versions row (requires non-null source_change_request_id for CR_APPLY provenance check)
    const crRes = await pool.query<{ id: string }>(
      `INSERT INTO change_requests (dataset_id, schema_version_id, source_type, requester_id, request_reason, status)
       VALUES ($1, $2, 'MANUAL', $3, 'Seed CR for version test', 'APPLIED')
       RETURNING id`,
      [ds2.id, schema.id, testDb.bootstrapAdminId],
    );
    const dvRes = await pool.query<{ id: string }>(
      `INSERT INTO dataset_versions (
         dataset_id, version_number, schema_version_id, operation_type,
         source_change_request_id, s3_key, content_hash, record_count, status, is_outdated, created_by
       )
       VALUES ($1, 1, $2, 'CR_APPLY', $3, 'datasets/test/v1.parquet', $4, 10, 'PUBLISHED', TRUE, $5)
       RETURNING id`,
      [ds2.id, schema.id, crRes.rows[0]!.id, 'a'.repeat(64), testDb.bootstrapAdminId],
    );
    await pool.query(
      `UPDATE datasets SET current_version_id = $1, is_business_key_locked = TRUE WHERE id = $2`,
      [dvRes.rows[0]!.id, ds2.id],
    );

    const getRes = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${ds2.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(getRes.body.data.activeSchemaVersion.id).toBe(schema.id);
    expect(getRes.body.data.currentVersion.id).toBe(dvRes.rows[0]!.id);
    expect(getRes.body.data.currentVersion.versionNumber).toBe(1);
    expect(getRes.body.data.isBusinessKeyLocked).toBe(true);
    expect(getRes.body.data.isOutdated).toBe(true);

    const listRes = await request(app.getHttpServer())
      .get(`/api/v1/datasets?projectId=${projectId}&status=ACTIVE`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const listedDs2 = (listRes.body.data as Array<{ id: string; isOutdated: boolean; isBusinessKeyLocked: boolean }>).find(
      (d) => d.id === ds2.id,
    );
    expect(listedDs2).toBeDefined();
    expect(listedDs2!.isOutdated).toBe(true);
    expect(listedDs2!.isBusinessKeyLocked).toBe(true);
  });

  it('enforces DataSource CRUD and partial unique index on archive/reactivate', async () => {
    const src1 = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId,
          code: 'SAP_ERP',
          name: 'SAP ERP',
          sourceType: 'ERP',
        })
        .expect(201)
    ).body.data;
    expect(src1.status).toBe(DataSourceStatus.ACTIVE);

    const dupSrc = await request(app.getHttpServer())
      .post('/api/v1/data-sources')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        projectId,
        code: 'SAP_ERP',
        name: 'SAP ERP Dup',
        sourceType: 'ERP',
      })
      .expect(409);
    expect(dupSrc.body.error.code).toBe(ErrorCode.DUPLICATE_RESOURCE_CODE);

    await request(app.getHttpServer())
      .patch(`/api/v1/data-sources/${src1.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: DataSourceStatus.ARCHIVED })
      .expect(200);

    const src2 = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId,
          code: 'SAP_ERP',
          name: 'SAP ERP v2',
          sourceType: 'ERP',
        })
        .expect(201)
    ).body.data;
    expect(src2.id).not.toBe(src1.id);

    const reactivateSrc = await request(app.getHttpServer())
      .patch(`/api/v1/data-sources/${src1.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: DataSourceStatus.ACTIVE })
      .expect(409);
    expect(reactivateSrc.body.error.code).toBe(ErrorCode.DUPLICATE_RESOURCE_CODE);

    const listRes = await request(app.getHttpServer())
      .get(`/api/v1/data-sources?projectId=${projectId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((listRes.body.data as unknown[]).length).toBe(2);
  });
});
