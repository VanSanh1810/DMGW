import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { ErrorCode, SchemaFieldDataType } from '@dmgw/shared';
import { DuckDBInstance } from '@duckdb/node-api';
import { HttpStatus } from '@nestjs/common';
import { AppError } from '../../../core/common/app-error';
import { listVersionsQuerySchema } from '../dto/versioning.dto';
import {
  type VersionQuerySchema,
  buildParquetSourceSql,
  buildVersionRowsQuerySql,
  normalizeDuckDbVersionRows,
} from './versioning-query.helper';

const SEVEN_TYPE_SCHEMA: VersionQuerySchema = {
  businessKeyColumns: ['code', 'seq_no'],
  fieldsDefinition: [
    { name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
    { name: 'seq_no', dataType: SchemaFieldDataType.INTEGER, required: true, nullable: false },
    { name: 'amount', dataType: SchemaFieldDataType.DECIMAL, required: false, nullable: true },
    { name: 'is_active', dataType: SchemaFieldDataType.BOOLEAN, required: false, nullable: true },
    { name: 'effective_date', dataType: SchemaFieldDataType.DATE, required: false, nullable: true },
    { name: 'updated_at', dataType: SchemaFieldDataType.TIMESTAMP, required: false, nullable: true },
    { name: 'metadata', dataType: SchemaFieldDataType.JSON, required: false, nullable: true },
  ],
};

function expectValidationError(fn: () => unknown): void {
  try {
    fn();
    throw new Error('Expected AppError(400, VALIDATION_ERROR) to be thrown');
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    const appErr = err as AppError;
    expect(appErr.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect(appErr.code).toBe(ErrorCode.VALIDATION_ERROR);
  }
}

describe('versioning-query.helper', () => {
  const sourceSql = buildParquetSourceSql('s3://dmgw/test.parquet');

  describe('allowlist & SQL injection guards', () => {
    it('rejects unknown or SQLi column names in columns', () => {
      expectValidationError(() =>
        buildVersionRowsQuerySql({
          parquetSourceSql: sourceSql,
          schema: SEVEN_TYPE_SCHEMA,
          query: { columns: ['code; DROP TABLE users; --'] },
          page: 1,
          limit: 50,
        }),
      );
    });

    it('rejects unknown or SQLi column names in filters.field', () => {
      expectValidationError(() =>
        buildVersionRowsQuerySql({
          parquetSourceSql: sourceSql,
          schema: SEVEN_TYPE_SCHEMA,
          query: {
            filters: [{ field: '1=1 OR code', op: 'EQ', value: 'A' }],
          },
          page: 1,
          limit: 50,
        }),
      );
    });

    it('rejects unknown or SQLi column names in sort.field', () => {
      expectValidationError(() =>
        buildVersionRowsQuerySql({
          parquetSourceSql: sourceSql,
          schema: SEVEN_TYPE_SCHEMA,
          query: {
            sort: [{ field: 'code; DELETE FROM dataset_versions; --', direction: 'ASC' }],
          },
          page: 1,
          limit: 50,
        }),
      );
    });

    it('safely escapes SQLi payloads in string filter values and search', () => {
      const built = buildVersionRowsQuerySql({
        parquetSourceSql: sourceSql,
        schema: SEVEN_TYPE_SCHEMA,
        query: {
          filters: [{ field: 'code', op: 'EQ', value: "A' OR '1'='1" }],
          search: "100%_'; DROP TABLE x; --",
        },
        page: 1,
        limit: 50,
      });

      expect(built.dataSql).toContain(`"code" = 'A'' OR ''1''=''1'`);
      expect(built.dataSql).toContain(`ILIKE '%100\\%\\_''; DROP TABLE x; --%' ESCAPE '\\'`);
    });

    it('rejects SQLi payloads in typed non-string filter values', () => {
      expectValidationError(() =>
        buildVersionRowsQuerySql({
          parquetSourceSql: sourceSql,
          schema: SEVEN_TYPE_SCHEMA,
          query: { filters: [{ field: 'seq_no', op: 'EQ', value: '1 OR 1=1' }] },
          page: 1,
          limit: 50,
        }),
      );

      expectValidationError(() =>
        buildVersionRowsQuerySql({
          parquetSourceSql: sourceSql,
          schema: SEVEN_TYPE_SCHEMA,
          query: {
            filters: [{ field: 'effective_date', op: 'EQ', value: "2026-01-01' OR '1'='1" }],
          },
          page: 1,
          limit: 50,
        }),
      );
    });
  });

  describe('sort & filter operator validation', () => {
    it('uses businessKeyColumns ASC as default sort when sort is omitted', () => {
      const built = buildVersionRowsQuerySql({
        parquetSourceSql: sourceSql,
        schema: SEVEN_TYPE_SCHEMA,
        query: {},
        page: 1,
        limit: 20,
      });

      expect(built.dataSql).toContain('ORDER BY "code" ASC, "seq_no" ASC LIMIT 20 OFFSET 0;');
      expect(built.projectedColumns).toEqual([
        'code',
        'seq_no',
        'amount',
        'is_active',
        'effective_date',
        'updated_at',
        'metadata',
      ]);
    });

    it('rejects sorting by JSON column', () => {
      expectValidationError(() =>
        buildVersionRowsQuerySql({
          parquetSourceSql: sourceSql,
          schema: SEVEN_TYPE_SCHEMA,
          query: { sort: [{ field: 'metadata', direction: 'ASC' }] },
          page: 1,
          limit: 20,
        }),
      );
    });

    it('rejects GTE and LTE on BOOLEAN and JSON columns', () => {
      for (const field of ['is_active', 'metadata']) {
        for (const op of ['GTE', 'LTE'] as const) {
          expectValidationError(() =>
            buildVersionRowsQuerySql({
              parquetSourceSql: sourceSql,
              schema: SEVEN_TYPE_SCHEMA,
              query: { filters: [{ field, op, value: field === 'is_active' ? true : '{}' }] },
              page: 1,
              limit: 20,
            }),
          );
        }
      }
    });

    it('rejects non-null value for IS_NULL and IS_NOT_NULL', () => {
      for (const op of ['IS_NULL', 'IS_NOT_NULL'] as const) {
        expectValidationError(() =>
          buildVersionRowsQuerySql({
            parquetSourceSql: sourceSql,
            schema: SEVEN_TYPE_SCHEMA,
            query: { filters: [{ field: 'amount', op, value: 0 }] },
            page: 1,
            limit: 20,
          }),
        );
      }
    });

    it('rejects empty array or scalar for IN operator', () => {
      expectValidationError(() =>
        buildVersionRowsQuerySql({
          parquetSourceSql: sourceSql,
          schema: SEVEN_TYPE_SCHEMA,
          query: { filters: [{ field: 'code', op: 'IN', value: [] }] },
          page: 1,
          limit: 20,
        }),
      );

      expectValidationError(() =>
        buildVersionRowsQuerySql({
          parquetSourceSql: sourceSql,
          schema: SEVEN_TYPE_SCHEMA,
          query: { filters: [{ field: 'code', op: 'IN', value: 'A' }] },
          page: 1,
          limit: 20,
        }),
      );
    });

    it('parses isOutdated query string safely in listVersionsQuerySchema', () => {
      expect(listVersionsQuerySchema.parse({ isOutdated: 'true' }).isOutdated).toBe(true);
      expect(listVersionsQuerySchema.parse({ isOutdated: 'false' }).isOutdated).toBe(false);
      expect(listVersionsQuerySchema.parse({}).isOutdated).toBeUndefined();
      expect(() => listVersionsQuerySchema.parse({ isOutdated: 'yes' })).toThrow();
    });
  });

  describe('real DuckDB :memory: Parquet execution', () => {
    let tmpDir: string;
    let populatedParquetPath: string;
    let emptyParquetPath: string;

    beforeAll(async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dmgw-versioning-helper-'));
      populatedParquetPath = path.join(tmpDir, 'seven-types.parquet').replace(/\\/g, '/');
      emptyParquetPath = path.join(tmpDir, 'empty.parquet').replace(/\\/g, '/');

      const instance = await DuckDBInstance.create(':memory:');
      const conn = await instance.connect();
      try {
        await conn.run(`
          CREATE TABLE sample_rows (
            code VARCHAR,
            seq_no BIGINT,
            amount DOUBLE,
            is_active BOOLEAN,
            effective_date DATE,
            updated_at TIMESTAMPTZ,
            metadata VARCHAR
          );
          INSERT INTO sample_rows VALUES
            ('CUST-002', 2, 250.50, TRUE,  DATE '2026-02-15', TIMESTAMPTZ '2026-02-15T10:30:00Z', '{"tier":"gold","tags":["vip"]}'),
            ('CUST-001', 1, 100.25, FALSE, DATE '2026-01-10', TIMESTAMPTZ '2026-01-10T08:00:00Z', '{"tier":"silver"}'),
            ('CUST-003', 3, NULL,   NULL,  NULL,              NULL,                                NULL);
          COPY sample_rows TO '${populatedParquetPath}' (FORMAT PARQUET);

          CREATE TABLE empty_rows (
            code VARCHAR,
            seq_no BIGINT,
            amount DOUBLE,
            is_active BOOLEAN,
            effective_date DATE,
            updated_at TIMESTAMPTZ,
            metadata VARCHAR
          );
          COPY empty_rows TO '${emptyParquetPath}' (FORMAT PARQUET);
        `);
      } finally {
        conn.closeSync();
        instance.closeSync();
      }
    });

    afterAll(async () => {
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    async function runBuiltQuery(
      parquetPath: string,
      query: Parameters<typeof buildVersionRowsQuerySql>[0]['query'],
      page = 1,
      limit = 50,
    ) {
      const built = buildVersionRowsQuerySql({
        parquetSourceSql: buildParquetSourceSql(parquetPath),
        schema: SEVEN_TYPE_SCHEMA,
        query,
        page,
        limit,
      });

      const instance = await DuckDBInstance.create(':memory:');
      const conn = await instance.connect();
      try {
        const countReader = await conn.runAndReadAll(built.countSql);
        const total = Number(
          (countReader.getRowObjectsJson() as Array<{ total?: string | number }>)[0]?.total ?? 0,
        );
        const dataReader = await conn.runAndReadAll(built.dataSql);
        const rawRows = dataReader.getRowObjectsJson() as Array<Record<string, unknown>>;
        const rows = normalizeDuckDbVersionRows(rawRows, SEVEN_TYPE_SCHEMA, built.projectedColumns);
        return { total, rows, projectedColumns: built.projectedColumns };
      } finally {
        conn.closeSync();
        instance.closeSync();
      }
    }

    it('reads all 7 types cleanly with default BK sort and JSON-safe serialization', async () => {
      const { total, rows } = await runBuiltQuery(populatedParquetPath, {});
      expect(total).toBe(3);
      expect(rows.map((r) => r.code)).toEqual(['CUST-001', 'CUST-002', 'CUST-003']);
      expect(rows[1]).toMatchObject({
        code: 'CUST-002',
        seq_no: 2,
        amount: 250.5,
        is_active: true,
        effective_date: '2026-02-15',
        metadata: { tier: 'gold', tags: ['vip'] },
      });
      expect(rows[2]).toMatchObject({
        code: 'CUST-003',
        seq_no: 3,
        amount: null,
        is_active: null,
        effective_date: null,
        updated_at: null,
        metadata: null,
      });
      expect(() => JSON.stringify(rows)).not.toThrow();
    });

    it('executes all 8 filter operators across all 7 data types', async () => {
      // EQ (BOOLEAN) + GTE (DATE) + LTE (DECIMAL)
      const res1 = await runBuiltQuery(populatedParquetPath, {
        filters: [
          { field: 'is_active', op: 'EQ', value: true },
          { field: 'effective_date', op: 'GTE', value: '2026-02-01' },
          { field: 'amount', op: 'LTE', value: 300 },
        ],
      });
      expect(res1.total).toBe(1);
      expect(res1.rows[0]?.code).toBe('CUST-002');

      // NEQ (STRING) + IN (INTEGER)
      const res2 = await runBuiltQuery(populatedParquetPath, {
        filters: [
          { field: 'code', op: 'NEQ', value: 'CUST-001' },
          { field: 'seq_no', op: 'IN', value: [1, 2] },
        ],
      });
      expect(res2.total).toBe(1);
      expect(res2.rows[0]?.code).toBe('CUST-002');

      // CONTAINS (JSON)
      const res3 = await runBuiltQuery(populatedParquetPath, {
        filters: [{ field: 'metadata', op: 'CONTAINS', value: 'silver' }],
      });
      expect(res3.total).toBe(1);
      expect(res3.rows[0]?.code).toBe('CUST-001');

      // IS_NULL + IS_NOT_NULL
      const resNull = await runBuiltQuery(populatedParquetPath, {
        filters: [{ field: 'amount', op: 'IS_NULL', value: null }],
      });
      expect(resNull.total).toBe(1);
      expect(resNull.rows[0]?.code).toBe('CUST-003');

      const resNotNull = await runBuiltQuery(populatedParquetPath, {
        filters: [{ field: 'updated_at', op: 'IS_NOT_NULL' }],
      });
      expect(resNotNull.total).toBe(2);

      // GTE on TIMESTAMP
      const resTs = await runBuiltQuery(populatedParquetPath, {
        filters: [{ field: 'updated_at', op: 'GTE', value: '2026-02-01T00:00:00Z' }],
      });
      expect(resTs.total).toBe(1);
      expect(resTs.rows[0]?.code).toBe('CUST-002');
    });

    it('supports column projection, explicit sort, BK search, and pagination', async () => {
      const { total, rows, projectedColumns } = await runBuiltQuery(
        populatedParquetPath,
        {
          columns: ['code', 'seq_no'],
          sort: [{ field: 'seq_no', direction: 'DESC' }],
          search: 'CUST-00',
        },
        2,
        1,
      );
      expect(total).toBe(3);
      expect(projectedColumns).toEqual(['code', 'seq_no']);
      expect(rows).toEqual([{ code: 'CUST-002', seq_no: 2 }]);
    });

    it('handles 0-row Parquet cleanly', async () => {
      const { total, rows } = await runBuiltQuery(emptyParquetPath, {
        columns: ['code', 'amount'],
      });
      expect(total).toBe(0);
      expect(rows).toEqual([]);
    });
  });
});
