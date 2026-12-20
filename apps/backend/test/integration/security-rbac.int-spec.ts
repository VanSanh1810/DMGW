import { ErrorCode, MemberStatus, RoleCode } from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { getEnv } from '../../src/core/config/env';
import {
  createIsolatedTestDb,
  createTestApiApp,
  type IsolatedTestDb,
} from './test-db.helper';

describe('Security RBAC: Anti-IDOR & Instant Permission Revocation (Integration)', () => {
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

  it('blocks cross-project/cross-org IDOR and enforces instant role revocation with zero cache', async () => {
    const env = getEnv();

    // Login as Bootstrap System Admin
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: env.BOOTSTRAP_ADMIN_EMAIL, password: env.BOOTSTRAP_ADMIN_PASSWORD })
      .expect(200);
    const adminToken: string = adminLogin.body.data.accessToken;

    // Fetch role IDs
    const rolesRes = await request(app.getHttpServer())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const roles = rolesRes.body.data as Array<{ id: string; code: string }>;
    const orgAdminRoleId = roles.find((r) => r.code === RoleCode.ORG_ADMIN)!.id;
    const projectAdminRoleId = roles.find((r) => r.code === RoleCode.PROJECT_ADMIN)!.id;

    // Create Org A and Org B
    const orgA = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ORG_A', name: 'Org Alpha' })
        .expect(201)
    ).body.data;

    const orgB = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ORG_B', name: 'Org Beta' })
        .expect(201)
    ).body.data;

    // Create Org Admin user & Project Operator user
    const orgAdminUser = (
      await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ email: 'orgadmin@dmgw.local', fullName: 'Org Admin', password: 'Password123!' })
        .expect(201)
    ).body.data;

    const projectUser = (
      await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ email: 'puser@dmgw.local', fullName: 'Project User', password: 'Password123!' })
        .expect(201)
    ).body.data;

    // System Admin uses hierarchical org:manage (CONFLICT-01 Option A) to add Org Admin to both Orgs
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA.id}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: orgAdminUser.id, roleIds: [orgAdminRoleId] })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgB.id}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: orgAdminUser.id, roleIds: [orgAdminRoleId] })
      .expect(201);

    // Add projectUser to Org A only
    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA.id}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: projectUser.id, roleIds: [orgAdminRoleId] })
      .expect(201);

    // Login as Org Admin and create Project A1 (in Org A) and Project B1 (in Org B)
    const orgAdminToken: string = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'orgadmin@dmgw.local', password: 'Password123!' })
        .expect(200)
    ).body.data.accessToken;

    const projA1 = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${orgAdminToken}`)
        .send({ organizationId: orgA.id, code: 'PROJ_A1', name: 'Project A1' })
        .expect(201)
    ).body.data;

    const projB1 = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${orgAdminToken}`)
        .send({ organizationId: orgB.id, code: 'PROJ_B1', name: 'Project B1' })
        .expect(201)
    ).body.data;

    // Add projectUser to Project A1 ONLY using Org Admin's project:manage (CONFLICT-01 Option A)
    const projMember = (
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${projA1.id}/members`)
        .set('Authorization', `Bearer ${orgAdminToken}`)
        .send({ userId: projectUser.id, roleIds: [projectAdminRoleId] })
        .expect(201)
    ).body.data;

    // Remove Org Admin role from projectUser on Org A so they ONLY have Project A1 access
    const orgAMembers = (
      await request(app.getHttpServer())
        .get(`/api/v1/organizations/${orgA.id}/members`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200)
    ).body.data as Array<{ id: string; userId: string }>;
    const projectUserOrgMember = orgAMembers.find((m) => m.userId === projectUser.id)!;
    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgA.id}/members/${projectUserOrgMember.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roleIds: [] })
      .expect(200);

    // Login as projectUser
    const userToken: string = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'puser@dmgw.local', password: 'Password123!' })
        .expect(200)
    ).body.data.accessToken;

    // Authorized on Project A1
    await request(app.getHttpServer())
      .get(`/api/v1/projects/${projA1.id}`)
      .set('Authorization', `Bearer ${userToken}`)
      .expect(200);

    // Cross-Project / Cross-Org IDOR blocked on Project B1
    const idorRes = await request(app.getHttpServer())
      .get(`/api/v1/projects/${projB1.id}`)
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
    expect(idorRes.body.error.code).toBe(ErrorCode.FORBIDDEN);

    // Instant Revocation: deactivate projectUser on Project A1 -> next call with SAME JWT fails immediately
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${projA1.id}/members/${projMember.id}`)
      .set('Authorization', `Bearer ${orgAdminToken}`)
      .send({ status: MemberStatus.INACTIVE })
      .expect(200);

    const revokedRes = await request(app.getHttpServer())
      .get(`/api/v1/projects/${projA1.id}`)
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);
    expect(revokedRes.body.error.code).toBe(ErrorCode.FORBIDDEN);
  });
});
