import * as fs from 'fs/promises';
import * as path from 'path';
import { FileFormat } from '@dmgw/shared';
import { type DuckDBConnection } from '@duckdb/node-api';
import ExcelJS from 'exceljs';

export class CorruptFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CorruptFileError';
  }
}

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function cellValueToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val instanceof Date) {
    const isMidnightUtc =
      val.getUTCHours() === 0 &&
      val.getUTCMinutes() === 0 &&
      val.getUTCSeconds() === 0 &&
      val.getUTCMilliseconds() === 0;
    return isMidnightUtc ? val.toISOString().slice(0, 10) : val.toISOString();
  }
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text).join('');
    }
    if ('formula' in val || 'sharedFormula' in val) {
      const result = (val as ExcelJS.CellFormulaValue).result;
      if (result === undefined || result === null) return '';
      if (typeof result === 'object' && 'error' in result) return '';
      return cellValueToString(result as ExcelJS.CellValue);
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text;
    }
    if ('error' in val) {
      return '';
    }
  }
  return String(val);
}

async function convertXlsxToNormalizedCsv(
  localFilePath: string,
  jobDir: string,
): Promise<string> {
  const fileStat = await fs.stat(localFilePath).catch(() => null);
  if (!fileStat || fileStat.size < 4) {
    throw new CorruptFileError('XLSX file is missing or empty.');
  }

  const handle = await fs.open(localFilePath, 'r');
  try {
    const magic = Buffer.alloc(4);
    await handle.read(magic, 0, 4, 0);
    if (magic[0] !== 0x50 || magic[1] !== 0x4b || magic[2] !== 0x03 || magic[3] !== 0x04) {
      throw new CorruptFileError('Invalid XLSX file: missing ZIP magic bytes.');
    }
  } finally {
    await handle.close();
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.readFile(localFilePath);
  } catch (err) {
    throw new CorruptFileError(
      `Failed to parse XLSX workbook: ${err instanceof Error ? err.message : 'unknown error'}`,
    );
  }

  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount === 0) {
    throw new CorruptFileError('XLSX workbook contains no worksheets or rows.');
  }

  const headerRow = sheet.getRow(1);
  const colCount = Math.max(headerRow.actualCellCount, headerRow.cellCount);
  if (colCount === 0) {
    throw new CorruptFileError('XLSX header row is empty.');
  }

  const rawHeaders: string[] = [];
  for (let c = 1; c <= colCount; c++) {
    rawHeaders.push(cellValueToString(headerRow.getCell(c).value).trim());
  }
  while (rawHeaders.length > 0 && rawHeaders[rawHeaders.length - 1] === '') {
    rawHeaders.pop();
  }
  if (rawHeaders.length === 0 || rawHeaders.some((h) => h === '')) {
    throw new CorruptFileError('XLSX header row contains empty column names.');
  }
  if (new Set(rawHeaders).size !== rawHeaders.length) {
    throw new CorruptFileError('XLSX header row contains duplicate column names.');
  }

  const lines: string[] = [rawHeaders.map(csvEscape).join(',')];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    if (row.actualCellCount === 0) continue;
    const cells: string[] = [];
    for (let c = 1; c <= rawHeaders.length; c++) {
      cells.push(csvEscape(cellValueToString(row.getCell(c).value)));
    }
    lines.push(cells.join(','));
  }

  const normalizedCsvPath = path.join(jobDir, 'normalized.csv');
  await fs.writeFile(normalizedCsvPath, `${lines.join('\n')}\n`, 'utf8');
  return normalizedCsvPath;
}

async function prepareCsvFile(localFilePath: string, jobDir: string): Promise<string> {
  const fileStat = await fs.stat(localFilePath).catch(() => null);
  if (!fileStat || fileStat.size === 0) {
    throw new CorruptFileError('CSV file is missing or empty.');
  }

  const buf = await fs.readFile(localFilePath);
  if (buf.includes(0)) {
    throw new CorruptFileError('CSV file contains null bytes and appears corrupt.');
  }

  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  if (!hasBom) {
    return localFilePath;
  }

  const cleanedPath = path.join(jobDir, 'normalized.csv');
  await fs.writeFile(cleanedPath, buf.subarray(3));
  return cleanedPath;
}

export async function loadBatchFileIntoDuckDb(
  conn: DuckDBConnection,
  localFilePath: string,
  fileFormat: FileFormat,
  jobDir: string,
): Promise<{ fileHeaders: string[]; totalRecords: number }> {
  const csvPath =
    fileFormat === FileFormat.XLSX
      ? await convertXlsxToNormalizedCsv(localFilePath, jobDir)
      : await prepareCsvFile(localFilePath, jobDir);

  const duckPath = csvPath.replace(/\\/g, '/');

  try {
    await conn.run(`DROP TABLE IF EXISTS raw_batch_stage;`);
    await conn.run(`DROP TABLE IF EXISTS raw_batch;`);
    await conn.run(
      `CREATE TABLE raw_batch_stage AS SELECT * FROM read_csv(${quoteLiteral(duckPath)}, header=true, all_varchar=true, auto_detect=true);`,
    );
  } catch (err) {
    throw new CorruptFileError(
      `Malformed CSV/XLSX data: ${err instanceof Error ? err.message : 'failed to parse'}`,
    );
  }

  const descReader = await conn.runAndReadAll('DESCRIBE raw_batch_stage;');
  const descRows = descReader.getRowObjectsJson() as Array<{ column_name?: unknown }>;
  const rawHeaders = descRows.map((r) => String(r.column_name ?? ''));
  const fileHeaders = rawHeaders.map((h) => h.trim());

  if (fileHeaders.length === 0 || fileHeaders.some((h) => h === '')) {
    throw new CorruptFileError('File header row is empty or contains blank column names.');
  }
  if (new Set(fileHeaders).size !== fileHeaders.length) {
    throw new CorruptFileError('File header row contains duplicate column names.');
  }

  const projections = rawHeaders.map(
    (raw, idx) => `${quoteIdent(raw)} AS ${quoteIdent(fileHeaders[idx]!)}`,
  );
  await conn.run(
    `CREATE TABLE raw_batch AS SELECT ROW_NUMBER() OVER () AS "__row_num", ${projections.join(', ')} FROM raw_batch_stage;`,
  );
  await conn.run(`DROP TABLE IF EXISTS raw_batch_stage;`);

  const countReader = await conn.runAndReadAll('SELECT COUNT(*)::BIGINT AS cnt FROM raw_batch;');
  const countRows = countReader.getRowObjectsJson() as Array<{ cnt?: unknown }>;
  const totalRecords = Number(countRows[0]?.cnt ?? 0);

  return { fileHeaders, totalRecords };
}
