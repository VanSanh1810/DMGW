import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  AuditActorType,
  DatasetVersionOperationType,
  DeliveryStatus,
  EXPORT_DELIVERY_JOB,
  ErrorCode,
  type ExportDeliveryJobPayload,
  ExportFormat,
  RoleCode,
  SchemaFieldDataType,
} from '@dmgw/shared';
import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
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
import { DatasetFacade } from '../../src/modules/dataset/facades/dataset.facade';
import { VersioningFacade } from '../../src/modules/versioning/facades/versioning.facade';
import { ExportWorkerService } from '../../src/modules/versioning/services/export-worker.service';
import { WorkerAppModule } from '../../src/worker.module';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

jest.setTimeout(120_000);

type TestUser = { id: string; email: string; fullName: string; token: string };

const binaryParser = (
  res: request.Response,
  callback: (err: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer | Uint8Array) =>
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
  );
  res.on('end', () => callback(null, Buffer.concat(chunks)));
  res.on('error', (err: Error) => callback(err, Buffer.alloc(0)));
};

describe('Export & Delivery E2E (XLSX, CSV, 0-Row, RBAC, Anti-IDOR & Retry) (Integration)', () => {
  let testDb: IsolatedTestDb;
  let app: INestApplication;
  let workerModuleRef: TestingModule;
  let exportWorker: ExportWorkerService;
  let duckDbFactory: DuckDbEphemeralFactory;
  let versioningFacade: VersioningFacade;
  let datasetFacade: DatasetFacade;
  let workerDbService: DatabaseService;
  let s3Service: S3Service;
  let pool: Pool;

  let adminToken: string;
  let orgId: string;
  let projectAId: string;
  let projectBId: string;
  let rolesByCode: Map<string, string>;

  let projAAdmin: TestUser;
  let projAOperator: TestUser;
  let projAApprover: TestUser;
  let projARequester: TestUser;
  let projBAdmin: TestUser;

  let ds1Id: string;
  let ds1SchemaId: string;
  let ds1V1Id: string;
  let ds1V1ContentHash: string;
  let ds1V2Id: string;

  let ds2Id: string;
  let ds2V1Id: string;

  let xlsxV1DeliveryId: string;

  const s3KeysToCleanup: string[] = [];
  const enqueuedJobs: Array<{
    name: string;
    payload: ExportDeliveryJobPayload;
    opts: Record<string, unknown> | undefined;
  }> = [];

  async function createProjectUser(
    email: string,
    fullName: string,
    targetProjectId: string,
    roleCodes: RoleCode[],
  ): Promise<TestUser> {
    const user = (
      await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ email, fullName, password: 'Password123!' })
        .expect(201)
    ).body.data as { id: string; email: string };

    const orgMember = (
      await request(app.getHttpServer())
        .post(`/api/v1/organizations/${orgId}/members`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ userId: user.id, roleIds: [rolesByCode.get(RoleCode.ORG_ADMIN)!] })
        .expect(201)
    ).body.data as { id: string };

    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/members/${orgMember.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roleIds: [] })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/projects/${targetProjectId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: user.id, roleIds: roleCodes.map((c) => rolesByCode.get(c)!) })
      .expect(201);

    const token = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'Password123!' })
        .expect(200)
    ).body.data.accessToken as string;

    return { id: user.id, email: user.email, fullName, token };
  }

  async function publishParquetVersion(params: {
    datasetId: string;
    schemaVersionId: string;
    parentVersionId: string | null;
    rowsSql: string;
    recordCount: number;
  }): Promise<{ versionId: string; contentHash: string; s3Key: string }> {
    const s3Key = `tests/${testDb.dbName}/exports-src/${params.datasetId}/${randomUUID()}.parquet`;
    const uploaded = await duckDbFactory.runWithEphemeralDb(
      `seed-exp-${params.datasetId}-${randomUUID().slice(0, 8)}-${testDb.dbName}`,
      async ({ conn, jobDir }) => {
        const parquetPath = path.join(jobDir, 'data.parquet');
        const escaped = parquetPath.replace(/\\/g, '/').replace(/'/g, "''");
        await conn.run(`COPY (${params.rowsSql}) TO '${escaped}' (FORMAT PARQUET);`);
        return s3Service.uploadFileFromPath(s3Key, parquetPath, 'application/octet-stream');
      },
    );
    s3KeysToCleanup.push(s3Key);

    const crId = (
      await request(app.getHttpServer())
        .post('/api/v1/change-requests')
        .set('Authorization', `Bearer ${projARequester.token}`)
        .send({ datasetId: params.datasetId, requestReason: 'Seed dataset version for export' })
        .expect(201)
    ).body.data.id as string;

    const published = await workerDbService.withTransaction(async (tx) => {
      const res = await versioningFacade.publishVersion(
        {
          datasetId: params.datasetId,
          parentVersionId: params.parentVersionId,
          schemaVersionId: params.schemaVersionId,
          operationType: DatasetVersionOperationType.CR_APPLY,
          sourceChangeRequestId: crId,
          s3Key,
          contentHash: uploaded.checksumSha256,
          recordCount: params.recordCount,
          changeSummary: { inserted: params.recordCount, updated: 0, deleted: 0 },
          createdBy: projAAdmin.id,
        },
        tx,
      );
      await datasetFacade.finalizePublishedVersionOnDataset(
        { datasetId: params.datasetId, newVersionId: res.version.id },
        tx,
      );
      return res;
    });

    return {
      versionId: published.version.id,
      contentHash: uploaded.checksumSha256,
      s3Key,
    };
  }

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    pool = new Pool({ connectionString: testDb.databaseUrl });

    const mockQueueProducer = {
      enqueueDataHeavy: jest.fn(
        async (name: string, payload: ExportDeliveryJobPayload, opts?: Record<string, unknown>) => {
          enqueuedJobs.push({ name, payload, opts });
          return String(opts?.jobId ?? 'mock-export');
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

    exportWorker = workerModuleRef.get(ExportWorkerService);
    duckDbFactory = workerModuleRef.get(DuckDbEphemeralFactory);
    versioningFacade = workerModuleRef.get(VersioningFacade);
    datasetFacade = workerModuleRef.get(DatasetFacade);
    workerDbService = workerModuleRef.get(DatabaseService);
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
    rolesByCode = new Map(roles.map((r) => [r.code, r.id]));

    orgId = (
      await request(app.getHttpServer())
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ code: 'ORG_P8_EXP', name: 'Phase 8 Export Org' })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: testDb.bootstrapAdminId, roleIds: [rolesByCode.get(RoleCode.ORG_ADMIN)!] })
      .expect(201);

    projectAId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_P8_A', name: 'Phase 8 Project A' })
        .expect(201)
    ).body.data.id as string;

    projectBId = (
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationId: orgId, code: 'PROJ_P8_B', name: 'Phase 8 Project B' })
        .expect(201)
    ).body.data.id as string;

    projAAdmin = await createProjectUser('p8-exp-admin@dmgw.local', 'P8 Admin A', projectAId, [
      RoleCode.PROJECT_ADMIN,
    ]);
    projAOperator = await createProjectUser('p8-exp-op@dmgw.local', 'P8 Operator A', projectAId, [
      RoleCode.DATA_OPERATOR,
    ]);
    projAApprover = await createProjectUser(
      'p8-exp-appr@dmgw.local',
      'P8 Approver A',
      projectAId,
      [RoleCode.APPROVER],
    );
    projARequester = await createProjectUser(
      'p8-exp-req@dmgw.local',
      'P8 Requester A',
      projectAId,
      [RoleCode.DATA_REQUESTER],
    );
    projBAdmin = await createProjectUser('p8-exp-admin-b@dmgw.local', 'P8 Admin B', projectBId, [
      RoleCode.PROJECT_ADMIN,
    ]);

    // Dataset 1 with Active Schema covering all 7 SchemaFieldDataTypes
    ds1Id = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${projAAdmin.token}`)
        .send({ projectId: projectAId, code: 'DS_EXP_ALL', name: 'Export All Types', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id as string;

    ds1SchemaId = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${ds1Id}/schemas`)
        .set('Authorization', `Bearer ${projAAdmin.token}`)
        .send({
          businessKeyColumns: ['code'],
          fieldsDefinition: [
            { name: 'code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
            { name: 'label', dataType: SchemaFieldDataType.STRING, nullable: true, required: false },
            { name: 'qty', dataType: SchemaFieldDataType.INTEGER, nullable: true, required: false },
            { name: 'price', dataType: SchemaFieldDataType.DECIMAL, nullable: true, required: false },
            { name: 'active', dataType: SchemaFieldDataType.BOOLEAN, nullable: true, required: false },
            { name: 'eff_date', dataType: SchemaFieldDataType.DATE, nullable: true, required: false },
            { name: 'created_ts', dataType: SchemaFieldDataType.TIMESTAMP, nullable: true, required: false },
            { name: 'meta', dataType: SchemaFieldDataType.JSON, nullable: true, required: false },
          ],
        })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds1Id}/schemas/${ds1SchemaId}/activate`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);

    // Publish v1 (2 rows: RFC-4180 tricky string, JSON object, all 7 types + NULL cells)
    const v1 = await publishParquetVersion({
      datasetId: ds1Id,
      schemaVersionId: ds1SchemaId,
      parentVersionId: null,
      recordCount: 2,
      rowsSql: [
        `SELECT`,
        `  'K-01'::VARCHAR AS code,`,
        `  'Acme, "Inc"'::VARCHAR AS label,`,
        `  42::INTEGER AS qty,`,
        `  19.95::DOUBLE AS price,`,
        `  TRUE::BOOLEAN AS active,`,
        `  DATE '2026-01-15' AS eff_date,`,
        `  TIMESTAMPTZ '2026-01-15 10:30:00+00' AS created_ts,`,
        `  '{"tier":"gold","count":2}'::VARCHAR AS meta`,
        `UNION ALL`,
        `SELECT`,
        `  'K-02'::VARCHAR AS code,`,
        `  NULL::VARCHAR AS label,`,
        `  0::INTEGER AS qty,`,
        `  0.5::DOUBLE AS price,`,
        `  FALSE::BOOLEAN AS active,`,
        `  DATE '2026-02-20' AS eff_date,`,
        `  TIMESTAMPTZ '2026-02-20 08:00:00+00' AS created_ts,`,
        `  NULL::VARCHAR AS meta`,
      ].join(' '),
    });
    ds1V1Id = v1.versionId;
    ds1V1ContentHash = v1.contentHash;

    // Publish real 0-row v2 (same 8 columns, 0 rows)
    const v2 = await publishParquetVersion({
      datasetId: ds1Id,
      schemaVersionId: ds1SchemaId,
      parentVersionId: ds1V1Id,
      recordCount: 0,
      rowsSql: [
        `SELECT`,
        `  ''::VARCHAR AS code,`,
        `  NULL::VARCHAR AS label,`,
        `  0::INTEGER AS qty,`,
        `  0.0::DOUBLE AS price,`,
        `  FALSE::BOOLEAN AS active,`,
        `  DATE '2026-01-01' AS eff_date,`,
        `  TIMESTAMP '2026-01-01 00:00:00' AS created_ts,`,
        `  NULL::VARCHAR AS meta`,
        `WHERE 1 = 0`,
      ].join(' '),
    });
    ds1V2Id = v2.versionId;

    // Dataset 2 with its own v1 for cross-dataset export guard
    ds2Id = (
      await request(app.getHttpServer())
        .post('/api/v1/datasets')
        .set('Authorization', `Bearer ${projAAdmin.token}`)
        .send({ projectId: projectAId, code: 'DS_EXP_OTHER', name: 'Other Dataset', domainType: 'MASTER' })
        .expect(201)
    ).body.data.id as string;

    const ds2SchemaId = (
      await request(app.getHttpServer())
        .post(`/api/v1/datasets/${ds2Id}/schemas`)
        .set('Authorization', `Bearer ${projAAdmin.token}`)
        .send({
          businessKeyColumns: ['code'],
          fieldsDefinition: [
            { name: 'code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
          ],
        })
        .expect(201)
    ).body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds2Id}/schemas/${ds2SchemaId}/activate`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .expect(200);

    const ds2V1 = await publishParquetVersion({
      datasetId: ds2Id,
      schemaVersionId: ds2SchemaId,
      parentVersionId: null,
      recordCount: 1,
      rowsSql: `SELECT 'O-01'::VARCHAR AS code`,
    });
    ds2V1Id = ds2V1.versionId;
  });

  afterAll(async () => {
    if (pool && s3Service) {
      const artifactKeys = await pool.query<{ k: string }>(
        `SELECT s3_key AS k FROM delivery_artifacts WHERE s3_key IS NOT NULL`,
      );
      for (const r of artifactKeys.rows) {
        if (r.k) s3KeysToCleanup.push(r.k);
      }
      for (const key of new Set(s3KeysToCleanup)) {
        await s3Service.deleteObject(key).catch(() => undefined);
      }
    }
    if (workerModuleRef) await workerModuleRef.close();
    if (pool) await pool.end();
    if (app) await app.close();
    if (testDb) await testDb.cleanup();
  });

  it('1. executes XLSX export E2E with idempotency, pre-completion 409, worker artifact, metadata, ExcelJS sheets & audit', async () => {
    enqueuedJobs.length = 0;
    const idemKey = `exp-xlsx-${randomUUID()}`;

    // (a) Trigger XLSX export -> 202 QUEUED
    const first = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ datasetVersionId: ds1V1Id, exportFormat: ExportFormat.XLSX })
      .expect(202);

    expect(first.body.data.status).toBe('QUEUED');
    xlsxV1DeliveryId = first.body.data.resourceId as string;
    expect(first.body.data.delivery.id).toBe(xlsxV1DeliveryId);
    expect(enqueuedJobs).toHaveLength(1);
    expect(enqueuedJobs[0]!.name).toBe(EXPORT_DELIVERY_JOB);

    // Replay same Idempotency-Key + payload -> identical deliveryId, 1 row in deliveries
    const replay = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ datasetVersionId: ds1V1Id, exportFormat: ExportFormat.XLSX })
      .expect(202);
    expect(replay.body.data.resourceId).toBe(xlsxV1DeliveryId);
    expect(replay.body.data.delivery.id).toBe(xlsxV1DeliveryId);

    const delCount = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM deliveries WHERE dataset_id = $1`,
      [ds1Id],
    );
    expect(delCount.rows[0]!.cnt).toBe(1);

    // Reuse same Idempotency-Key with CSV -> 409 IDEMPOTENCY_PAYLOAD_MISMATCH
    const mismatch = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', idemKey)
      .send({ datasetVersionId: ds1V1Id, exportFormat: ExportFormat.CSV })
      .expect(409);
    expect(mismatch.body.error.code).toBe(ErrorCode.IDEMPOTENCY_PAYLOAD_MISMATCH);

    // (b) Download before completion -> 409 INVALID_STATE_TRANSITION
    const premature = await request(app.getHttpServer())
      .get(`/api/v1/exports/${xlsxV1DeliveryId}/download`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(409);
    expect(premature.body.error.code).toBe(ErrorCode.INVALID_STATE_TRANSITION);

    // (c) Run ExportWorkerService.processExport
    const workerJobId = `export-xlsx-${testDb.dbName}`;
    const result = await exportWorker.processExport(enqueuedJobs[0]!.payload, {
      jobId: workerJobId,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    expect(result.status).toBe(DeliveryStatus.COMPLETED);
    expect(result.recordCount).toBe(2);
    expect(result.artifactId).toBeTruthy();

    // Temp job dir cleaned up
    await expect(fs.access(duckDbFactory.getJobDir(workerJobId))).rejects.toThrow();

    // delivery_artifacts persisted with 64-char hex SHA-256 & recordCount = 2
    const artRows = await pool.query<{
      file_checksum: string;
      record_count: number;
      s3_key: string;
    }>(`SELECT file_checksum, record_count, s3_key FROM delivery_artifacts WHERE delivery_id = $1`, [
      xlsxV1DeliveryId,
    ]);
    expect(artRows.rowCount).toBe(1);
    expect(artRows.rows[0]!.file_checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(artRows.rows[0]!.record_count).toBe(2);

    // DATASET_EXPORTED SYSTEM audit recorded
    const exportAudit = await pool.query<{ actor_type: string; action: string }>(
      `SELECT actor_type, action FROM audit_events WHERE resource_type = 'delivery' AND resource_id = $1 AND action = 'DATASET_EXPORTED'`,
      [xlsxV1DeliveryId],
    );
    expect(exportAudit.rowCount).toBe(1);
    expect(exportAudit.rows[0]!.actor_type).toBe(AuditActorType.SYSTEM);

    // (d) GET list & detail -> 9 SRS §12.2 fields & no s3Key leak
    const listRes = await request(app.getHttpServer())
      .get(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);
    expect(listRes.body.data).toHaveLength(1);

    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/exports/${xlsxV1DeliveryId}`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .expect(200);

    for (const dto of [listRes.body.data[0], detailRes.body.data]) {
      expect(dto).toMatchObject({
        id: xlsxV1DeliveryId,
        datasetId: ds1Id,
        datasetVersionId: ds1V1Id,
        versionContentHash: ds1V1ContentHash,
        exportFormat: ExportFormat.XLSX,
        status: DeliveryStatus.COMPLETED,
        exportedBy: projAOperator.id,
      });
      expect(dto.exportedAt).toBeTruthy();
      expect(dto.artifacts).toHaveLength(1);
      expect(dto.artifacts[0]).toMatchObject({
        fileChecksum: artRows.rows[0]!.file_checksum,
        recordCount: 2,
      });
      expect(dto.artifacts[0].fileName).toMatch(/\.xlsx$/);
      expect(Number(dto.artifacts[0].fileSizeBytes)).toBeGreaterThan(0);
      expect(dto.artifacts[0]).not.toHaveProperty('s3Key');
      expect(dto.artifacts[0]).not.toHaveProperty('s3_key');
    }

    // (e) Download XLSX -> verify headers, SHA-256, ExcelJS sheets & EXPORT_DOWNLOADED USER audit
    const dlRes = await request(app.getHttpServer())
      .get(`/api/v1/exports/${xlsxV1DeliveryId}/download`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);

    expect(dlRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(dlRes.headers['content-disposition']).toMatch(/^attachment; filename=".+\.xlsx"$/);
    expect(dlRes.headers['x-dmgw-delivery-id']).toBe(xlsxV1DeliveryId);
    expect(dlRes.headers['x-dmgw-dataset-version-id']).toBe(ds1V1Id);
    expect(dlRes.headers['x-dmgw-file-checksum']).toBe(artRows.rows[0]!.file_checksum);
    expect(dlRes.headers['x-dmgw-record-count']).toBe('2');

    const buf = dlRes.body as Buffer;
    const actualSha = createHash('sha256').update(buf).digest('hex');
    expect(actualSha).toBe(artRows.rows[0]!.file_checksum);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);

    const dataSheet = wb.getWorksheet('Data');
    expect(dataSheet).toBeDefined();
    expect(dataSheet!.rowCount).toBe(3);
    expect((dataSheet!.getRow(1).values as unknown[]).slice(1)).toEqual([
      'code',
      'label',
      'qty',
      'price',
      'active',
      'eff_date',
      'created_ts',
      'meta',
    ]);
    const row1 = (dataSheet!.getRow(2).values as unknown[]).slice(1);
    expect(row1[0]).toBe('K-01');
    expect(row1[1]).toBe('Acme, "Inc"');
    expect(row1[2]).toBe(42);
    expect(Number(row1[3])).toBeCloseTo(19.95, 2);
    expect(row1[4]).toBe(true);
    expect(String(row1[5])).toBe('2026-01-15');
    expect(String(row1[6])).toContain('2026-01-15T10:30:00');
    expect(String(row1[7])).not.toContain('[object Object]');
    expect(JSON.parse(String(row1[7]))).toEqual({ tier: 'gold', count: 2 });

    const row2 = (dataSheet!.getRow(3).values as unknown[]).slice(1);
    expect(row2[0]).toBe('K-02');
    expect(row2[1] ?? null).toBeNull();
    expect(row2[4]).toBe(false);
    expect(row2[7] ?? null).toBeNull();

    const metaSheet = wb.getWorksheet('_Delivery_Metadata');
    expect(metaSheet).toBeDefined();
    const metaMap = new Map<string, unknown>();
    metaSheet!.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      metaMap.set(String(row.getCell(1).value), row.getCell(2).value);
    });
    expect(metaMap.get('deliveryId')).toBe(xlsxV1DeliveryId);
    expect(metaMap.get('datasetVersionId')).toBe(ds1V1Id);
    expect(metaMap.get('versionContentHash')).toBe(ds1V1ContentHash);
    expect(metaMap.get('recordCount')).toBe(2);
    expect(metaMap.get('exportedBy')).toBe(projAOperator.id);

    const dlAudit = await pool.query<{ actor_type: string; actor_id: string }>(
      `SELECT actor_type, actor_id FROM audit_events WHERE resource_type = 'delivery' AND resource_id = $1 AND action = 'EXPORT_DOWNLOADED'`,
      [xlsxV1DeliveryId],
    );
    expect(dlAudit.rowCount).toBe(1);
    expect(dlAudit.rows[0]).toEqual({
      actor_type: AuditActorType.USER,
      actor_id: projAOperator.id,
    });
  });

  it('2. executes CSV export E2E with UTF-8 BOM, RFC-4180 escaping & valid JSON string', async () => {
    enqueuedJobs.length = 0;
    const res = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', `exp-csv-${randomUUID()}`)
      .send({ datasetVersionId: ds1V1Id, exportFormat: ExportFormat.CSV })
      .expect(202);
    const deliveryId = res.body.data.resourceId as string;

    const out = await exportWorker.processExport(enqueuedJobs[0]!.payload, {
      jobId: `export-csv-${testDb.dbName}`,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    expect(out.status).toBe(DeliveryStatus.COMPLETED);
    expect(out.recordCount).toBe(2);

    const dlRes = await request(app.getHttpServer())
      .get(`/api/v1/exports/${deliveryId}/download`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);

    const buf = dlRes.body as Buffer;
    // UTF-8 BOM (0xEF 0xBB 0xBF)
    expect(buf[0]).toBe(0xef);
    expect(buf[1]).toBe(0xbb);
    expect(buf[2]).toBe(0xbf);

    const text = buf.subarray(3).toString('utf8');
    const lines = text.trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('code,label,qty,price,active,eff_date,created_ts,meta');
    expect(lines[1]).toContain('"Acme, ""Inc"""');
    expect(lines[1]).not.toContain('[object Object]');
    expect(lines[1]).toContain('"{""tier"":""gold"",""count"":2}"');
    expect(lines[2]).toMatch(/^K-02,,0,0\.5,false,2026-02-20,/);
  });

  it('3. exports 0-row version (v2) as both XLSX and CSV with full header & recordCount = 0', async () => {
    // 0-row CSV
    enqueuedJobs.length = 0;
    const csvReq = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .set('Idempotency-Key', `exp-v2-csv-${randomUUID()}`)
      .send({ datasetVersionId: ds1V2Id, exportFormat: ExportFormat.CSV })
      .expect(202);
    const csvDeliveryId = csvReq.body.data.resourceId as string;

    const csvOut = await exportWorker.processExport(enqueuedJobs[0]!.payload, {
      jobId: `export-v2-csv-${testDb.dbName}`,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    expect(csvOut.status).toBe(DeliveryStatus.COMPLETED);
    expect(csvOut.recordCount).toBe(0);

    const csvDl = await request(app.getHttpServer())
      .get(`/api/v1/exports/${csvDeliveryId}/download`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    const csvBuf = csvDl.body as Buffer;
    expect(csvBuf[0]).toBe(0xef);
    expect(csvBuf[1]).toBe(0xbb);
    expect(csvBuf[2]).toBe(0xbf);
    expect(csvBuf.subarray(3).toString('utf8')).toBe(
      'code,label,qty,price,active,eff_date,created_ts,meta\r\n',
    );

    // 0-row XLSX
    enqueuedJobs.length = 0;
    const xlsxReq = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .set('Idempotency-Key', `exp-v2-xlsx-${randomUUID()}`)
      .send({ datasetVersionId: ds1V2Id, exportFormat: ExportFormat.XLSX })
      .expect(202);
    const xlsxDeliveryId = xlsxReq.body.data.resourceId as string;

    const xlsxOut = await exportWorker.processExport(enqueuedJobs[0]!.payload, {
      jobId: `export-v2-xlsx-${testDb.dbName}`,
      attemptsMade: 0,
      maxAttempts: 3,
    });
    expect(xlsxOut.status).toBe(DeliveryStatus.COMPLETED);
    expect(xlsxOut.recordCount).toBe(0);

    const xlsxDl = await request(app.getHttpServer())
      .get(`/api/v1/exports/${xlsxDeliveryId}/download`)
      .set('Authorization', `Bearer ${projAAdmin.token}`)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((xlsxDl.body as Buffer) as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);

    const dataSheet = wb.getWorksheet('Data');
    expect(dataSheet!.rowCount).toBe(1);
    expect((dataSheet!.getRow(1).values as unknown[]).slice(1)).toEqual([
      'code',
      'label',
      'qty',
      'price',
      'active',
      'eff_date',
      'created_ts',
      'meta',
    ]);
    const metaSheet = wb.getWorksheet('_Delivery_Metadata');
    const metaMap = new Map<string, unknown>();
    metaSheet!.eachRow((row, idx) => {
      if (idx > 1) metaMap.set(String(row.getCell(1).value), row.getCell(2).value);
    });
    expect(metaMap.get('recordCount')).toBe(0);
  });

  it('4. enforces Cross-Dataset Guard, RBAC matrix (APPROVER / DATA_REQUESTER) & Cross-Project Anti-IDOR', async () => {
    // Cross-dataset export guard: ds1 endpoint with ds2's versionId -> 400 VALIDATION_ERROR
    const crossDs = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .send({ datasetVersionId: ds2V1Id, exportFormat: ExportFormat.CSV })
      .expect(400);
    expect(crossDs.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    // APPROVER: 403 on POST, 200 on GET list/detail/download
    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projAApprover.token}`)
      .send({ datasetVersionId: ds1V1Id, exportFormat: ExportFormat.CSV })
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projAApprover.token}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/exports/${xlsxV1DeliveryId}`)
      .set('Authorization', `Bearer ${projAApprover.token}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/exports/${xlsxV1DeliveryId}/download`)
      .set('Authorization', `Bearer ${projAApprover.token}`)
      .buffer(true)
      .parse(binaryParser)
      .expect(200);

    // DATA_REQUESTER: 403 on all 4 endpoints
    await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projARequester.token}`)
      .send({ datasetVersionId: ds1V1Id, exportFormat: ExportFormat.CSV })
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projARequester.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/exports/${xlsxV1DeliveryId}`)
      .set('Authorization', `Bearer ${projARequester.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/exports/${xlsxV1DeliveryId}/download`)
      .set('Authorization', `Bearer ${projARequester.token}`)
      .expect(403);

    // Cross-Project Anti-IDOR: Project B admin gets 403 on Project A delivery detail & download
    await request(app.getHttpServer())
      .get(`/api/v1/exports/${xlsxV1DeliveryId}`)
      .set('Authorization', `Bearer ${projBAdmin.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/v1/exports/${xlsxV1DeliveryId}/download`)
      .set('Authorization', `Bearer ${projBAdmin.token}`)
      .expect(403);
  });

  it('5. defers FAILED status & EXPORT_FAILED audit until final BullMQ retry attempt (CONFLICT-33)', async () => {
    enqueuedJobs.length = 0;
    const createRes = await request(app.getHttpServer())
      .post(`/api/v1/datasets/${ds1Id}/exports`)
      .set('Authorization', `Bearer ${projAOperator.token}`)
      .set('Idempotency-Key', `exp-retry-${randomUUID()}`)
      .send({ datasetVersionId: ds1V1Id, exportFormat: ExportFormat.CSV })
      .expect(202);
    const deliveryId = createRes.body.data.resourceId as string;
    const payload = enqueuedJobs[0]!.payload;

    const dlSpy = jest
      .spyOn(s3Service, 'downloadToFile')
      .mockRejectedValueOnce(new Error('Transient S3 timeout attempt 1'))
      .mockRejectedValueOnce(new Error('Final S3 failure attempt 3'));

    try {
      // Attempt 1 of 3 -> rejects WITHOUT marking FAILED or creating EXPORT_FAILED audit
      await expect(
        exportWorker.processExport(payload, {
          jobId: `export-retry-1-${testDb.dbName}`,
          attemptsMade: 0,
          maxAttempts: 3,
        }),
      ).rejects.toThrow('Transient S3 timeout attempt 1');

      const midRow = await pool.query<{ status: string; error_summary: string | null }>(
        `SELECT status, error_summary FROM deliveries WHERE id = $1`,
        [deliveryId],
      );
      expect(midRow.rows[0]!.status).not.toBe(DeliveryStatus.FAILED);
      expect(midRow.rows[0]!.error_summary).toBeNull();

      const midAudit = await pool.query(
        `SELECT id FROM audit_events WHERE resource_type = 'delivery' AND resource_id = $1 AND action = 'EXPORT_FAILED'`,
        [deliveryId],
      );
      expect(midAudit.rowCount).toBe(0);

      // Final attempt (3 of 3) -> marks FAILED with errorSummary and records EXPORT_FAILED SYSTEM audit
      await expect(
        exportWorker.processExport(payload, {
          jobId: `export-retry-3-${testDb.dbName}`,
          attemptsMade: 2,
          maxAttempts: 3,
        }),
      ).rejects.toThrow('Final S3 failure attempt 3');

      const finalRow = await pool.query<{ status: string; error_summary: string | null }>(
        `SELECT status, error_summary FROM deliveries WHERE id = $1`,
        [deliveryId],
      );
      expect(finalRow.rows[0]!.status).toBe(DeliveryStatus.FAILED);
      expect(finalRow.rows[0]!.error_summary).toContain('Final S3 failure attempt 3');

      const finalAudit = await pool.query<{ actor_type: string; reason: string | null }>(
        `SELECT actor_type, reason FROM audit_events WHERE resource_type = 'delivery' AND resource_id = $1 AND action = 'EXPORT_FAILED'`,
        [deliveryId],
      );
      expect(finalAudit.rowCount).toBe(1);
      expect(finalAudit.rows[0]!.actor_type).toBe(AuditActorType.SYSTEM);
      expect(finalAudit.rows[0]!.reason).toContain('Final S3 failure attempt 3');
    } finally {
      dlSpy.mockRestore();
    }
  });
});
