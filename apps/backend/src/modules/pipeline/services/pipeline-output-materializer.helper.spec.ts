import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  type DatasetSchemaVersionDto,
  SchemaFieldDataType,
  SchemaVersionStatus,
} from '@dmgw/shared';
import { type DuckDBConnection, DuckDBInstance } from '@duckdb/node-api';
import {
  extractExecTestPreview,
  loadParquetIntoRawBatchTable,
  materializeCanonicalParquet,
  normalizeJsonValue,
} from './pipeline-output-materializer.helper';

function toDuckPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/'/g, "''");
}

function buildTestSchema(): DatasetSchemaVersionDto {
  return {
    id: '100',
    datasetId: '200',
    versionNumber: 1,
    status: SchemaVersionStatus.ACTIVE,
    businessKeyColumns: ['id'],
    fieldsDefinition: [
      { name: 'id', dataType: SchemaFieldDataType.INTEGER, required: true, nullable: false },
      { name: 'name', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
      { name: 'amount', dataType: SchemaFieldDataType.DECIMAL, required: false, nullable: true },
      { name: 'active', dataType: SchemaFieldDataType.BOOLEAN, required: false, nullable: true },
      { name: 'birth_date', dataType: SchemaFieldDataType.DATE, required: false, nullable: true },
      {
        name: 'created_at',
        dataType: SchemaFieldDataType.TIMESTAMP,
        required: false,
        nullable: true,
      },
      { name: 'meta', dataType: SchemaFieldDataType.JSON, required: false, nullable: true },
      { name: 'optional_note', dataType: SchemaFieldDataType.STRING, required: false, nullable: true },
    ],
    validationRuleVersionIds: [],
    validationRules: [],
    changeNote: null,
    activatedBy: '1',
    activatedAt: '2026-01-01T00:00:00.000Z',
    createdBy: '1',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('pipeline-output-materializer.helper', () => {
  let tmpDir: string;
  let instance: DuckDBInstance;
  let conn: DuckDBConnection;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dmgw-mat-test-'));
    instance = await DuckDBInstance.create(':memory:');
    conn = await instance.connect();
  });

  afterEach(async () => {
    conn.closeSync();
    instance.closeSync();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  describe('normalizeJsonValue', () => {
    it('normalizes bigint, Date, undefined, NaN, and nested structures', () => {
      const safeBig = BigInt(42);
      const hugeBig = BigInt('9007199254740993123');
      const d = new Date('2026-05-01T12:30:00.000Z');

      expect(
        normalizeJsonValue({
          safeBig,
          hugeBig,
          date: d,
          invalidDate: new Date('invalid'),
          undef: undefined,
          nan: Number.NaN,
          inf: Number.POSITIVE_INFINITY,
          arr: [BigInt(7), undefined],
        }),
      ).toEqual({
        safeBig: 42,
        hugeBig: '9007199254740993123',
        date: '2026-05-01T12:30:00.000Z',
        invalidDate: null,
        undef: null,
        nan: null,
        inf: null,
        arr: [7, null],
      });
    });
  });

  describe('extractExecTestPreview', () => {
    it('extracts preview rows, enforces maxRowsPerOutput truncation, and sets TTL timestamps', async () => {
      const outPath = path.join(tmpDir, 'out_main.parquet');
      await conn.run(
        `COPY (SELECT i AS id, 'row-' || CAST(i AS VARCHAR) AS label FROM range(1, 16) t(i)) TO '${toDuckPath(outPath)}' (FORMAT PARQUET);`,
      );

      const preview = await extractExecTestPreview({
        conn,
        outputsDir: tmpDir,
        outputContract: { out_main: { targetDatasetId: '55' } },
        runId: '901',
        transformationVersionId: '301',
        maxRowsPerOutput: 5,
      });

      expect(preview.runId).toBe('901');
      expect(preview.transformationVersionId).toBe('301');
      expect(new Date(preview.expiresAt).getTime() - new Date(preview.generatedAt).getTime()).toBe(
        1800 * 1000,
      );

      const out = preview.outputs.out_main!;
      expect(out.targetDatasetId).toBe('55');
      expect(out.rowCount).toBe(15);
      expect(out.sampleRowCount).toBe(5);
      expect(out.truncated).toBe(true);
      expect(out.columns).toEqual(['id', 'label']);
      expect(out.rows).toHaveLength(5);
      expect(out.rows[0]).toEqual({ id: '1', label: 'row-1' });
    });

    it('trims rows and marks truncated=true when total JSON exceeds maxJsonBytes budget', async () => {
      const outPath = path.join(tmpDir, 'out_big.parquet');
      const bigText = 'x'.repeat(200);
      await conn.run(
        `COPY (SELECT i AS id, '${bigText}' AS payload FROM range(1, 21) t(i)) TO '${toDuckPath(outPath)}' (FORMAT PARQUET);`,
      );

      const maxJsonBytes = 1500;
      const preview = await extractExecTestPreview({
        conn,
        outputsDir: tmpDir,
        outputContract: { out_big: { targetDatasetId: '77' } },
        runId: '902',
        transformationVersionId: '302',
        maxRowsPerOutput: 100,
        maxJsonBytes,
      });

      expect(Buffer.byteLength(JSON.stringify(preview), 'utf8')).toBeLessThanOrEqual(maxJsonBytes);
      const out = preview.outputs.out_big!;
      expect(out.rowCount).toBe(20);
      expect(out.truncated).toBe(true);
      expect(out.sampleRowCount).toBe(out.rows.length);
      expect(out.sampleRowCount).toBeLessThan(20);
    });
  });

  describe('loadParquetIntoRawBatchTable', () => {
    it('loads typed Parquet columns as VARCHAR with 1-based __row_num and handles 0-row files', async () => {
      const populatedPath = path.join(tmpDir, 'populated.parquet');
      await conn.run(`
        COPY (
          SELECT
            10::BIGINT AS id,
            true AS flag,
            DATE '2026-03-15' AS dt,
            TIMESTAMP '2026-03-15 08:30:00' AS ts
        ) TO '${toDuckPath(populatedPath)}' (FORMAT PARQUET);
      `);

      const loaded = await loadParquetIntoRawBatchTable(conn, populatedPath);
      expect(loaded.fileHeaders).toEqual(['id', 'flag', 'dt', 'ts']);
      expect(loaded.totalRecords).toBe(1);

      const reader = await conn.runAndReadAll('SELECT * FROM raw_batch;');
      const rows = reader.getRowObjectsJson() as Array<Record<string, unknown>>;
      expect(rows).toHaveLength(1);
      expect(Number(rows[0]!['__row_num'])).toBe(1);
      expect(rows[0]!.id).toBe('10');
      expect(rows[0]!.flag).toBe('true');
      expect(rows[0]!.dt).toBe('2026-03-15');
      expect(String(rows[0]!.ts)).toMatch(/^2026-03-15T08:30:00\.\d+Z$/);

      // 0-row Parquet
      const emptyPath = path.join(tmpDir, 'empty.parquet');
      await conn.run(
        `COPY (SELECT 1::BIGINT AS id, 'a'::VARCHAR AS name WHERE false) TO '${toDuckPath(emptyPath)}' (FORMAT PARQUET);`,
      );
      const emptyLoaded = await loadParquetIntoRawBatchTable(conn, emptyPath);
      expect(emptyLoaded.fileHeaders).toEqual(['id', 'name']);
      expect(emptyLoaded.totalRecords).toBe(0);
    });
  });

  describe('materializeCanonicalParquet', () => {
    it('writes native CONFLICT-19 typed Parquet, fills missing optional columns with NULL, and computes SHA-256', async () => {
      const schema = buildTestSchema();
      const sourcePath = path.join(tmpDir, 'source.parquet');
      const targetPath = path.join(tmpDir, 'canonical.parquet');

      await conn.run(`
        COPY (
          SELECT
            '101' AS id,
            'Alice' AS name,
            '12.5' AS amount,
            'true' AS active,
            '2026-01-20' AS birth_date,
            '2026-01-20T10:00:00Z' AS created_at,
            '{"tier":"gold"}' AS meta
        ) TO '${toDuckPath(sourcePath)}' (FORMAT PARQUET);
      `);

      const res = await materializeCanonicalParquet({
        conn,
        sourceParquetPath: sourcePath,
        targetParquetPath: targetPath,
        schema,
      });

      expect(res.recordCount).toBe(1);
      const rawBuf = await fs.readFile(targetPath);
      const expectedHash = createHash('sha256').update(rawBuf).digest('hex');
      expect(res.contentHash).toBe(expectedHash);

      const descReader = await conn.runAndReadAll(
        `DESCRIBE SELECT * FROM read_parquet('${toDuckPath(targetPath)}');`,
      );
      const desc = (
        descReader.getRowObjectsJson() as Array<{ column_name: string; column_type: string }>
      ).map((r) => [r.column_name, r.column_type]);

      expect(desc).toEqual([
        ['id', 'BIGINT'],
        ['name', 'VARCHAR'],
        ['amount', 'DOUBLE'],
        ['active', 'BOOLEAN'],
        ['birth_date', 'DATE'],
        ['created_at', 'TIMESTAMP WITH TIME ZONE'],
        ['meta', 'VARCHAR'],
        ['optional_note', 'VARCHAR'],
      ]);

      const dataReader = await conn.runAndReadAll(
        `SELECT id, name, amount, active, optional_note FROM read_parquet('${toDuckPath(targetPath)}');`,
      );
      const dataRows = dataReader.getRowObjectsJson() as Array<Record<string, unknown>>;
      expect(dataRows).toEqual([
        {
          id: '101',
          name: 'Alice',
          amount: 12.5,
          active: true,
          optional_note: null,
        },
      ]);
    });

    it('handles 0-row outputs cleanly with native schema types and valid SHA-256', async () => {
      const schema = buildTestSchema();
      const sourcePath = path.join(tmpDir, 'source-empty.parquet');
      const targetPath = path.join(tmpDir, 'canonical-empty.parquet');

      await conn.run(`
        COPY (
          SELECT 1::BIGINT AS id, 'x'::VARCHAR AS name WHERE false
        ) TO '${toDuckPath(sourcePath)}' (FORMAT PARQUET);
      `);

      const res = await materializeCanonicalParquet({
        conn,
        sourceParquetPath: sourcePath,
        targetParquetPath: targetPath,
        schema,
      });

      expect(res.recordCount).toBe(0);
      expect(res.contentHash).toMatch(/^[a-f0-9]{64}$/);

      const descReader = await conn.runAndReadAll(
        `DESCRIBE SELECT * FROM read_parquet('${toDuckPath(targetPath)}');`,
      );
      const cols = (descReader.getRowObjectsJson() as Array<{ column_name: string }>).map(
        (r) => r.column_name,
      );
      expect(cols).toEqual(schema.fieldsDefinition.map((f) => f.name));
    });
  });
});
