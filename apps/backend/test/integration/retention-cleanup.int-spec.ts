import { createHash, randomUUID } from 'node:crypto';
import {
  ArtifactCleanupReason,
  ArtifactCleanupStatus,
  AuditActorType,
  RoleCode,
  SchemaFieldDataType,
  SystemConfigKey,
} from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { getEnv } from '../../src/core/config/env';
import { DatabaseService } from '../../src/core/infrastructure/database/database.service';
import { QueueProducerService } from '../../src/core/infrastructure/queue/queue.module';
import { ArtifactCleanupService } from '../../src/core/infrastructure/s3/artifact-cleanup.service';
import { S3Service } from '../../src/core/infrastructure/s3/s3.module';
import { RetentionCleanupService } from '../../src/worker/retention-cleanup.service';
import { WorkerAppModule } from '../../src/worker.module';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

jest.setTimeout(120_000);

const MS_PER_DAY = 86_400_000;

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * MS_PER_DAY);
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

describe('90-Day Retention Cleanup Cron & Immutable Official Data Guard (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let retentionService: RetentionCleanupService;
  let artifactCleanupService: ArtifactCleanupService;
  let s3Service: S3Service;
  let pool: Pool;

  let adminToken: string;
  let orgId: string;
  let projectAId: string;
  let projectBId: string;
  let userId: string;

  const s3KeysToCleanup: string[] = [];

  async function uploadDummyS3(suffix: string, payload: string): Promise<string> {
    const key = `tests/${testDb.dbName}/retention/${suffix}-${randomUUID()}.txt`;
    await s3Service.uploadStream(key, Buffer.from(payload, 'utf8'), 'text/plain');
    s3KeysToCleanup.push(key);
    return key;
  }

  async function seedProjectFixture(params: {
    projectId: string;
    codePrefix: string;
    now: Date;
    includeActiveRunningLog: boolean;
  }) {
    const { projectId, codePrefix, now, includeActiveRunningLog } = params;
    const old125d = daysAgo(now, 125);

    // Dataset + Active Schema + DataSource
    const datasetId = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId,
          code: `DS_${codePrefix}`,
          name: `Dataset ${codePrefix}`,
          domainType: 'MASTER',
        })
        .expect(201)
    ).body.data.id as string;

    const schemaId = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${datasetId}/schemas`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          businessKeyColumns: ['id'],
          fieldsDefinition: [
            { name: 'id', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
          ],
        })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${datasetId}/schemas/${schemaId}/activate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const dataSourceId = (
      await request(app.getHttpServer())
        .post('/api/v1/data-sources')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId,
          code: `SRC_${codePrefix}`,
          name: `Source ${codePrefix}`,
          sourceType: 'ERP_EXPORT',
        })
        .expect(201)
    ).body.data.id as string;

    // Pipeline + Transformer node + Transformation + Version
    const pipelineId = (
      await request(app.getHttpServer())
        .post('/api/v1/pipelines')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ projectId, code: `PIPE_${codePrefix}`, name: `Pipeline ${codePrefix}` })
        .expect(201)
    ).body.data.id as string;

    const pvRes = await pool.query<{ id: string }>(
      `SELECT id FROM pipeline_versions WHERE pipeline_id = $1 LIMIT 1`,
      [pipelineId],
    );
    const pipelineVersionId = pvRes.rows[0]!.id;

    const nodeRes = await pool.query<{ id: string }>(
      `INSERT INTO pipeline_nodes (pipeline_id, node_key, node_type, name)
       VALUES ($1, 't1', 'TRANSFORMER_NODE', 'Transformer 1') RETURNING id`,
      [pipelineId],
    );
    const transformerNodeId = nodeRes.rows[0]!.id;

    const runtimeImgRes = await pool.query<{ id: string; image_tag: string }>(
      `SELECT id, image_tag FROM runtime_images LIMIT 1`,
    );
    const runtimeImageId = runtimeImgRes.rows[0]!.id;
    const runtimeImageTag = runtimeImgRes.rows[0]!.image_tag;

    const transRes = await pool.query<{ id: string }>(
      `INSERT INTO transformations (transformer_node_id, created_by) VALUES ($1, $2) RETURNING id`,
      [transformerNodeId, userId],
    );
    const tvRes = await pool.query<{ id: string }>(
      `INSERT INTO transformation_versions
         (transformation_id, version_number, source_code, runtime_image_id, runtime_image_tag, dependency_manifest, input_contract, output_contract, created_by)
       VALUES ($1, 1, 'def transform(i, c): return {}', $2, $3, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, $4)
       RETURNING id`,
      [transRes.rows[0]!.id, runtimeImageId, runtimeImageTag, userId],
    );
    const transformationVersionId = tvRes.rows[0]!.id;

    // Seed terminal transformation_runs (SUCCESS) with logs at 10d, 45d, 95d
    const logIds: Record<'d10' | 'd45' | 'd95', string> = { d10: '', d45: '', d95: '' };
    const ages: Array<['d10' | 'd45' | 'd95', number]> = [
      ['d10', 10],
      ['d45', 45],
      ['d95', 95],
    ];
    for (const [label, ageDays] of ages) {
      const ts = daysAgo(now, ageDays);
      const runRow = await pool.query<{ id: string }>(
        `INSERT INTO transformation_runs
           (pipeline_version_id, transformer_node_id, transformation_version_id, run_mode, status,
            input_versions_snapshot, triggered_by, queued_at, started_at, completed_at, updated_at)
         VALUES ($1, $2, $3, 'EXECUTE', 'SUCCESS', '{}'::jsonb, $4, $5, $5, $5, $5)
         RETURNING id`,
        [pipelineVersionId, transformerNodeId, transformationVersionId, userId, ts],
      );
      const logRow = await pool.query<{ id: string }>(
        `INSERT INTO transformation_run_logs (transformation_run_id, seq_offset, stream_type, content, created_at)
         VALUES ($1, 1, 'STDOUT', $2, $3) RETURNING id`,
        [runRow.rows[0]!.id, `log-${codePrefix}-${label}`, ts],
      );
      logIds[label] = logRow.rows[0]!.id;
    }

    // Optional active RUNNING run with 95d log (must stay untouched!)
    let activeRunningLogId: string | null = null;
    if (includeActiveRunningLog) {
      const ts95 = daysAgo(now, 95);
      const activeRun = await pool.query<{ id: string }>(
        `INSERT INTO transformation_runs
           (pipeline_version_id, transformer_node_id, transformation_version_id, run_mode, status,
            input_versions_snapshot, triggered_by, queued_at, started_at, updated_at)
         VALUES ($1, $2, $3, 'EXECUTE', 'RUNNING', '{}'::jsonb, $4, $5, $5, $5)
         RETURNING id`,
        [pipelineVersionId, transformerNodeId, transformationVersionId, userId, ts95],
      );
      const activeLog = await pool.query<{ id: string }>(
        `INSERT INTO transformation_run_logs (transformation_run_id, seq_offset, stream_type, content, created_at)
         VALUES ($1, 1, 'STDOUT', 'active-running-log-95d', $2) RETURNING id`,
        [activeRun.rows[0]!.id, ts95],
      );
      activeRunningLogId = activeLog.rows[0]!.id;
    }

    // Immutable official data backdated >120d
    const rawFileKey = await uploadDummyS3(`${codePrefix}-raw-125d`, 'id\n1\n');
    const batchRow = await pool.query<{ id: string }>(
      `INSERT INTO data_batches
         (dataset_id, data_source_id, schema_version_id, import_mode, original_file_name, file_format,
          file_size_bytes, file_checksum, raw_file_s3_key, record_count, status, uploaded_by, uploaded_at, updated_at)
       VALUES ($1, $2, $3, 'FULL_IMPORT', 'raw.csv', 'CSV', 5, $4, $5, 1, 'VALID', $6, $7, $7)
       RETURNING id`,
      [datasetId, dataSourceId, schemaId, sha256Hex('id\n1\n'), rawFileKey, userId, old125d],
    );
    const dataBatchId = batchRow.rows[0]!.id;

    const csRow = await pool.query<{ id: string }>(
      `INSERT INTO change_sets (dataset_id, schema_version_id, status, created_by, created_at, updated_at)
       VALUES ($1, $2, 'DRAFT', $3, $4, $4) RETURNING id`,
      [datasetId, schemaId, userId, old125d],
    );
    const changeSetId = csRow.rows[0]!.id;

    const crRow = await pool.query<{ id: string }>(
      `INSERT INTO change_requests
         (dataset_id, schema_version_id, source_type, status, request_reason, requester_id, created_at, updated_at)
       VALUES ($1, $2, 'MANUAL', 'APPLIED', 'Official 125d CR', $3, $4, $4) RETURNING id`,
      [datasetId, schemaId, userId, old125d],
    );
    const changeRequestId = crRow.rows[0]!.id;

    const versionParquetKey = await uploadDummyS3(`${codePrefix}-ver-125d`, 'parquet-bytes-125d');
    const verRow = await pool.query<{ id: string }>(
      `INSERT INTO dataset_versions
         (dataset_id, version_number, schema_version_id, status, operation_type, source_change_request_id,
          s3_key, content_hash, record_count, change_summary, created_by, created_at)
       VALUES ($1, 1, $2, 'PUBLISHED', 'CR_APPLY', $3, $4, $5, 1, '{}'::jsonb, $6, $7)
       RETURNING id`,
      [
        datasetId,
        schemaId,
        changeRequestId,
        versionParquetKey,
        sha256Hex('parquet-bytes-125d'),
        userId,
        old125d,
      ],
    );
    const datasetVersionId = verRow.rows[0]!.id;

    const execRunRow = await pool.query<{ id: string }>(
      `INSERT INTO transformation_runs
         (pipeline_version_id, transformer_node_id, transformation_version_id, run_mode, status,
          input_versions_snapshot, triggered_by, queued_at, started_at, completed_at, updated_at)
       VALUES ($1, $2, $3, 'EXECUTE', 'SUCCESS', '{}'::jsonb, $4, $5, $5, $5, $5)
       RETURNING id`,
      [pipelineVersionId, transformerNodeId, transformationVersionId, userId, old125d],
    );
    const execRow = await pool.query<{ id: string }>(
      `INSERT INTO executions
         (source_run_id, pipeline_version_id, transformer_node_id, transformation_version_id,
          runtime_image_tag, dependency_manifest, published_by, published_at)
       VALUES ($1, $2, $3, $4, $5, '{}'::jsonb, $6, $7) RETURNING id`,
      [
        execRunRow.rows[0]!.id,
        pipelineVersionId,
        transformerNodeId,
        transformationVersionId,
        runtimeImageTag,
        userId,
        old125d,
      ],
    );
    const executionId = execRow.rows[0]!.id;

    const deliveryArtifactKey = await uploadDummyS3(`${codePrefix}-del-125d`, 'export-bytes-125d');
    const delRow = await pool.query<{ id: string }>(
      `INSERT INTO deliveries
         (dataset_id, dataset_version_id, export_format, status, exported_by, exported_at, completed_at, updated_at)
       VALUES ($1, $2, 'CSV', 'COMPLETED', $3, $4, $4, $4) RETURNING id`,
      [datasetId, datasetVersionId, userId, old125d],
    );
    const deliveryId = delRow.rows[0]!.id;
    const delArtRow = await pool.query<{ id: string }>(
      `INSERT INTO delivery_artifacts
         (delivery_id, file_name, s3_key, file_size_bytes, file_checksum, record_count, created_at)
       VALUES ($1, 'old.csv', $2, 17, $3, 1, $4) RETURNING id`,
      [deliveryId, deliveryArtifactKey, sha256Hex('export-bytes-125d'), old125d],
    );

    const auditRow = await pool.query<{ id: string }>(
      `INSERT INTO audit_events
         (organization_id, project_id, actor_type, actor_id, action, resource_type, resource_id, created_at)
       VALUES ($1, $2, 'USER', $3, 'OFFICIAL_OLD_EVENT', 'DATASET', $4, $5) RETURNING id`,
      [orgId, projectId, userId, datasetId, old125d],
    );

    // Terminal validation_runs (DATA_BATCH FAILED + CHANGE_SET FAILED) at 10d, 45d, 95d with real S3 error reports
    const valRuns: Record<
      'd10' | 'd45' | 'd95',
      { batchRunId: string; batchKey: string; csRunId: string; csKey: string }
    > = {
      d10: { batchRunId: '', batchKey: '', csRunId: '', csKey: '' },
      d45: { batchRunId: '', batchKey: '', csRunId: '', csKey: '' },
      d95: { batchRunId: '', batchKey: '', csRunId: '', csKey: '' },
    };

    for (const [label, ageDays] of ages) {
      const ts = daysAgo(now, ageDays);
      const batchKey = await uploadDummyS3(`${codePrefix}-err-batch-${label}`, `err-batch-${label}`);
      const csKey = await uploadDummyS3(`${codePrefix}-err-cs-${label}`, `err-cs-${label}`);

      const bVal = await pool.query<{ id: string }>(
        `INSERT INTO validation_runs
           (dataset_id, schema_version_id, target_type, data_batch_id, status, error_count,
            error_summary, error_report_s3_key, executed_at, completed_at)
         VALUES ($1, $2, 'DATA_BATCH', $3, 'FAILED', 2, $4::jsonb, $5, $6, $6) RETURNING id`,
        [
          datasetId,
          schemaId,
          dataBatchId,
          JSON.stringify({ summary: `batch-${label}` }),
          batchKey,
          ts,
        ],
      );
      const csVal = await pool.query<{ id: string }>(
        `INSERT INTO validation_runs
           (dataset_id, schema_version_id, target_type, change_set_id, status, error_count,
            error_summary, error_report_s3_key, executed_at, completed_at)
         VALUES ($1, $2, 'CHANGE_SET', $3, 'FAILED', 1, $4::jsonb, $5, $6, $6) RETURNING id`,
        [
          datasetId,
          schemaId,
          changeSetId,
          JSON.stringify({ summary: `cs-${label}` }),
          csKey,
          ts,
        ],
      );

      valRuns[label] = {
        batchRunId: bVal.rows[0]!.id,
        batchKey,
        csRunId: csVal.rows[0]!.id,
        csKey,
      };
    }

    return {
      logIds,
      activeRunningLogId,
      valRuns,
      official: {
        dataBatchId,
        rawFileKey,
        datasetVersionId,
        versionParquetKey,
        changeRequestId,
        changeSetId,
        executionId,
        deliveryId,
        deliveryArtifactId: delArtRow.rows[0]!.id,
        deliveryArtifactKey,
        auditEventId: auditRow.rows[0]!.id,
      },
    };
  }

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    pool = new Pool({ connectionString: testDb.databaseUrl });
    userId = testDb.bootstrapAdminId;

    const mockQueueProducer = {
      enqueueDataHeavy: jest.fn(async () => 'mock-dh'),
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

    retentionService = workerModuleRef.get(RetentionCleanupService);
    artifactCleanupService = workerModuleRef.get(ArtifactCleanupService);
    s3Service = workerModuleRef.get(S3Service);

    const env = getEnv();
    adminToken = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: env.BOOTSTRAP_ADMIN_EMAIL, password: env.BOOTSTRAP_ADMIN_PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;

    const roles = (
      await request(app.getHttpServer())
        .get('/api/v1/roles')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200)
    ).body.data as Array<{ id: string; code: string }>;
    const roleId = (code: RoleCode) => roles.find((r) => r.code === code)!.id;

    orgId = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ORG_P8_RET', name: 'Phase 8 Retention Org' })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId, roleIds: [roleId(RoleCode.ORG_ADMIN)] })
      .expect(201);

    projectAId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_RET_30D', name: 'Retention 30d' })
        .expect(201)
    ).body.data.id as string;

    projectBId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_RET_90D', name: 'Retention 90d Default' })
        .expect(201)
    ).body.data.id as string;

    for (const pid of [projectAId, projectBId]) {
      await request(app.getHttpServer())
        .post(`/api/v1/projects/${pid}/members`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userId, roleIds: [roleId(RoleCode.PROJECT_ADMIN)] })
        .expect(201);
    }

    // Override Project A retention.days = 30; keep Project B at default 90
    await request(app.getHttpServer())
      .patch(`/api/v1/projects/${projectAId}/config`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ configs: [{ configKey: SystemConfigKey.RETENTION_DAYS, configValue: 30 }] })
      .expect(200);
  });

  afterAll(async () => {
    if (s3Service) {
      for (const key of new Set(s3KeysToCleanup)) {
        await s3Service.deleteObject(key).catch(() => undefined);
      }
    }
    if (workerModuleRef) await workerModuleRef.close();
    if (pool) await pool.end();
    if (app) await app.close();
    if (testDb) await testDb.cleanup();
  });

  it('purges only expired logs & error reports per project retention.days, preserves official >120d data, sweeps MinIO & is idempotent', async () => {
    const now = new Date();
    const fixA = await seedProjectFixture({
      projectId: projectAId,
      codePrefix: 'A',
      now,
      includeActiveRunningLog: true,
    });
    const fixB = await seedProjectFixture({
      projectId: projectBId,
      codePrefix: 'B',
      now,
      includeActiveRunningLog: false,
    });

    // Run 1: RetentionCleanupService.runRetentionCleanup(now)
    const summary1 = await retentionService.runRetentionCleanup(now);
    expect(summary1.failedProjectCount).toBe(0);
    expect(summary1.totalDeletedRunLogs).toBe(3); // Proj A (45d + 95d) + Proj B (95d)
    expect(summary1.totalQueuedErrorReports).toBe(6); // Proj A (45d*2 + 95d*2) + Proj B (95d*2)

    // Verify transformation_run_logs deletions & preservations
    const remainingLogs = await pool.query<{ id: string }>(
      `SELECT id FROM transformation_run_logs`,
    );
    const remainingLogIds = new Set(remainingLogs.rows.map((r) => r.id));

    // Project A (30d): 10d kept, active RUNNING 95d kept; 45d & 95d terminal deleted
    expect(remainingLogIds.has(fixA.logIds.d10)).toBe(true);
    expect(remainingLogIds.has(fixA.activeRunningLogId!)).toBe(true);
    expect(remainingLogIds.has(fixA.logIds.d45)).toBe(false);
    expect(remainingLogIds.has(fixA.logIds.d95)).toBe(false);

    // Project B (90d): 10d & 45d kept; only 95d deleted
    expect(remainingLogIds.has(fixB.logIds.d10)).toBe(true);
    expect(remainingLogIds.has(fixB.logIds.d45)).toBe(true);
    expect(remainingLogIds.has(fixB.logIds.d95)).toBe(false);

    // Verify validation_runs rows & error_summary remain intact, while expired error_report_s3_key is cleared
    const valRows = await pool.query<{
      id: string;
      error_report_s3_key: string | null;
      error_summary: Record<string, unknown> | null;
    }>(`SELECT id, error_report_s3_key, error_summary FROM validation_runs`);
    const valById = new Map(valRows.rows.map((r) => [r.id, r]));

    const expiredRuns = [
      fixA.valRuns.d45.batchRunId,
      fixA.valRuns.d45.csRunId,
      fixA.valRuns.d95.batchRunId,
      fixA.valRuns.d95.csRunId,
      fixB.valRuns.d95.batchRunId,
      fixB.valRuns.d95.csRunId,
    ];
    for (const id of expiredRuns) {
      expect(valById.get(id)?.error_report_s3_key).toBeNull();
      expect(valById.get(id)?.error_summary).toBeTruthy();
    }

    const keptRuns = [
      [fixA.valRuns.d10.batchRunId, fixA.valRuns.d10.batchKey],
      [fixA.valRuns.d10.csRunId, fixA.valRuns.d10.csKey],
      [fixB.valRuns.d10.batchRunId, fixB.valRuns.d10.batchKey],
      [fixB.valRuns.d10.csRunId, fixB.valRuns.d10.csKey],
      [fixB.valRuns.d45.batchRunId, fixB.valRuns.d45.batchKey],
      [fixB.valRuns.d45.csRunId, fixB.valRuns.d45.csKey],
    ] as const;
    for (const [id, expectedKey] of keptRuns) {
      expect(valById.get(id)?.error_report_s3_key).toBe(expectedKey);
    }

    // Verify pending_artifact_cleanups queued with RETENTION_EXPIRED
    const queuedCleanups = await pool.query<{
      s3_key: string;
      reason_type: string;
      status: string;
    }>(`SELECT s3_key, reason_type, status FROM pending_artifact_cleanups`);
    expect(queuedCleanups.rowCount).toBe(6);
    const expiredS3Keys = [
      fixA.valRuns.d45.batchKey,
      fixA.valRuns.d45.csKey,
      fixA.valRuns.d95.batchKey,
      fixA.valRuns.d95.csKey,
      fixB.valRuns.d95.batchKey,
      fixB.valRuns.d95.csKey,
    ];
    expect(queuedCleanups.rows.map((r) => r.s3_key)).toEqual(
      expect.arrayContaining(expiredS3Keys),
    );
    for (const r of queuedCleanups.rows) {
      expect(r.reason_type).toBe(ArtifactCleanupReason.RETENTION_EXPIRED);
      expect(r.status).toBe(ArtifactCleanupStatus.PENDING);
    }

    // Verify RETENTION_CLEANUP_COMPLETED SYSTEM audit events created for both projects
    const auditEvents = await pool.query<{ project_id: string; actor_type: string }>(
      `SELECT project_id, actor_type FROM audit_events WHERE action = 'RETENTION_CLEANUP_COMPLETED'`,
    );
    expect(auditEvents.rowCount).toBe(2);
    expect(auditEvents.rows.map((r) => r.project_id)).toEqual(
      expect.arrayContaining([projectAId, projectBId]),
    );
    for (const a of auditEvents.rows) {
      expect(a.actor_type).toBe(AuditActorType.SYSTEM);
    }

    // Sweep pending cleanups -> deletes expired error reports in MinIO & marks CLEANED
    const sweepRes = await artifactCleanupService.sweepPendingCleanups();
    expect(sweepRes).toEqual({ cleaned: 6, failed: 0, deadLettered: 0 });

    const afterSweep = await pool.query<{ status: string }>(
      `SELECT status FROM pending_artifact_cleanups`,
    );
    for (const r of afterSweep.rows) {
      expect(r.status).toBe(ArtifactCleanupStatus.CLEANED);
    }

    // Expired error reports no longer exist in MinIO
    for (const key of expiredS3Keys) {
      await expect(s3Service.downloadStream(key)).rejects.toThrow();
    }

    // Non-expired error reports AND ALL >120d immutable official S3 objects STILL download cleanly
    const keptS3Keys = [
      ...keptRuns.map(([, k]) => k),
      fixA.official.rawFileKey,
      fixA.official.versionParquetKey,
      fixA.official.deliveryArtifactKey,
      fixB.official.rawFileKey,
      fixB.official.versionParquetKey,
      fixB.official.deliveryArtifactKey,
    ];
    for (const key of keptS3Keys) {
      const stream = await s3Service.downloadStream(key);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
      }
      expect(Buffer.concat(chunks).length).toBeGreaterThan(0);
    }

    // All >120d immutable official DB rows remain intact
    for (const fix of [fixA, fixB]) {
      const checks = await Promise.all([
        pool.query(`SELECT id FROM data_batches WHERE id = $1`, [fix.official.dataBatchId]),
        pool.query(`SELECT id FROM dataset_versions WHERE id = $1`, [fix.official.datasetVersionId]),
        pool.query(`SELECT id FROM change_requests WHERE id = $1`, [fix.official.changeRequestId]),
        pool.query(`SELECT id FROM change_sets WHERE id = $1`, [fix.official.changeSetId]),
        pool.query(`SELECT id FROM executions WHERE id = $1`, [fix.official.executionId]),
        pool.query(`SELECT id FROM deliveries WHERE id = $1`, [fix.official.deliveryId]),
        pool.query(`SELECT id FROM delivery_artifacts WHERE id = $1`, [
          fix.official.deliveryArtifactId,
        ]),
        pool.query(`SELECT id FROM audit_events WHERE id = $1`, [fix.official.auditEventId]),
      ]);
      for (const c of checks) {
        expect(c.rowCount).toBe(1);
      }
    }

    // Idempotency (CONFLICT-34 refinement #2): 2nd consecutive run is a complete no-op
    const summary2 = await retentionService.runRetentionCleanup(now);
    expect(summary2.totalDeletedRunLogs).toBe(0);
    expect(summary2.totalQueuedErrorReports).toBe(0);

    const cleanupCountAfter = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM pending_artifact_cleanups`,
    );
    expect(cleanupCountAfter.rows[0]!.cnt).toBe(6);

    const auditCountAfter = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM audit_events WHERE action = 'RETENTION_CLEANUP_COMPLETED'`,
    );
    expect(auditCountAfter.rows[0]!.cnt).toBe(2);
  });
});
