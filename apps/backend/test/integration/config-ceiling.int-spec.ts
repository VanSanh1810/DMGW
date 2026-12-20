import { ErrorCode, RoleCode, SystemConfigKey } from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { getEnv } from '../../src/core/config/env';
import {
  createIsolatedTestDb,
  createTestApiApp,
  type IsolatedTestDb,
} from './test-db.helper';

describe('Config Ceiling Enforcement (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    app = await createTestApiApp(testDb.databaseUrl);
  });

  afterAll(async () => {
    await app.close();
    await testDb.cleanup();
  });

  it('rejects project_configs exceeding system max_ceiling_value and non-overridable keys', async () => {
    const env = getEnv();
    const adminToken: string = (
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

    // Setup Org + Project + Project Admin
    const org = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'CFG_ORG', name: 'Config Org' })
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
        .send({ organizationId: org.id, code: 'CFG_PROJ', name: 'Config Project' })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${project.id}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [projectAdminRoleId] })
      .expect(201);

    // 1. Valid override within ceiling (upload.max_xlsx_size_mb default=50, ceiling=50 -> set to 25)
    const okRes = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${project.id}/config`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        configs: [{ configKey: SystemConfigKey.UPLOAD_MAX_XLSX_SIZE_MB, configValue: 25 }],
      })
      .expect(200);

    const xlsxCfg = (okRes.body.data as Array<{ configKey: string; effectiveValue: number }>).find(
      (c) => c.configKey === SystemConfigKey.UPLOAD_MAX_XLSX_SIZE_MB,
    );
    expect(xlsxCfg?.effectiveValue).toBe(25);

    // 2. Exceeding ceiling (100 > 50) -> 400 CONFIG_EXCEEDS_CEILING
    const exceedRes = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${project.id}/config`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        configs: [{ configKey: SystemConfigKey.UPLOAD_MAX_XLSX_SIZE_MB, configValue: 100 }],
      })
      .expect(400);
    expect(exceedRes.body.error.code).toBe(ErrorCode.CONFIG_EXCEEDS_CEILING);

    // 3. Non-overridable system-only key (idempotency.ttl_hours) -> 400 VALIDATION_ERROR
    const nonOverrideRes = await request(app.getHttpServer())
      .patch(`/api/v1/projects/${project.id}/config`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        configs: [{ configKey: SystemConfigKey.IDEMPOTENCY_TTL_HOURS, configValue: 12 }],
      })
      .expect(400);
    expect(nonOverrideRes.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);
  });
});
