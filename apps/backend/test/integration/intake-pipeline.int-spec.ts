import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import {
  AuditActorType,
  DataBatchStatus,
  INTAKE_PROCESS_BATCH_JOB,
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
import ExcelJS from 'exceljs';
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
import { DataHeavyProcessor } from '../../src/worker/worker.processors';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

describe('Intake Pipeline End-to-End (CSV, XLSX, Warning-only, Corrupt XLSX, WorkerAppModule) (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let workerService: IntakeWorkerService;
  let duckdbFactory: DuckDbEphemeralFactory;
  let s3Service: S3Service;
  let pool: Pool;

  let adminToken: string;
  let projectId: string;
  let datasetId: string;
  let dataSourceId: string;
  const s3KeysToCleanup: string[] = [];
  const enqueuedJobs: Array<{
    name: string;
    payload: IntakeJobPayload;
    opts: Record<string, unknown> | undefined;
  }> = [];

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    pool = new Pool({ connectionString: testDb.databaseUrl });

    const mockQueueProducer = {
      enqueueDataHeavy: jest.fn(
        async (name: string, payload: IntakeJobPayload, opts?: Record<string, unknown>) => {
          enqueuedJobs.push({ name, payload, opts });
          return `${String(opts?.jobId ?? 'mock-job')}-${testDb.dbName}`;
        },
      ),
      enqueueTransformExec: jest.fn(async () => 'mock-tx'),
      enqueueMaintenance: jest.fn(async () => 'mock-maint'),
    };

    const apiModuleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DatabaseService)
      .useFactory({ factory: () => new DatabaseService({ connectionString: testDb.databaseUrl }) })
      .overrideProvider(QueueProducerService)
      .useValue(mockQueueProducer)
      .compile();

    app = apiModuleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    await app.init();

    // Verify WorkerAppModule compiles cleanly with DatabaseService overridden (HLD-2C: 0 controllers)
    workerModuleRef = await Test.createTestingModule({
      imports: [WorkerAppModule],
    })
      .overrideProvider(DatabaseService)
      .useFactory({ factory: () => new DatabaseService({ connectionString: testDb.databaseUrl }) })
      .compile();

    workerService = workerModuleRef.get(IntakeWorkerService);
    expect(workerModuleRef.get(DataHeavyProcessor)).toBeDefined();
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
        .send({ code: 'ORG_PIPE', name: 'Org Pipeline' })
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
        .send({ organizationId: org.id, code: 'PROJ_PIPE', name: 'Project Pipeline' })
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
        .send({ projectId, code: 'DS_PIPE', name: 'Pipeline Dataset', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id;

    dataSourceId = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: 'SRC_ERP', name: 'ERP Source', sourceType: 'ERP_EXPORT' })
        .expect(201)
    ).body.data.id;

    const warnRule = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/validation-rules`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code: 'WARN_CODE_LEN',
          name: 'Warn Code Length',
          fieldName: 'code',
          ruleType: ValidationRuleType.STRING_LENGTH,
          severity: ValidationSeverity.WARNING,
          ruleConfig: { minLength: 3, maxLength: 20 },
        })
        .expect(201)
    ).body.data;

    const schema = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fieldsDefinition: [
            { name: 'code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'qty', dataType: SchemaFieldDataType.INTEGER, nullable: false, required: true },
          ],
          businessKeyColumns: ['code'],
          validationRuleVersionIds: [warnRule.latestVersion.id],
        })
        .expect(201)
    ).body.data;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${schema.id}/activate`)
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

  it('processes valid CSV and valid XLSX end-to-end into VALID without creating reconciliations', async () => {
    // 1. Valid CSV
    enqueuedJobs.length = 0;
    const csvBuf = Buffer.from('code,qty\nITEM01,10\nITEM02,25\n', 'utf8');
    const csvRes = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/imports`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `pipe-csv-${randomUUID()}`)
      .field('dataSourceId', dataSourceId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', csvBuf, 'valid.csv')
      .expect(202);

    expect(csvRes.body.data.status).toBe('QUEUED');
    expect(csvRes.body.data.batch.status).toBe(DataBatchStatus.UPLOADED);
    expect(enqueuedJobs).toHaveLength(1);
    expect(enqueuedJobs[0]!.name).toBe(INTAKE_PROCESS_BATCH_JOB);
    expect(enqueuedJobs[0]!.opts).toMatchObject({
      jobId: csvRes.body.data.jobId,
      attempts: 3,
      backoff: { type: 'dmgw-intake' },
    });

    const csvBatchId = csvRes.body.data.resourceId as string;
    const csvAuditUpload = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'data_batch' AND resource_id = $1 AND action = 'BATCH_UPLOADED'`,
      [csvBatchId],
    );
    expect(csvAuditUpload.rowCount).toBe(1);

    const csvWorkerOut = await workerService.processBatch(enqueuedJobs[0]!.payload, {
      jobId: csvRes.body.data.jobId,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    expect(csvWorkerOut).toMatchObject({
      batchId: csvBatchId,
      status: DataBatchStatus.VALID,
      errorCount: 0,
      warningCount: 0,
    });
    await trackBatchS3Keys(csvBatchId);

    // Verify temp jobDir cleaned up
    await expect(fs.access(duckdbFactory.getJobDir(csvRes.body.data.jobId))).rejects.toThrow();

    // Verify DB & API readouts
    const getCsv = await request(app.getHttpServer())
      .get(`/api/v1/imports/${csvBatchId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(getCsv.body.data.status).toBe(DataBatchStatus.VALID);
    expect(getCsv.body.data.latestValidationRun.status).toBe(ValidationRunStatus.PASSED);
    expect(getCsv.body.data.profile.totalRecords).toBe(2);
    expect(getCsv.body.data.profile.duplicateBkCount).toBe(0);
    expect(getCsv.body.data.profile.columnStats).toHaveLength(2);

    const csvAuditVal = await pool.query(
      `SELECT actor_type FROM audit_events WHERE resource_type = 'data_batch' AND resource_id = $1 AND action = 'BATCH_VALIDATED'`,
      [csvBatchId],
    );
    expect(csvAuditVal.rows[0]?.actor_type).toBe(AuditActorType.SYSTEM);

    // SM-1A: 0 rows in reconciliations
    const recCount = await pool.query(`SELECT COUNT(*)::int AS cnt FROM reconciliations`);
    expect(recCount.rows[0]?.cnt).toBe(0);

    // 2. Valid XLSX
    enqueuedJobs.length = 0;
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Data');
    sheet.addRow(['code', 'qty']);
    sheet.addRow(['XLSX01', 100]);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const xlsxRes = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/imports`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `pipe-xlsx-${randomUUID()}`)
      .field('dataSourceId', dataSourceId)
      .field('importMode', ImportMode.DELTA_IMPORT)
      .attach('file', xlsxBuf, 'valid.xlsx')
      .expect(202);

    const xlsxBatchId = xlsxRes.body.data.resourceId as string;
    const xlsxOut = await workerService.processBatch(enqueuedJobs[0]!.payload, {
      jobId: xlsxRes.body.data.jobId,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    expect(xlsxOut.status).toBe(DataBatchStatus.VALID);
    await trackBatchS3Keys(xlsxBatchId);
    await expect(fs.access(duckdbFactory.getJobDir(xlsxRes.body.data.jobId))).rejects.toThrow();
  });

  it('marks batch VALID with warnings when only WARNING-severity rules fail', async () => {
    enqueuedJobs.length = 0;
    const warnCsv = Buffer.from('code,qty\nAB,15\n', 'utf8'); // 'AB' < minLength 3 (WARNING)
    const res = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/imports`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `pipe-warn-${randomUUID()}`)
      .field('dataSourceId', dataSourceId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', warnCsv, 'warn.csv')
      .expect(202);

    const batchId = res.body.data.resourceId as string;
    const out = await workerService.processBatch(enqueuedJobs[0]!.payload, {
      jobId: res.body.data.jobId,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    await trackBatchS3Keys(batchId);

    expect(out.status).toBe(DataBatchStatus.VALID);
    expect(out.errorCount).toBe(0);
    expect(out.warningCount).toBe(1);

    const profRes = await request(app.getHttpServer())
      .get(`/api/v1/imports/${batchId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(profRes.body.data.latestValidationRun.status).toBe(ValidationRunStatus.PASSED);
    expect(profRes.body.data.latestValidationRun.errorCount).toBe(0);
    expect(profRes.body.data.latestValidationRun.errorSummary.totalWarnings).toBe(1);
  });

  it('marks corrupt XLSX as terminal FAILED with UnrecoverableError, BATCH_FAILED audit, and cleans jobDir', async () => {
    enqueuedJobs.length = 0;
    const corruptXlsx = Buffer.from('NOT_A_VALID_ZIP_XLSX_FILE', 'utf8');
    const res = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/imports`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', `pipe-corrupt-${randomUUID()}`)
      .field('dataSourceId', dataSourceId)
      .field('importMode', ImportMode.FULL_IMPORT)
      .attach('file', corruptXlsx, 'corrupt.xlsx')
      .expect(202);

    const batchId = res.body.data.resourceId as string;
    await expect(
      workerService.processBatch(enqueuedJobs[0]!.payload, {
        jobId: res.body.data.jobId,
        attemptsMade: 0,
        maxAttempts: 3,
      }),
    ).rejects.toThrow(UnrecoverableError);

    await trackBatchS3Keys(batchId);
    await expect(fs.access(duckdbFactory.getJobDir(res.body.data.jobId))).rejects.toThrow();

    const batchRow = await pool.query<{ status: string }>(
      `SELECT status FROM data_batches WHERE id = $1`,
      [batchId],
    );
    expect(batchRow.rows[0]?.status).toBe(DataBatchStatus.FAILED);

    const auditFail = await pool.query(
      `SELECT action FROM audit_events WHERE resource_type = 'data_batch' AND resource_id = $1 AND action = 'BATCH_FAILED'`,
      [batchId],
    );
    expect(auditFail.rowCount).toBe(1);
  });
});
