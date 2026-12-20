import { randomUUID } from 'crypto';
import {
  AuditActorType,
  ErrorCode,
  IDEMPOTENCY_CLEANUP_JOB,
  IdempotencyStatus,
  RoleCode,
  SystemConfigKey,
} from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { type Job } from 'bullmq';
import { Pool } from 'pg';
import request from 'supertest';
import { getEnv } from '../../src/core/config/env';
import { DatabaseService } from '../../src/core/infrastructure/database/database.service';
import { IdempotencyService } from '../../src/core/infrastructure/idempotency/idempotency.module';
import { AuditFacade } from '../../src/modules/audit/facades/audit.facade';
import { WorkerAppModule } from '../../src/worker.module';
import { MaintenanceProcessor } from '../../src/worker/worker.processors';
import {
  createIsolatedTestDb,
  createTestApiApp,
  type IsolatedTestDb,
} from './test-db.helper';

type TestUser = { id: string; email: string; fullName: string; token: string };

describe('Audit Events API, RBAC/Anti-IDOR, Append-Only, AC-26 Dynamic TTL & Worker Cleanup (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let auditFacade: AuditFacade;
  let pool: Pool;

  let sysAdminToken: string;
  let rolesByCode: Map<string, string>;

  let orgAId: string;
  let orgBId: string;
  let projectAId: string;
  let projectBId: string;

  let orgAAdmin: TestUser;
  let projAAdmin: TestUser;
  let projAApprover: TestUser;
  let projAOperator: TestUser;
  let projARequester: TestUser;

  let systemEventId: string;
  let orgAEventId: string;
  let orgBEventId: string;
  let projAUserEventId: string;
  let projASystemEventId: string;
  let projBEventId: string;
  let datasetAId: string;

  const sharedCorrelationId = randomUUID();

  async function createUser(
    email: string,
    fullName: string,
    opts: {
      orgId?: string;
      orgRoles?: RoleCode[];
      projectId?: string;
      projectRoles?: RoleCode[];
    },
  ): Promise<TestUser> {
    const user = (
      await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${sysAdminToken}`)
        .send({ email, fullName, password: 'Password123!' })
        .expect(201)
    ).body.data as { id: string; email: string };

    if (opts.orgId) {
      const orgMember = (
        await request(app.getHttpServer())
          .post(`/api/v1/organizations/${opts.orgId}/members`)
          .set('Authorization', `Bearer ${sysAdminToken}`)
          .send({
            userId: user.id,
            roleIds:
              opts.orgRoles && opts.orgRoles.length > 0
                ? opts.orgRoles.map((c) => rolesByCode.get(c)!)
                : [rolesByCode.get(RoleCode.ORG_ADMIN)!],
          })
          .expect(201)
      ).body.data as { id: string };

      if (!opts.orgRoles || opts.orgRoles.length === 0) {
        await request(app.getHttpServer())
          .patch(`/api/v1/organizations/${opts.orgId}/members/${orgMember.id}`)
          .set('Authorization', `Bearer ${sysAdminToken}`)
          .send({ roleIds: [] })
          .expect(200);
      }
    }

    if (opts.projectId && opts.projectRoles && opts.projectRoles.length > 0) {
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${opts.projectId}/members`)
        .set('Authorization', `Bearer ${sysAdminToken}`)
        .send({
          userId: user.id,
          roleIds: opts.projectRoles.map((c) => rolesByCode.get(c)!),
        })
        .expect(201);
    }

    const token = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'Password123!' })
        .expect(200)
    ).body.data.accessToken as string;

    return { id: user.id, email: user.email, fullName, token };
  }

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    pool = new Pool({ connectionString: testDb.databaseUrl });
    app = await createTestApiApp(testDb.databaseUrl);
    auditFacade = app.get(AuditFacade);

    const env = getEnv();
    sysAdminToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: env.BOOTSTRAP_ADMIN_EMAIL, password: env.BOOTSTRAP_ADMIN_PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;

    const roles = (
      await request(app.getHttpServer())
        .get('/api/v1/roles')
        .set('Authorization', `Bearer ${sysAdminToken}`)
        .expect(200)
    ).body.data as Array<{ id: string; code: string }>;
    rolesByCode = new Map(roles.map((r) => [r.code, r.id]));

    orgAId = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${sysAdminToken}`)
        .send({ code: 'AUD_ORG_A', name: 'Audit Org A' })
        .expect(201)
    ).body.data.id as string;

    orgBId = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${sysAdminToken}`)
        .send({ code: 'AUD_ORG_B', name: 'Audit Org B' })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgAId}/members`)
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [rolesByCode.get(RoleCode.ORG_ADMIN)!] })
      .expect(201);

    projectAId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${sysAdminToken}`)
        .send({ organizationId: orgAId, code: 'AUD_PROJ_A', name: 'Audit Project A' })
        .expect(201)
    ).body.data.id as string;

    projectBId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${sysAdminToken}`)
        .send({ organizationId: orgAId, code: 'AUD_PROJ_B', name: 'Audit Project B' })
        .expect(201)
    ).body.data.id as string;

    orgAAdmin = await createUser('aud-org-a@dmgw.local', 'Org A Admin', {
      orgId: orgAId,
      orgRoles: [RoleCode.ORG_ADMIN],
    });
    projAAdmin = await createUser('aud-proj-a-admin@dmgw.local', 'Proj A Admin', {
      orgId: orgAId,
      projectId: projectAId,
      projectRoles: [RoleCode.PROJECT_ADMIN],
    });
    projAApprover = await createUser('aud-proj-a-appr@dmgw.local', 'Proj A Approver', {
      orgId: orgAId,
      projectId: projectAId,
      projectRoles: [RoleCode.APPROVER],
    });
    projAOperator = await createUser('aud-proj-a-op@dmgw.local', 'Proj A Operator', {
      orgId: orgAId,
      projectId: projectAId,
      projectRoles: [RoleCode.DATA_OPERATOR],
    });
    projARequester = await createUser('aud-proj-a-req@dmgw.local', 'Proj A Requester', {
      orgId: orgAId,
      projectId: projectAId,
      projectRoles: [RoleCode.DATA_REQUESTER],
    });

    // Real API write in Project A (also produces real audit trail)
    datasetAId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${projAAdmin.token}`)
        .set('Idempotency-Key', `aud-ds-init-${randomUUID()}`)
        .send({
          projectId: projectAId,
          code: 'AUD_DS_A',
          name: 'Audit Dataset A',
          domainType: 'MASTER',
        })
        .expect(201)
    ).body.data.id as string;

    // Seed explicit events across System, Org A, Org B, Project A (USER + SYSTEM), and Project B
    const sysEv = await auditFacade.recordEvent({
      organizationId: null,
      projectId: null,
      actorType: AuditActorType.SYSTEM,
      actorId: null,
      systemActorName: 'MAINTENANCE_WORKER',
      action: 'SYSTEM_CONFIG_SWEEP',
      resourceType: 'system_config',
      resourceId: null,
      beforeValue: { ttl: 24 },
      afterValue: { ttl: 12 },
      reason: 'Scheduled sweep',
      correlationId: sharedCorrelationId,
    });
    systemEventId = sysEv.id;

    const orgAEv = await auditFacade.recordEvent({
      organizationId: orgAId,
      projectId: null,
      actorType: AuditActorType.USER,
      actorId: orgAAdmin.id,
      action: 'ORG_POLICY_UPDATED',
      resourceType: 'organization',
      resourceId: orgAId,
      beforeValue: { strict: false },
      afterValue: { strict: true },
      reason: 'Org A hardening',
    });
    orgAEventId = orgAEv.id;

    const orgBEv = await auditFacade.recordEvent({
      organizationId: orgBId,
      projectId: null,
      actorType: AuditActorType.USER,
      actorId: testDb.bootstrapAdminId,
      action: 'ORG_POLICY_UPDATED',
      resourceType: 'organization',
      resourceId: orgBId,
      afterValue: { strict: true },
    });
    orgBEventId = orgBEv.id;

    const projAUserEv = await auditFacade.recordEvent({
      organizationId: orgAId,
      projectId: projectAId,
      actorType: AuditActorType.USER,
      actorId: projAAdmin.id,
      action: 'DATASET_GOVERNANCE_UPDATED',
      resourceType: 'dataset',
      resourceId: datasetAId,
      beforeValue: { owner: 'legacy' },
      afterValue: { owner: 'platform' },
      reason: 'Ownership transfer',
      correlationId: sharedCorrelationId,
    });
    projAUserEventId = projAUserEv.id;

    const projASysEv = await auditFacade.recordEvent({
      organizationId: orgAId,
      projectId: projectAId,
      actorType: AuditActorType.SYSTEM,
      actorId: null,
      systemActorName: 'ZOMBIE_LOCK_RESCUE',
      action: 'DATASET_LOCK_RESCUED',
      resourceType: 'dataset',
      resourceId: datasetAId,
      afterValue: { lockCleared: true },
      reason: 'Expired heartbeat',
    });
    projASystemEventId = projASysEv.id;

    const projBEv = await auditFacade.recordEvent({
      organizationId: orgAId,
      projectId: projectBId,
      actorType: AuditActorType.USER,
      actorId: testDb.bootstrapAdminId,
      action: 'PROJECT_B_CUSTOM_ACTION',
      resourceType: 'project',
      resourceId: projectBId,
      afterValue: { flag: true },
    });
    projBEventId = projBEv.id;
  }, 60_000);

  afterAll(async () => {
    if (workerModuleRef) await workerModuleRef.close();
    if (pool) await pool.end();
    if (app) await app.close();
    if (testDb) await testDb.cleanup();
  });

  it('1. filters GET /api/v1/audit-events across all params, aliases, date ranges, pagination ceiling, and actor hydration', async () => {
    // actorType=USER + action + resourceType + resourceId + correlationId
    const userRes = await request(app.getHttpServer())
      .get('/api/v1/audit-events')
      .query({
        projectId: projectAId,
        actorType: AuditActorType.USER,
        action: 'DATASET_GOVERNANCE_UPDATED',
        resourceType: 'dataset',
        resourceId: datasetAId,
        correlationId: sharedCorrelationId,
      })
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .expect(200);

    expect(userRes.body.data).toHaveLength(1);
    expect(userRes.body.data[0]).toMatchObject({
      id: projAUserEventId,
      actorType: AuditActorType.USER,
      actorId: projAAdmin.id,
      actorName: projAAdmin.fullName,
      actorEmail: projAAdmin.email,
      correlationId: sharedCorrelationId,
    });

    // actorType=SYSTEM + systemActorName -> actorName/actorEmail are null
    const sysRes = await request(app.getHttpServer())
      .get('/api/v1/audit-events')
      .query({
        projectId: projectAId,
        actorType: AuditActorType.SYSTEM,
        systemActorName: 'ZOMBIE_LOCK_RESCUE',
      })
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .expect(200);

    expect(sysRes.body.data).toHaveLength(1);
    expect(sysRes.body.data[0]).toMatchObject({
      id: projASystemEventId,
      actorType: AuditActorType.SYSTEM,
      systemActorName: 'ZOMBIE_LOCK_RESCUE',
      actorName: null,
      actorEmail: null,
    });

    // Date filters: ISO-8601 datetime (from/to) and YYYY-MM-DD + additive aliases (entityType/entityId/fromDate/toDate)
    const now = new Date();
    const fromIso = new Date(now.getTime() - 60_000 * 60).toISOString();
    const toIso = new Date(now.getTime() + 60_000 * 60).toISOString();
    const todayYmd = now.toISOString().slice(0, 10);

    const isoRangeRes = await request(app.getHttpServer())
      .get('/api/v1/audit-events')
      .query({
        projectId: projectAId,
        resourceType: 'dataset',
        resourceId: datasetAId,
        from: fromIso,
        to: toIso,
      })
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .expect(200);
    expect(
      (isoRangeRes.body.data as Array<{ id: string }>).map((e) => e.id),
    ).toEqual(expect.arrayContaining([projAUserEventId, projASystemEventId]));

    const aliasRes = await request(app.getHttpServer())
      .get('/api/v1/audit-events')
      .query({
        projectId: projectAId,
        entityType: 'dataset',
        entityId: datasetAId,
        fromDate: todayYmd,
        toDate: todayYmd,
      })
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .expect(200);
    expect(
      (aliasRes.body.data as Array<{ id: string }>).map((e) => e.id),
    ).toEqual(expect.arrayContaining([projAUserEventId, projASystemEventId]));

    // Invalid date range: from > to -> 400 VALIDATION_ERROR
    const badRange = await request(app.getHttpServer())
      .get('/api/v1/audit-events')
      .query({ from: '2026-12-31', to: '2026-01-01' })
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .expect(400);
    expect(badRange.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // Dynamic pagination.max_limit ceiling (default 100 -> limit 101 rejected with 400)
    const badLimit = await request(app.getHttpServer())
      .get('/api/v1/audit-events')
      .query({ limit: 101 })
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .expect(400);
    expect(badLimit.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);
  });

  it('2. returns full detail on GET /api/v1/audit-events/:eventId and enforces strict RBAC + Anti-IDOR', async () => {
    // Full detail check
    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/audit-events/${projAUserEventId}`)
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .expect(200);

    expect(detailRes.body.data).toMatchObject({
      id: projAUserEventId,
      beforeValue: { owner: 'legacy' },
      afterValue: { owner: 'platform' },
      reason: 'Ownership transfer',
      correlationId: sharedCorrelationId,
      actorName: projAAdmin.fullName,
      actorEmail: projAAdmin.email,
    });

    // SYSTEM_ADMIN reads all scopes (System, Org A, Org B, Project A, Project B)
    for (const id of [systemEventId, orgAEventId, orgBEventId, projAUserEventId, projBEventId]) {
      await request(app.getHttpServer())
        .get(`/api/v1/audit-events/${id}`)
        .set('Authorization', `Bearer ${sysAdminToken}`)
        .expect(200);
    }

    // Org A Admin (audit:read_org) reads Org A + Project A, forbidden on System-only & Org B
    for (const allowedId of [orgAEventId, projAUserEventId]) {
      await request(app.getHttpServer())
        .get(`/api/v1/audit-events/${allowedId}`)
        .set('Authorization', `Bearer ${orgAAdmin.token}`)
        .expect(200);
    }
    for (const forbiddenId of [systemEventId, orgBEventId]) {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/audit-events/${forbiddenId}`)
        .set('Authorization', `Bearer ${orgAAdmin.token}`)
        .expect(403);
      expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
    }

    // Project A PROJECT_ADMIN & APPROVER read Project A events (200), forbidden on Project B & System (403)
    for (const user of [projAAdmin, projAApprover]) {
      await request(app.getHttpServer())
        .get(`/api/v1/audit-events/${projAUserEventId}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      for (const forbiddenId of [projBEventId, systemEventId]) {
        const res = await request(app.getHttpServer())
          .get(`/api/v1/audit-events/${forbiddenId}`)
          .set('Authorization', `Bearer ${user.token}`)
          .expect(403);
        expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
      }
    }

    // Project A DATA_OPERATOR & DATA_REQUESTER -> 403 on Project A events
    for (const user of [projAOperator, projARequester]) {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/audit-events/${projAUserEventId}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(403);
      expect(res.body.error.code).toBe(ErrorCode.FORBIDDEN);
    }
  });

  it('3. enforces PostgreSQL trg_audit_events_append_only blocking UPDATE and DELETE', async () => {
    await expect(
      pool.query(`UPDATE audit_events SET action = 'TAMPERED' WHERE id = $1`, [systemEventId]),
    ).rejects.toThrow(/append-only/i);

    await expect(
      pool.query(`DELETE FROM audit_events WHERE id = $1`, [systemEventId]),
    ).rejects.toThrow(/append-only/i);
  });

  it('4. verifies AC-26 dynamic idempotency.ttl_hours persisted to idempotency_keys.expires_at', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/system/config')
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .send({
        configs: [{ configKey: SystemConfigKey.IDEMPOTENCY_TTL_HOURS, configValue: 6 }],
      })
      .expect(200);

    const idemKey = `ac26-ttl-${randomUUID()}`;
    await request(app.getHttpServer())
      .post('/api/v1/datasets')
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .set('Idempotency-Key', idemKey)
      .send({
        projectId: projectAId,
        code: 'AC26_TTL_DS',
        name: 'AC-26 Dynamic TTL Dataset',
        domainType: 'MASTER',
      })
      .expect(201);

    const rows = await pool.query<{ ttl_hours: number }>(
      `SELECT EXTRACT(EPOCH FROM (expires_at - created_at)) / 3600.0 AS ttl_hours
       FROM idempotency_keys
       WHERE idempotency_key = $1`,
      [idemKey],
    );
    expect(rows.rows).toHaveLength(1);
    const ttlHours = Number(rows.rows[0]!.ttl_hours);
    expect(ttlHours).toBeGreaterThanOrEqual(5.9);
    expect(ttlHours).toBeLessThanOrEqual(6.1);
  });

  it('5. verifies WorkerAppModule HLD-2C hygiene (0 controllers) and IDEMPOTENCY_CLEANUP_JOB deletes only expired keys', async () => {
    workerModuleRef = await Test.createTestingModule({ imports: [WorkerAppModule] })
      .overrideProvider(DatabaseService)
      .useFactory({ factory: () => new DatabaseService({ connectionString: testDb.databaseUrl }) })
      .compile();

    const modulesContainer = workerModuleRef.get(ModulesContainer);
    const controllerCount = Array.from(modulesContainer.values()).reduce(
      (sum, mod) => sum + mod.controllers.size,
      0,
    );
    expect(controllerCount).toBe(0);

    const idempotencyService = workerModuleRef.get(IdempotencyService);
    const maintenanceProcessor = workerModuleRef.get(MaintenanceProcessor);
    expect(idempotencyService).toBeDefined();
    expect(maintenanceProcessor).toBeDefined();

    const expiredKey = `expired-${randomUUID()}`;
    const activeKey = `active-${randomUUID()}`;
    const dummyHash = 'a'.repeat(64);

    await pool.query(
      `INSERT INTO idempotency_keys (
         idempotency_key, actor_id, method, endpoint, request_hash, status, response_status, expires_at
       ) VALUES
         ($1, $3, 'POST', '/api/v1/test/expired', $4, $5, 200, NOW() - INTERVAL '2 hours'),
         ($2, $3, 'POST', '/api/v1/test/active',  $4, $5, 200, NOW() + INTERVAL '5 hours')`,
      [expiredKey, activeKey, testDb.bootstrapAdminId, dummyHash, IdempotencyStatus.COMPLETED],
    );

    const result = await maintenanceProcessor.process({
      id: `cleanup-test-${testDb.dbName}`,
      name: IDEMPOTENCY_CLEANUP_JOB,
      data: {},
    } as Job);

    expect(result).toEqual({ cleanedCount: 1 });

    const remaining = await pool.query<{ idempotency_key: string }>(
      `SELECT idempotency_key FROM idempotency_keys WHERE idempotency_key = ANY($1::text[])`,
      [[expiredKey, activeKey]],
    );
    expect(remaining.rows.map((r) => r.idempotency_key)).toEqual([activeKey]);
  });
});
