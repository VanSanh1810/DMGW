import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  DataBatchStatus,
  DatasetVersionOperationType,
  DatasetVersionStatus,
  ImportMode,
  type IntakeJobPayload,
  RoleCode,
  SchemaFieldDataType,
  ValidationRuleType,
  ValidationRunStatus,
  ValidationSeverity,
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
import { DuckDbEphemeralFactory } from '../../src/core/infrastructure/duckdb/duckdb.module';
import { QueueProducerService } from '../../src/core/infrastructure/queue/queue.module';
import { S3Service } from '../../src/core/infrastructure/s3/s3.module';
import { IntakeWorkerService } from '../../src/modules/intake/services/intake-worker.service';
import { WorkerAppModule } from '../../src/worker.module';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

describe('Intake Validation Rules, Error Report CSV & Real REFERENCE Parquet (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let workerService: IntakeWorkerService;
  let duckdbFactory: DuckDbEphemeralFactory;
  let s3Service: S3Service;
  let pool: Pool;

  let adminToken: string;
  let projectId: string;
  let dataSourceId: string;
  let targetDatasetId: string;
  let targetSchemaId: string;
  let mainDatasetId: string;
  let refDatasetId: string;

  const s3KeysToCleanup: string[] = [];
  const enqueuedJobs: Array<{ payload: IntakeJobPayload; jobId: string }> = [];

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    pool = new Pool({ connectionString: testDb.databaseUrl });

    const mockQueueProducer = {
      enqueueDataHeavy: jest.fn(
        async (_name: string, payload: IntakeJobPayload, opts?: { jobId?: string }) => {
          const jobId = `${String(opts?.jobId ?? 'mock-job')}-${testDb.dbName}`;
          enqueuedJobs.push({ payload, jobId });
          return jobId;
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

    workerService = workerModuleRef.get(IntakeWorkerService);
    duckdbFactory = workerModuleRef.get(DuckDbEphemeralFactory);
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
    const orgAdminRoleId = roles.find((r) => r.code === RoleCode.ORG_ADMIN)!.id;
    const projectAdminRoleId = roles.find((r) => r.code === RoleCode.PROJECT_ADMIN)!.id;

    const org = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ORG_VAL', name: 'Org Val' })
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
        .send({ organizationId: org.id, code: 'PROJ_VAL', name: 'Project Val' })
        .expect(201)
    ).body.data;
    projectId = project.id;

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [projectAdminRoleId] })
      .expect(201);

    dataSourceId = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: 'SRC_VAL', name: 'Val Source', sourceType: 'CSV_FEED' })
        .expect(201)
    ).body.data.id;

    // 1. Target Dataset for REFERENCE checks
    targetDatasetId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: 'DS_COUNTRY', name: 'Countries', domainType: 'REFERENCE' })
        .expect(201)
    ).body.data.id;

    const targetSchema = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${targetDatasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'country_code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
          ],
          businessKeyColumns: ['country_code'],
        })
        .expect(201)
    ).body.data;
    targetSchemaId = targetSchema.id;
    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${targetDatasetId}/schemas/${targetSchemaId}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // 2. Main Dataset for structural + 5 attached rules
    mainDatasetId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: 'DS_RULES', name: 'Rules Dataset', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id;

    const createRule = async (payload: Record<string, unknown>) =>
      (
        await request(app.getHttpServer())
          .post(`/api/v1/datasets/${mainDatasetId}/validation-rules`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload)
          .expect(201)
      ).body.data.latestVersion.id as string;

    const rEnum = await createRule({
      code: 'R_ENUM',
      name: 'Enum Status',
      fieldName: 'status',
      ruleType: ValidationRuleType.ENUM,
      severity: ValidationSeverity.ERROR,
      ruleConfig: { allowedValues: ['ACTIVE', 'INACTIVE'] },
    });
    const rRange = await createRule({
      code: 'R_RANGE',
      name: 'Age Range',
      fieldName: 'age',
      ruleType: ValidationRuleType.NUMERIC_RANGE,
      severity: ValidationSeverity.ERROR,
      ruleConfig: { min: 18, max: 99 },
    });
    const rLen = await createRule({
      code: 'R_LEN',
      name: 'Code Length',
      fieldName: 'code',
      ruleType: ValidationRuleType.STRING_LENGTH,
      severity: ValidationSeverity.ERROR,
      ruleConfig: { minLength: 2, maxLength: 10 },
    });
    const rDate = await createRule({
      code: 'R_DATE',
      name: 'Joined Date Format',
      fieldName: 'joined_at',
      ruleType: ValidationRuleType.DATE_FORMAT,
      severity: ValidationSeverity.ERROR,
      ruleConfig: { format: 'YYYY-MM-DD' },
    });
    const rUnique = await createRule({
      code: 'R_UNIQUE',
      name: 'Unique Email',
      fieldName: 'email',
      ruleType: ValidationRuleType.UNIQUE,
      severity: ValidationSeverity.ERROR,
      ruleConfig: {},
    });

    const mainSchema = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${mainDatasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'age', dataType: SchemaFieldDataType.INTEGER, nullable: false, required: true },
            { name: 'joined_at', dataType: SchemaFieldDataType.DATE, nullable: false, required: true },
            { name: 'meta', dataType: SchemaFieldDataType.JSON, nullable: true, required: true },
            { name: 'status', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'email', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'req_missing', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
          ],
          businessKeyColumns: ['code'],
          validationRuleVersionIds: [rEnum, rRange, rLen, rDate, rUnique],
        })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${mainDatasetId}/schemas/${mainSchema.id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // 3. Reference-checked Dataset
    refDatasetId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: 'DS_ORDERS', name: 'Orders', domainType: 'TRANSACTIONAL' })
        .expect(201)
    ).body.data.id;

    const rRef = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${refDatasetId}/validation-rules`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code: 'R_REF_COUNTRY',
          name: 'Ref Country',
          fieldName: 'country',
          ruleType: ValidationRuleType.REFERENCE,
          severity: ValidationSeverity.ERROR,
          ruleConfig: { targetDatasetCode: 'DS_COUNTRY', targetField: 'country_code' },
        })
        .expect(201)
    ).body.data.latestVersion.id as string;

    const refSchema = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${refDatasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'order_id', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'country', dataType: SchemaFieldDataType.STRING, nullable: true, required: true },
          ],
          businessKeyColumns: ['order_id'],
          validationRuleVersionIds: [rRef],
        })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${refDatasetId}/schemas/${refSchema.id}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  afterAll(async () => {
    for (const key of s3KeysToCleanup) {
      await s3Service.deleteObject(key).catch(() => undefined);
    }
    await workerModuleRef.close();
    await pool.end();
    await app.close();
    await testDb.cleanup();
  });

  async function trackBatchS3Keys(batchId: string) {
    const b = await pool.query<{ raw_file_s3_key: string }>(
      `SELECT raw_file_s3_key FROM data_batches WHERE id = $1`,
      [batchId],
    );
    if (b.rows[0]?.raw_file_s3_key) s3KeysToCleanup.push(b.rows[0].raw_file_s3_key);
    const r = await pool.query<{ error_report_s3_key: string | null }>(
      `SELECT error_report_s3_key FROM validation_runs WHERE data_batch_id = $1`,
      [batchId],
    );
    for (const row of r.rows) {
      if (row.error_report_s3_key) s3KeysToCleanup.push(row.error_report_s3_key);
    }
  }

  it('rejects invalid CSV with structural + rule errors, audits BATCH_REJECTED_INVALID, and streams UTF-8 BOM error report CSV', async () => {
    enqueuedJobs.length = 0;
    const badCsv = [
      'code,age,joined_at,meta,status,email', // missing req_missing
      'X,10,bad-date,{badjson,PENDING,dup@x.com', // len<2, range<18, bad date, bad json, bad enum
      'DUP,notint,2024-01-01,"{}",ACTIVE,dup@x.com', // bad int, dup email
      'DUP,,2024-01-02,"{}",ACTIVE,ok@x.com', // dup BK, nullable: false on age
    ].join('\n');

    const uploadRes = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${mainDatasetId}/imports`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `val-bad-${randomUUID()}`)
      .field('dataSourceId', dataSourceId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', Buffer.from(`${badCsv}\n`, 'utf8'), 'bad.csv')
      .expect(202);

    const batchId = uploadRes.body.data.resourceId as string;
    await expect(
      workerService.processBatch(enqueuedJobs[0]!.payload, {
        jobId: enqueuedJobs[0]!.jobId,
        attemptsMade: 0,
        maxAttempts: 3,
      }),
    ).rejects.toThrow(UnrecoverableError);
    await trackBatchS3Keys(batchId);

    const batchRes = await request(app.getHttpServer())
      .get(`/api/v1/imports/${batchId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(batchRes.body.data.status).toBe(DataBatchStatus.INVALID);
    expect(batchRes.body.data.latestValidationRun.status).toBe(ValidationRunStatus.FAILED);
    expect(batchRes.body.data.latestValidationRun.hasErrorReport).toBe(true);

    const auditRej = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'data_batch' AND resource_id = $1 AND action = 'BATCH_REJECTED_INVALID'`,
      [batchId],
    );
    expect(auditRej.rowCount).toBe(1);

    const reportRes = await request(app.getHttpServer())
      .get(`/api/v1/imports/${batchId}/error-report`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(reportRes.headers['content-type']).toContain('text/csv');
    expect(reportRes.text.startsWith('\uFEFF')).toBe(true);
    const lines = reportRes.text.slice(1).trim().split('\n');
    expect(lines[0]).toBe(
      'rowNumber,businessKey,fieldName,ruleCode,ruleVersion,ruleType,severity,rawValue,errorMessage',
    );
    expect(reportRes.text).toContain('SCHEMA_REQUIRED_COLUMN');
    expect(reportRes.text).toContain('SCHEMA_NOT_NULL');
    expect(reportRes.text).toContain('SCHEMA_DATA_TYPE');
    expect(reportRes.text).toContain('SCHEMA_BUSINESS_KEY');
    expect(reportRes.text).toContain('R_ENUM');
    expect(reportRes.text).toContain('R_RANGE');
    expect(reportRes.text).toContain('R_LEN');
    expect(reportRes.text).toContain('R_DATE');
    expect(reportRes.text).toContain('R_UNIQUE');
  });

  it('enforces real REFERENCE rule against empty target and real MinIO Parquet snapshot (CONFLICT-10 Option A)', async () => {
    // Case 1: Target dataset has NO PUBLISHED version yet -> non-null value fails REFERENCE
    enqueuedJobs.length = 0;
    const noPubRes = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${refDatasetId}/imports`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `ref-nopub-${randomUUID()}`)
      .field('dataSourceId', dataSourceId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', Buffer.from('order_id,country\nORD1,US\n', 'utf8'), 'orders1.csv')
      .expect(202);

    const noPubBatchId = noPubRes.body.data.resourceId as string;
    await expect(
      workerService.processBatch(enqueuedJobs[0]!.payload, {
        jobId: enqueuedJobs[0]!.jobId,
        attemptsMade: 0,
        maxAttempts: 3,
      }),
    ).rejects.toThrow(UnrecoverableError);
    await trackBatchS3Keys(noPubBatchId);

    const noPubGet = await request(app.getHttpServer())
      .get(`/api/v1/imports/${noPubBatchId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(noPubGet.body.data.status).toBe(DataBatchStatus.INVALID);

    // Case 2: Generate real Parquet snapshot via DuckDB, upload to MinIO, publish dataset_versions row
    const refParquetKey = `versions/${projectId}/${targetDatasetId}/v1-${randomUUID()}.parquet`;
    s3KeysToCleanup.push(refParquetKey);

    let contentHash = '';
    await duckdbFactory.runWithEphemeralDb(`ref-parquet-${Date.now()}`, async ({ conn, jobDir }) => {
      const parquetPath = path.join(jobDir, 'countries.parquet');
      const duckOut = parquetPath.replace(/\\/g, '/');
      await conn.run(
        `COPY (SELECT 'US' AS country_code UNION ALL SELECT 'CA' AS country_code) TO '${duckOut}' (FORMAT PARQUET);`,
      );
      const buf = await fs.readFile(parquetPath);
      contentHash = createHash('sha256').update(buf).digest('hex');
      await s3Service.uploadFileFromPath(refParquetKey, parquetPath, 'application/octet-stream');
    });

    const crRow = await pool.query<{ id: string }>(
      `INSERT INTO change_requests (dataset_id, schema_version_id, source_type, requester_id, request_reason, status)
       VALUES ($1, $2, 'MANUAL', $3, 'Publish countries', 'APPLIED') RETURNING id`,
      [targetDatasetId, targetSchemaId, testDb.bootstrapAdminId],
    );
    const dvRow = await pool.query<{ id: string }>(
      `INSERT INTO dataset_versions
       (dataset_id, version_number, schema_version_id, operation_type, source_change_request_id, s3_key, content_hash, record_count, status, created_by)
       VALUES ($1, 1, $2, $3, $4, $5, $6, 2, $7, $8) RETURNING id`,
      [
        targetDatasetId,
        targetSchemaId,
        DatasetVersionOperationType.CR_APPLY,
        crRow.rows[0]!.id,
        refParquetKey,
        contentHash,
        DatasetVersionStatus.PUBLISHED,
        testDb.bootstrapAdminId,
      ],
    );
    await pool.query(`UPDATE datasets SET current_version_id = $1 WHERE id = $2`, [
      dvRow.rows[0]!.id,
      targetDatasetId,
    ]);

    // 2a: Valid ref -> VALID
    enqueuedJobs.length = 0;
    const validRefRes = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${refDatasetId}/imports`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `ref-ok-${randomUUID()}`)
      .field('dataSourceId', dataSourceId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', Buffer.from('order_id,country\nORD2,US\nORD3,CA\n', 'utf8'), 'orders_ok.csv')
      .expect(202);

    const validOut = await workerService.processBatch(enqueuedJobs[0]!.payload, {
      jobId: enqueuedJobs[0]!.jobId,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    await trackBatchS3Keys(validRefRes.body.data.resourceId);
    expect(validOut.status).toBe(DataBatchStatus.VALID);

    // 2b: Unknown ref -> INVALID with REFERENCE error in CSV error report
    enqueuedJobs.length = 0;
    const badRefRes = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${refDatasetId}/imports`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `ref-bad-${randomUUID()}`)
      .field('dataSourceId', dataSourceId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', Buffer.from('order_id,country\nORD4,ZZ\n', 'utf8'), 'orders_bad.csv')
      .expect(202);

    const badRefBatchId = badRefRes.body.data.resourceId as string;
    await expect(
      workerService.processBatch(enqueuedJobs[0]!.payload, {
        jobId: enqueuedJobs[0]!.jobId,
        attemptsMade: 0,
        maxAttempts: 3,
      }),
    ).rejects.toThrow(UnrecoverableError);
    await trackBatchS3Keys(badRefBatchId);

    const refErrReport = await request(app.getHttpServer())
      .get(`/api/v1/imports/${badRefBatchId}/error-report`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(refErrReport.text).toContain('R_REF_COUNTRY');
    expect(refErrReport.text).toContain('REFERENCE');
    expect(refErrReport.text).toContain('ZZ');
  });
});
