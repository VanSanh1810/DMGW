import {
  ErrorCode,
  MemberStatus,
  RoleCode,
  SchemaFieldDataType,
  ValidationRuleType,
} from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { getEnv } from '../../src/core/config/env';
import {
  createIsolatedTestDb,
  createTestApiApp,
  type IsolatedTestDb,
} from './test-db.helper';

describe('Dataset RBAC, Anti-IDOR & Instant Revocation (Integration)', () => {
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

  it('enforces project-role read/write matrix, cross-project/cross-dataset IDOR, and instant revocation', async () => {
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

    const roleId = (code: RoleCode) => roles.find((r) => r.code === code)!.id;

    // Create Org, Project A, Project B
    const org = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ORG_RBAC', name: 'Org RBAC' })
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
        .send({ organizationId: org.id, code: 'PROJ_A', name: 'Project A' })
        .expect(201)
    ).body.data;

    const projB = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: org.id, code: 'PROJ_B', name: 'Project B' })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projB.id}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [roleId(RoleCode.PROJECT_ADMIN)] })
      .expect(201);

    // Create 4 users for the 4 Project roles in Project A
    const createUserAndJoinProjA = async (email: string, rCode: RoleCode) => {
      const user = (
        await request(app.getHttpServer())
          .post('/api/v1/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ email, fullName: email, password: 'Password123!' })
          .expect(201)
      ).body.data;

      const orgMember = (
        await request(app.getHttpServer())
          .post(`/api/v1/organizations/${org.id}/members`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ userId: user.id, roleIds: [roleId(RoleCode.ORG_ADMIN)] })
          .expect(201)
      ).body.data;

      await request(app.getHttpServer())
        .patch(`/api/v1/organizations/${org.id}/members/${orgMember.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ roleIds: [] })
        .expect(200);

      const member = (
        await request(app.getHttpServer())
          .post(`/api/v1/projects/${projA.id}/members`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ userId: user.id, roleIds: [roleId(rCode)] })
          .expect(201)
      ).body.data;

      const token: string = (
        await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email, password: 'Password123!' })
          .expect(200)
      ).body.data.accessToken;

      return { user, member, token };
    };

    const projAdmin = await createUserAndJoinProjA('padmin@dmgw.local', RoleCode.PROJECT_ADMIN);
    const operator = await createUserAndJoinProjA('operator@dmgw.local', RoleCode.DATA_OPERATOR);
    const requester = await createUserAndJoinProjA('requester@dmgw.local', RoleCode.DATA_REQUESTER);
    const approver = await createUserAndJoinProjA('approver@dmgw.local', RoleCode.APPROVER);

    // Seed resources in Project A (dsA1, dsA2, srcA, ruleA, schemaA1, schemaA2) and Project B
    const dsA1 = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${projAdmin.token}`)
        .send({ projectId: projA.id, code: 'DS_A1', name: 'DS A1', domainType: 'MASTER' })
        .expect(201)
    ).body.data;

    const dsA2 = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${projAdmin.token}`)
        .send({ projectId: projA.id, code: 'DS_A2', name: 'DS A2', domainType: 'MASTER' })
        .expect(201)
    ).body.data;

    const srcA = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${projAdmin.token}`)
        .send({ projectId: projA.id, code: 'SRC_A', name: 'Source A', sourceType: 'CSV' })
        .expect(201)
    ).body.data;

    const ruleA = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${dsA1.id}/validation-rules`)
        .set('Authorization', `Bearer ${projAdmin.token}`)
        .send({
          code: 'R_A',
          name: 'Rule A',
          fieldName: 'id',
          ruleType: ValidationRuleType.REQUIRED,
          ruleConfig: {},
        })
        .expect(201)
    ).body.data;

    const schemaA1 = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${dsA1.id}/schemas`)
        .set('Authorization', `Bearer ${projAdmin.token}`)
        .send({
          fieldsDefinition: [
            { name: 'id', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
          ],
          businessKeyColumns: ['id'],
        })
        .expect(201)
    ).body.data;

    const schemaA2 = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${dsA2.id}/schemas`)
        .set('Authorization', `Bearer ${projAdmin.token}`)
        .send({
          fieldsDefinition: [
            { name: 'id', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
          ],
          businessKeyColumns: ['id'],
        })
        .expect(201)
    ).body.data;

    // Project B resources (created by System Admin)
    const dsB = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId: projB.id, code: 'DS_B', name: 'DS B', domainType: 'MASTER' })
        .expect(201)
    ).body.data;

    const srcB = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId: projB.id, code: 'SRC_B', name: 'Source B', sourceType: 'CSV' })
        .expect(201)
    ).body.data;

    const ruleB = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${dsB.id}/validation-rules`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code: 'R_B',
          name: 'Rule B',
          fieldName: 'id',
          ruleType: ValidationRuleType.REQUIRED,
          ruleConfig: {},
        })
        .expect(201)
    ).body.data;

    const schemaB = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${dsB.id}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'id', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
          ],
          businessKeyColumns: ['id'],
        })
        .expect(201)
    ).body.data;

    // 1. All 4 roles CAN read Project A resources
    for (const actor of [projAdmin, operator, requester, approver]) {
      await request(app.getHttpServer())
        .get(`/api/v1/datasets?projectId=${projA.id}`)
        .set('Authorization', `Bearer ${actor.token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/datasets/${dsA1.id}`)
        .set('Authorization', `Bearer ${actor.token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/data-sources?projectId=${projA.id}`)
        .set('Authorization', `Bearer ${actor.token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/datasets/${dsA1.id}/validation-rules`)
        .set('Authorization', `Bearer ${actor.token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/datasets/${dsA1.id}/schemas`)
        .set('Authorization', `Bearer ${actor.token}`)
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/datasets/${dsA1.id}/schemas/${schemaA1.id}`)
        .set('Authorization', `Bearer ${actor.token}`)
        .expect(200);
    }

    // 2. Non-PROJECT_ADMIN roles receive 403 FORBIDDEN on all write endpoints
    for (const nonAdmin of [operator, requester, approver]) {
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${nonAdmin.token}`)
        .send({ projectId: projA.id, code: 'NOPE', name: 'Nope', domainType: 'MASTER' })
        .expect(403);
      await request(app.getHttpServer())
        .patch(`/api/v1/datasets/${dsA1.id}`)
        .set('Authorization', `Bearer ${nonAdmin.token}`)
        .send({ name: 'Nope' })
        .expect(403);
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${nonAdmin.token}`)
        .send({ projectId: projA.id, code: 'NOPE_SRC', name: 'Nope', sourceType: 'CSV' })
        .expect(403);
      await request(app.getHttpServer())
        .patch(`/api/v1/data-sources/${srcA.id}`)
        .set('Authorization', `Bearer ${nonAdmin.token}`)
        .send({ name: 'Nope' })
        .expect(403);
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${dsA1.id}/validation-rules`)
        .set('Authorization', `Bearer ${nonAdmin.token}`)
        .send({
          code: 'NOPE_R',
          name: 'Nope',
          fieldName: 'id',
          ruleType: ValidationRuleType.REQUIRED,
          ruleConfig: {},
        })
        .expect(403);
      await request(app.getHttpServer())
        .patch(`/api/v1/datasets/${dsA1.id}/validation-rules/${ruleA.id}`)
        .set('Authorization', `Bearer ${nonAdmin.token}`)
        .send({ name: 'Nope' })
        .expect(403);
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${dsA1.id}/schemas`)
        .set('Authorization', `Bearer ${nonAdmin.token}`)
        .send({
          fieldsDefinition: [
            { name: 'id', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
          ],
          businessKeyColumns: ['id'],
        })
        .expect(403);
      await request(app.getHttpServer())
        .patch(`/api/v1/datasets/${dsA1.id}/schemas/${schemaA1.id}`)
        .set('Authorization', `Bearer ${nonAdmin.token}`)
        .send({ changeNote: 'Nope' })
        .expect(403);
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${dsA1.id}/schemas/${schemaA1.id}/activate`)
        .set('Authorization', `Bearer ${nonAdmin.token}`)
        .expect(403);
    }

    // 3. Anti-IDOR across Projects (Project A admin accessing Project B resources -> 403 FORBIDDEN)
    await request(app.getHttpServer())
      .get(`/api/v1/datasets/${dsB.id}`)
      .set('Authorization', `Bearer ${projAdmin.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/v1/data-sources/${srcB.id}`)
      .set('Authorization', `Bearer ${projAdmin.token}`)
      .send({ name: 'Hacked' })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/v1/datasets/${dsB.id}/validation-rules/${ruleB.id}`)
      .set('Authorization', `Bearer ${projAdmin.token}`)
      .send({ name: 'Hacked' })
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/datasets/${dsA1.id}/schemas/${schemaB.id}`)
      .set('Authorization', `Bearer ${projAdmin.token}`)
      .expect(403);

    // 4. Cross-dataset IDOR within same Project -> 404 RESOURCE_NOT_FOUND
    const crossDsRes = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${dsA1.id}/schemas/${schemaA2.id}`)
      .set('Authorization', `Bearer ${projAdmin.token}`)
      .expect(404);
    expect(crossDsRes.body.error.code).toBe(ErrorCode.RESOURCE_NOT_FOUND);

    // 5. Instant revocation of PROJECT_ADMIN -> immediate 403 FORBIDDEN
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${projA.id}/members/${projAdmin.member.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: MemberStatus.INACTIVE })
      .expect(200);

    const revoked = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${dsA1.id}`)
      .set('Authorization', `Bearer ${projAdmin.token}`)
      .expect(403);
    expect(revoked.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });
});
