import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import * as path from 'node:path';
import {
  type DatasetSchemaVersionDto,
  EXEC_TEST_MAX_JSON_BYTES,
  EXEC_TEST_MAX_PREVIEW_ROWS,
  EXEC_TEST_TTL_SEC,
  type ExecTestOutputPreviewDto,
  type ExecTestResultDto,
  SchemaFieldDataType,
  type TransformationOutputContract,
} from '@dmgw/shared';
import { type DuckDBConnection } from '@duckdb/node-api';

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function quoteLiteral(val: string): string {
  return `'${val.replace(/'/g, "''")}'`;
}

function toDuckDbPath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

function schemaTypeToDuckDbType(dataType: SchemaFieldDataType): string {
  switch (dataType) {
    case SchemaFieldDataType.INTEGER:
      return 'BIGINT';
    case SchemaFieldDataType.DECIMAL:
      return 'DOUBLE';
    case SchemaFieldDataType.BOOLEAN:
      return 'BOOLEAN';
    case SchemaFieldDataType.DATE:
      return 'DATE';
    case SchemaFieldDataType.TIMESTAMP:
      return 'TIMESTAMPTZ';
    case SchemaFieldDataType.JSON:
    case SchemaFieldDataType.STRING:
    default:
      return 'VARCHAR';
  }
}

export function normalizeJsonValue(val: unknown): unknown {
  if (val === undefined || val === null) return null;
  if (typeof val === 'bigint') {
    if (val >= BigInt(Number.MIN_SAFE_INTEGER) && val <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return Number(val);
    }
    return val.toString();
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString();
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (Array.isArray(val)) {
    return val.map((item) => normalizeJsonValue(item));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = normalizeJsonValue(v);
    }
    return out;
  }
  return val;
}

function buildVarcharCastExpr(colName: string, duckType: string): string {
  const ident = quoteIdent(colName);
  const upperType = duckType.toUpperCase();
  if (upperType === 'DATE') {
    return `CASE WHEN ${ident} IS NULL THEN NULL ELSE strftime(${ident}, '%Y-%m-%d') END`;
  }
  if (upperType.includes('TIMESTAMP')) {
    return `CASE WHEN ${ident} IS NULL THEN NULL ELSE strftime(${ident}, '%Y-%m-%dT%H:%M:%S.%fZ') END`;
  }
  if (upperType === 'BOOLEAN') {
    return `CASE WHEN ${ident} IS NULL THEN NULL WHEN ${ident} THEN 'true' ELSE 'false' END`;
  }
  return `CASE WHEN ${ident} IS NULL THEN NULL ELSE CAST(${ident} AS VARCHAR) END`;
}

async function computeFileSha256(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

export async function extractExecTestPreview(params: {
  conn: DuckDBConnection;
  outputsDir: string;
  outputContract: TransformationOutputContract;
  runId: string;
  transformationVersionId: string;
  maxRowsPerOutput?: number;
  maxJsonBytes?: number;
}): Promise<ExecTestResultDto> {
  const maxRows = Math.max(0, Math.floor(params.maxRowsPerOutput ?? EXEC_TEST_MAX_PREVIEW_ROWS));
  const maxJsonBytes = params.maxJsonBytes ?? EXEC_TEST_MAX_JSON_BYTES;
  const now = new Date();
  const outputs: Record<string, ExecTestOutputPreviewDto> = {};

  for (const [outputName, entry] of Object.entries(params.outputContract)) {
    const parquetPath = path.join(params.outputsDir, `${outputName}.parquet`);
    const duckPath = quoteLiteral(toDuckDbPath(parquetPath));

    const descReader = await params.conn.runAndReadAll(
      `DESCRIBE SELECT * FROM read_parquet(${duckPath});`,
    );
    const descRows = descReader.getRowObjectsJson() as Array<{ column_name?: unknown }>;
    const columns = descRows.map((r) => String(r.column_name ?? ''));

    const countReader = await params.conn.runAndReadAll(
      `SELECT COUNT(*)::BIGINT AS cnt FROM read_parquet(${duckPath});`,
    );
    const countRows = countReader.getRowObjectsJson() as Array<{ cnt?: unknown }>;
    const rowCount = Number(countRows[0]?.cnt ?? 0);

    const sampleReader = await params.conn.runAndReadAll(
      `SELECT * FROM read_parquet(${duckPath}) LIMIT ${maxRows};`,
    );
    const rawRows = sampleReader.getRowObjectsJson() as Array<Record<string, unknown>>;
    const rows = rawRows.map((r) => normalizeJsonValue(r) as Record<string, unknown>);

    outputs[outputName] = {
      outputName,
      targetDatasetId: entry?.targetDatasetId ?? null,
      rowCount,
      sampleRowCount: rows.length,
      truncated: rowCount > rows.length,
      columns,
      rows,
    };
  }

  const dto: ExecTestResultDto = {
    runId: params.runId,
    transformationVersionId: params.transformationVersionId,
    generatedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + EXEC_TEST_TTL_SEC * 1000).toISOString(),
    outputs,
  };

  const outputEntries = Object.values(dto.outputs);
  while (Buffer.byteLength(JSON.stringify(dto), 'utf8') > maxJsonBytes) {
    let largest: ExecTestOutputPreviewDto | null = null;
    for (const out of outputEntries) {
      if (out.rows.length > 0 && (!largest || out.rows.length > largest.rows.length)) {
        largest = out;
      }
    }
    if (!largest) break;

    const nextLen = largest.rows.length > 1 ? Math.floor(largest.rows.length / 2) : 0;
    largest.rows = largest.rows.slice(0, nextLen);
    largest.sampleRowCount = largest.rows.length;
    largest.truncated = true;
  }

  return dto;
}

export async function loadParquetIntoRawBatchTable(
  conn: DuckDBConnection,
  parquetFilePath: string,
): Promise<{ fileHeaders: string[]; totalRecords: number }> {
  const duckPath = quoteLiteral(toDuckDbPath(parquetFilePath));

  const descReader = await conn.runAndReadAll(
    `DESCRIBE SELECT * FROM read_parquet(${duckPath});`,
  );
  const descRows = descReader.getRowObjectsJson() as Array<{
    column_name?: unknown;
    column_type?: unknown;
  }>;

  const fileHeaders = descRows.map((r) => String(r.column_name ?? ''));
  const colExprs = descRows.map((r) => {
    const colName = String(r.column_name ?? '');
    const colType = String(r.column_type ?? 'VARCHAR');
    return `${buildVarcharCastExpr(colName, colType)} AS ${quoteIdent(colName)}`;
  });

  await conn.run('DROP TABLE IF EXISTS raw_batch;');
  const selectParts = [`ROW_NUMBER() OVER ()::BIGINT AS ${quoteIdent('__row_num')}`, ...colExprs];
  await conn.run(
    `CREATE TABLE raw_batch AS SELECT ${selectParts.join(', ')} FROM read_parquet(${duckPath});`,
  );

  const countReader = await conn.runAndReadAll('SELECT COUNT(*)::BIGINT AS cnt FROM raw_batch;');
  const countRows = countReader.getRowObjectsJson() as Array<{ cnt?: unknown }>;
  const totalRecords = Number(countRows[0]?.cnt ?? 0);

  return { fileHeaders, totalRecords };
}

export async function materializeCanonicalParquet(params: {
  conn: DuckDBConnection;
  sourceParquetPath: string;
  targetParquetPath: string;
  schema: DatasetSchemaVersionDto;
}): Promise<{ recordCount: number; contentHash: string }> {
  const duckSource = quoteLiteral(toDuckDbPath(params.sourceParquetPath));
  const duckTarget = quoteLiteral(toDuckDbPath(params.targetParquetPath));

  const descReader = await params.conn.runAndReadAll(
    `DESCRIBE SELECT * FROM read_parquet(${duckSource});`,
  );
  const descRows = descReader.getRowObjectsJson() as Array<{
    column_name?: unknown;
    column_type?: unknown;
  }>;
  const sourceColTypes = new Map<string, string>(
    descRows.map((r) => [String(r.column_name ?? ''), String(r.column_type ?? '').toUpperCase()]),
  );

  const colDefs = params.schema.fieldsDefinition.map(
    (f) => `${quoteIdent(f.name)} ${schemaTypeToDuckDbType(f.dataType)}`,
  );
  await params.conn.run(`CREATE OR REPLACE TABLE canonical_output (${colDefs.join(', ')});`);

  const insertExprs = params.schema.fieldsDefinition.map((f) => {
    const targetType = schemaTypeToDuckDbType(f.dataType);
    const srcType = sourceColTypes.get(f.name);
    if (srcType === undefined) {
      return `CAST(NULL AS ${targetType})`;
    }
    const ident = quoteIdent(f.name);
    if (targetType === 'VARCHAR') {
      return buildVarcharCastExpr(f.name, srcType);
    }
    if (srcType === 'VARCHAR') {
      return `CAST(NULLIF(TRIM(${ident}), '') AS ${targetType})`;
    }
    return `CAST(${ident} AS ${targetType})`;
  });

  await params.conn.run(
    `INSERT INTO canonical_output SELECT ${insertExprs.join(', ')} FROM read_parquet(${duckSource});`,
  );

  const countReader = await params.conn.runAndReadAll(
    'SELECT COUNT(*)::BIGINT AS cnt FROM canonical_output;',
  );
  const countRows = countReader.getRowObjectsJson() as Array<{ cnt?: unknown }>;
  const recordCount = Number(countRows[0]?.cnt ?? 0);

  await params.conn.run(`COPY canonical_output TO ${duckTarget} (FORMAT PARQUET);`);
  await params.conn.run('DROP TABLE IF EXISTS canonical_output;');

  const contentHash = await computeFileSha256(params.targetParquetPath);
  return { recordCount, contentHash };
}
