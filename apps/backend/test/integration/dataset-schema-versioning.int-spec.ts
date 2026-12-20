import {
  ErrorCode,
  RoleCode,
  SchemaFieldDataType,
  SchemaVersionStatus,
  ValidationRuleStatus,
  ValidationRuleType,
  ValidationSeverity,
} from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import request from 'supertest';
import { getEnv } from '../../src/core/config/env';
import {
  createIsolatedTestDb,
  createTestApiApp,
  type IsolatedTestDb,
} from './test-db.helper';

describe('Dataset Schema Versioning, Validation Rules, BK Lock & ChangeManagement Cascade (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let pool: Pool;
  let adminToken: string;
  let projectId: string;
  let datasetId: string;
  let otherDatasetId: string;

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
        .send({ code: 'ORG_SCH', name: 'Org Schema' })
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
        .send({ organizationId: org.id, code: 'PROJ_SCH', name: 'Project Schema' })
        .expect(201)
    ).body.data;
    projectId = project.id;

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [projectAdminRoleId] })
      .expect(201);

    datasetId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: 'DS_MAIN', name: 'Main Dataset', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id;

    otherDatasetId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: 'DS_OTHER', name: 'Other Dataset', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id;
  });

  afterAll(async () => {
    await pool.end();
    await app.close();
    await testDb.cleanup();
  });

  it('enforces validation rule versioning, CONFLICT-05 fieldName lock, and CONFLICT-06 schema guards', async () => {
    // Create rule + v1
    const rule = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/validation-rules`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code: 'RULE_LEN',
          name: 'Code Length',
          fieldName: 'code',
          ruleType: ValidationRuleType.STRING_LENGTH,
          severity: ValidationSeverity.ERROR,
          ruleConfig: { minLength: 2, maxLength: 50 },
        })
        .expect(201)
    ).body.data;
    expect(rule.latestVersion.versionNumber).toBe(1);

    // Duplicate rule code -> 409
    const dupRule = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/validation-rules`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'RULE_LEN',
        name: 'Dup Rule',
        fieldName: 'code',
        ruleType: ValidationRuleType.REQUIRED,
        ruleConfig: {},
      })
      .expect(409);
    expect(dupRule.body.error.code).toBe(ErrorCode.DUPLICATE_RESOURCE_CODE);

    // Create immutable v2 of rule
    const ruleV2 = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/validation-rules/${rule.id}/versions`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          severity: ValidationSeverity.WARNING,
          ruleConfig: { minLength: 3, maxLength: 60 },
        })
        .expect(201)
    ).body.data;
    expect(ruleV2.versionNumber).toBe(2);

    // Create rule on otherDataset to test cross-dataset attachment rejection
    const otherRule = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${otherDatasetId}/validation-rules`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code: 'OTHER_RULE',
          name: 'Other Rule',
          fieldName: 'code',
          ruleType: ValidationRuleType.REQUIRED,
          ruleConfig: {},
        })
        .expect(201)
    ).body.data;

    // CONFLICT-06 guards: JSON BK, nullable BK, required=false BK, cross-dataset ruleVersionId
    const jsonBk = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fieldsDefinition: [
          { name: 'payload', dataType: SchemaFieldDataType.JSON, required: true, nullable: false },
        ],
        businessKeyColumns: ['payload'],
      })
      .expect(400);
    expect(jsonBk.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fieldsDefinition: [
          { name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: true },
        ],
        businessKeyColumns: ['code'],
      })
      .expect(400);

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fieldsDefinition: [
          { name: 'code', dataType: SchemaFieldDataType.STRING, required: false, nullable: false },
        ],
        businessKeyColumns: ['code'],
      })
      .expect(400);

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fieldsDefinition: [
          { name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
        ],
        businessKeyColumns: ['code'],
        validationRuleVersionIds: [otherRule.latestVersion.id],
      })
      .expect(400);

    // Create DRAFT schema v1 attaching ruleV2
    const schemaV1 = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
            { name: 'title', dataType: SchemaFieldDataType.STRING, required: false, nullable: true },
          ],
          businessKeyColumns: ['code'],
          validationRuleVersionIds: [ruleV2.id],
          changeNote: 'Initial draft',
        })
        .expect(201)
    ).body.data;
    expect(schemaV1.status).toBe(SchemaVersionStatus.DRAFT);

    // CONFLICT-05: Editing fieldName succeeds while rule is only attached to DRAFT schema
    const editedBeforeActivate = (
      await request(app.getHttpServer())
        .patch(`/api/v1/datasets/${datasetId}/validation-rules/${rule.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ fieldName: 'title' })
        .expect(200)
    ).body.data;
    expect(editedBeforeActivate.fieldName).toBe('title');
    expect(editedBeforeActivate.isFieldNameLocked).toBe(false);

    // Edit DRAFT schema
    const updatedDraft = (
      await request(app.getHttpServer())
        .patch(`/api/v1/datasets/${datasetId}/schemas/${schemaV1.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ changeNote: 'Updated draft note' })
        .expect(200)
    ).body.data;
    expect(updatedDraft.changeNote).toBe('Updated draft note');

    // Activate schema v1
    const act1 = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas/${schemaV1.id}/activate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200)
    ).body.data;
    expect(act1.schemaVersion.status).toBe(SchemaVersionStatus.ACTIVE);

    // Reject editing non-DRAFT schema -> 409 INVALID_STATE_TRANSITION
    const editActive = await request(app.getHttpServer())
      .patch(`/api/v1/datasets/${datasetId}/schemas/${schemaV1.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ changeNote: 'Illegal edit' })
      .expect(409);
    expect(editActive.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    // CONFLICT-05: After activation, changing fieldName -> 409 INVALID_STATE_TRANSITION
    const lockFieldErr = await request(app.getHttpServer())
      .patch(`/api/v1/datasets/${datasetId}/validation-rules/${rule.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ fieldName: 'code' })
      .expect(409);
    expect(lockFieldErr.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    // Updating name and status still succeeds
    const renamedRule = (
      await request(app.getHttpServer())
        .patch(`/api/v1/datasets/${datasetId}/validation-rules/${rule.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Renamed Rule', status: ValidationRuleStatus.ARCHIVED })
        .expect(200)
    ).body.data;
    expect(renamedRule.name).toBe('Renamed Rule');
    expect(renamedRule.status).toBe(ValidationRuleStatus.ARCHIVED);
    expect(renamedRule.isFieldNameLocked).toBe(true);
  });

  it('activates schema v2, marks open CRs/CSs UNAVAILABLE while preserving terminals, enforces pending_commit_id lock & BK lock', async () => {
    // Get current active schema v1 on datasetId
    const schemasList = (
      await request(app.getHttpServer())
        .get(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200)
    ).body.data as Array<{ id: string; status: string }>;
    const schemaV1 = schemasList.find((s) => s.status === SchemaVersionStatus.ACTIVE)!;

    // Create DRAFT schema v2 (same BK) and a separate DRAFT schema v3 (different BK) for BK lock check later
    const schemaV2 = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
            { name: 'region', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
          ],
          businessKeyColumns: ['code'],
        })
        .expect(201)
    ).body.data;

    const draftDiffBk = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
            { name: 'region', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
          ],
          businessKeyColumns: ['code', 'region'],
        })
        .expect(201)
    ).body.data;

    // Seed open + terminal CRs and CSs referencing schemaV1
    const crStatuses = ['DRAFT', 'SUBMITTED', 'IN_CHANGE_SET', 'APPLIED', 'REJECTED', 'CANCELLED'];
    const crIdsByStatus: Record<string, string> = {};
    for (const st of crStatuses) {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO change_requests (dataset_id, schema_version_id, source_type, requester_id, request_reason, status)
         VALUES ($1, $2, 'MANUAL', $3, $4, $5)
         RETURNING id`,
        [datasetId, schemaV1.id, testDb.bootstrapAdminId, `CR ${st}`, st],
      );
      crIdsByStatus[st] = r.rows[0]!.id;
    }

    const csStatuses = ['DRAFT', 'PENDING', 'VALIDATING', 'READY_FOR_APPROVAL', 'APPLIED', 'REJECTED'];
    const csIdsByStatus: Record<string, string> = {};
    for (const st of csStatuses) {
      const r = await pool.query<{ id: string }>(
        `INSERT INTO change_sets (dataset_id, schema_version_id, status, created_by)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [datasetId, schemaV1.id, st, testDb.bootstrapAdminId],
      );
      csIdsByStatus[st] = r.rows[0]!.id;
    }

    // Atomic rollback check: set datasets.pending_commit_id -> 409 DATASET_LOCKED with zero state/audit changes
    await pool.query(
      `UPDATE datasets SET pending_commit_id = '00000000-0000-0000-0000-000000000001' WHERE id = $1`,
      [datasetId],
    );
    const auditCountBeforeLock = Number(
      (await pool.query<{ cnt: string }>(`SELECT count(*) AS cnt FROM audit_events`)).rows[0]!.cnt,
    );

    const lockedRes = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${schemaV2.id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);
    expect(lockedRes.body.error.code).toBe(ErrorCode.DATASET_LOCKED);

    const auditCountAfterLock = Number(
      (await pool.query<{ cnt: string }>(`SELECT count(*) AS cnt FROM audit_events`)).rows[0]!.cnt,
    );
    expect(auditCountAfterLock).toBe(auditCountBeforeLock);

    // Clear pending_commit_id and activate schemaV2
    await pool.query(`UPDATE datasets SET pending_commit_id = NULL WHERE id = $1`, [datasetId]);

    const act2 = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas/${schemaV2.id}/activate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200)
    ).body.data;
    expect(act2.previousActiveSchemaVersionId).toBe(schemaV1.id);
    expect(act2.schemaVersion.status).toBe(SchemaVersionStatus.ACTIVE);

    // Verify schemaV1 archived, strictly max 1 ACTIVE, datasets.active_schema_version_id updated
    const schemasAfter = await pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM dataset_schema_versions WHERE dataset_id = $1`,
      [datasetId],
    );
    expect(schemasAfter.rows.find((r) => r.id === schemaV1.id)!.status).toBe(
      SchemaVersionStatus.ARCHIVED,
    );
    expect(schemasAfter.rows.filter((r) => r.status === SchemaVersionStatus.ACTIVE)).toHaveLength(1);

    const dsRow = await pool.query<{ active_schema_version_id: string }>(
      `SELECT active_schema_version_id FROM datasets WHERE id = $1`,
      [datasetId],
    );
    expect(dsRow.rows[0]!.active_schema_version_id).toBe(schemaV2.id);

    // Verify SCHEMA_VERSION_ACTIVATED + CR_MARKED_UNAVAILABLE + CS_MARKED_UNAVAILABLE audit events
    const auditActions = await pool.query<{ action: string; resource_id: string }>(
      `SELECT action, resource_id FROM audit_events
       WHERE action IN ('SCHEMA_VERSION_ACTIVATED', 'CR_MARKED_UNAVAILABLE', 'CS_MARKED_UNAVAILABLE')`,
    );
    expect(
      auditActions.rows.some(
        (a) => a.action === 'SCHEMA_VERSION_ACTIVATED' && a.resource_id === schemaV2.id,
      ),
    ).toBe(true);
    expect(
      auditActions.rows.filter((a) => a.action === 'CR_MARKED_UNAVAILABLE').length,
    ).toBe(3);
    expect(
      auditActions.rows.filter((a) => a.action === 'CS_MARKED_UNAVAILABLE').length,
    ).toBe(4);

    // Verify open CRs became UNAVAILABLE and terminal CRs stayed untouched
    const crRows = await pool.query<{
      id: string;
      status: string;
      unavailable_reason: string | null;
      unavailable_at: Date | null;
      unavailable_by_schema_version_id: string | null;
    }>(
      `SELECT id, status, unavailable_reason, unavailable_at, unavailable_by_schema_version_id
       FROM change_requests WHERE dataset_id = $1`,
      [datasetId],
    );
    for (const openSt of ['DRAFT', 'SUBMITTED', 'IN_CHANGE_SET']) {
      const row = crRows.rows.find((r) => r.id === crIdsByStatus[openSt])!;
      expect(row.status).toBe('UNAVAILABLE');
      expect(row.unavailable_reason).toBe('SCHEMA_VERSION_ACTIVATED');
      expect(row.unavailable_at).not.toBeNull();
      expect(row.unavailable_by_schema_version_id).toBe(schemaV2.id);
    }
    for (const termSt of ['APPLIED', 'REJECTED', 'CANCELLED']) {
      const row = crRows.rows.find((r) => r.id === crIdsByStatus[termSt])!;
      expect(row.status).toBe(termSt);
      expect(row.unavailable_reason).toBeNull();
    }

    // Verify open CSs became UNAVAILABLE and terminal CSs stayed untouched
    const csRows = await pool.query<{
      id: string;
      status: string;
      unavailable_reason: string | null;
      unavailable_at: Date | null;
      unavailable_by_schema_version_id: string | null;
    }>(
      `SELECT id, status, unavailable_reason, unavailable_at, unavailable_by_schema_version_id
       FROM change_sets WHERE dataset_id = $1`,
      [datasetId],
    );
    for (const openSt of ['DRAFT', 'PENDING', 'VALIDATING', 'READY_FOR_APPROVAL']) {
      const row = csRows.rows.find((r) => r.id === csIdsByStatus[openSt])!;
      expect(row.status).toBe('UNAVAILABLE');
      expect(row.unavailable_reason).toBe('SCHEMA_VERSION_ACTIVATED');
      expect(row.unavailable_at).not.toBeNull();
      expect(row.unavailable_by_schema_version_id).toBe(schemaV2.id);
    }
    for (const termSt of ['APPLIED', 'REJECTED']) {
      const row = csRows.rows.find((r) => r.id === csIdsByStatus[termSt])!;
      expect(row.status).toBe(termSt);
      expect(row.unavailable_reason).toBeNull();
    }

    // Business Key Lock: set is_business_key_locked = TRUE
    await pool.query(`UPDATE datasets SET is_business_key_locked = TRUE WHERE id = $1`, [datasetId]);

    // 1. POST /schemas with different BK -> 409 BUSINESS_KEY_LOCKED
    const postBkErr = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        fieldsDefinition: [
          { name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
          { name: 'region', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
        ],
        businessKeyColumns: ['code', 'region'],
      })
      .expect(409);
    expect(postBkErr.body.error.code).toBe(ErrorCode.BUSINESS_KEY_LOCKED);

    // 2. PATCH /schemas/:id with different BK -> 409 BUSINESS_KEY_LOCKED
    const draftSameBk = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
            { name: 'region', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
          ],
          businessKeyColumns: ['code'],
        })
        .expect(201)
    ).body.data;

    const patchBkErr = await request(app.getHttpServer())
      .patch(`/api/v1/datasets/${datasetId}/schemas/${draftSameBk.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ businessKeyColumns: ['code', 'region'] })
      .expect(409);
    expect(patchBkErr.body.error.code).toBe(ErrorCode.BUSINESS_KEY_LOCKED);

    // 3. POST /schemas/:id/activate on pre-existing DRAFT with different BK -> 409 BUSINESS_KEY_LOCKED
    const actBkErr = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${draftDiffBk.id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);
    expect(actBkErr.body.error.code).toBe(ErrorCode.BUSINESS_KEY_LOCKED);

    // 4. Keeping identical businessKeyColumns succeeds
    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${draftSameBk.id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});
