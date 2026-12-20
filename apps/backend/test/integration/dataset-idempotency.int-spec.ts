import { ErrorCode, RoleCode, SchemaFieldDataType, ValidationRuleType } from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { getEnv } from '../../src/core/config/env';
import {
  createIsolatedTestDb,
  createTestApiApp,
  type IsolatedTestDb,
} from './test-db.helper';

describe('Dataset Write Endpoints Idempotency (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let adminToken: string;
  let projectId: string;

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    app = await createTestApiApp(testDb.databaseUrl);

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
        .send({ code: 'ORG_IDEM', name: 'Org Idem' })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${org.id}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [orgAdminRoleId] })
      .expect(201);

    projectId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: org.id, code: 'PROJ_IDEM', name: 'Project Idem' })
        .expect(201)
    ).body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [projectAdminRoleId] })
      .expect(201);
  });

  afterAll(async () => {
    await app.close();
    await testDb.cleanup();
  });

  it('replays identical responses on Idempotency-Key reuse, rejects payload mismatch with 409, and allows omitting key', async () => {
    // 1. POST /datasets with Idempotency-Key + replay + mismatch
    const dsPayload = { projectId, code: 'IDEM_DS', name: 'Idem DS', domainType: 'MASTER' };
    const ds1 = await request(app.getHttpServer())
      .post('/api/v1/datasets')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'ds-create-1')
      .send(dsPayload)
      .expect(201);

    const ds1Replay = await request(app.getHttpServer())
      .post('/api/v1/datasets')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'ds-create-1')
      .send(dsPayload)
      .expect(201);
    expect(ds1Replay.body.data.id).toBe(ds1.body.data.id);

    const dsMismatch = await request(app.getHttpServer())
      .post('/api/v1/datasets')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'ds-create-1')
      .send({ ...dsPayload, name: 'Different Name' })
      .expect(409);
    expect(dsMismatch.body.error.code).toBe(ErrorCode.IDEMPOTENCY_PAYLOAD_MISMATCH);

    const datasetId: string = ds1.body.data.id;

    // 2. POST /data-sources with Idempotency-Key + replay
    const srcPayload = { projectId, code: 'IDEM_SRC', name: 'Idem Src', sourceType: 'CSV' };
    const src1 = await request(app.getHttpServer())
      .post('/api/v1/data-sources')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'src-create-1')
      .send(srcPayload)
      .expect(201);
    const src1Replay = await request(app.getHttpServer())
      .post('/api/v1/data-sources')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'src-create-1')
      .send(srcPayload)
      .expect(201);
    expect(src1Replay.body.data.id).toBe(src1.body.data.id);

    // 3. POST /datasets/:id/validation-rules with Idempotency-Key + replay
    const rulePayload = {
      code: 'IDEM_RULE',
      name: 'Idem Rule',
      fieldName: 'id',
      ruleType: ValidationRuleType.REQUIRED,
      ruleConfig: {},
    };
    const rule1 = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/validation-rules`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'rule-create-1')
      .send(rulePayload)
      .expect(201);
    const rule1Replay = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/validation-rules`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'rule-create-1')
      .send(rulePayload)
      .expect(201);
    expect(rule1Replay.body.data.id).toBe(rule1.body.data.id);

    // 4. POST /datasets/:id/schemas with Idempotency-Key + replay
    const schemaPayload = {
      fieldsDefinition: [
        { name: 'id', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
      ],
      businessKeyColumns: ['id'],
    };
    const schema1 = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'schema-create-1')
      .send(schemaPayload)
      .expect(201);
    const schema1Replay = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'schema-create-1')
      .send(schemaPayload)
      .expect(201);
    expect(schema1Replay.body.data.id).toBe(schema1.body.data.id);

    // 5. POST /datasets/:id/schemas/:id/activate with Idempotency-Key + replay
    const act1 = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${schema1.body.data.id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'schema-activate-1')
      .expect(200);
    const act1Replay = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${schema1.body.data.id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', 'schema-activate-1')
      .expect(200);
    expect(act1Replay.body.data.schemaVersion.id).toBe(act1.body.data.schemaVersion.id);

    // 6. Omitting Idempotency-Key succeeds (CONFLICT-07 Option A)
    await request(app.getHttpServer())
      .post('/api/v1/datasets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ projectId, code: 'NO_IDEM_KEY', name: 'No Idem Key', domainType: 'MASTER' })
      .expect(201);
  });
});
