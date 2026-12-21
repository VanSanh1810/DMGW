import { once } from 'events';
import { createWriteStream } from 'fs';
import { finished } from 'stream/promises';
import {
  type DatasetSchemaVersionDto,
  type DatasetVersionStatus,
  ExportFormat,
  SchemaFieldDataType,
} from '@dmgw/shared';
import ExcelJS from 'exceljs';

export type ExportSchemaSpec = Pick<
  DatasetSchemaVersionDto,
  'fieldsDefinition' | 'businessKeyColumns'
>;

export interface DeliveryFileMetadata {
  deliveryId: string;
  datasetId: string;
  datasetCode: string;
  datasetName: string;
  datasetVersionId: string;
  versionNumber: number;
  versionStatus: DatasetVersionStatus;
  versionContentHash: string;
  schemaVersionId: string;
  exportFormat: ExportFormat;
  recordCount: number;
  exportedBy: string;
  exportedByEmail?: string;
  exportedAt: string;
}

const UTF8_BOM = '\uFEFF';
const CSV_LINE_ENDING = '\r\n';
const INTEGER_STRING_REGEX = /^-?\d+$/;
const ISO_DATE_PREFIX_REGEX = /^\d{4}-\d{2}-\d{2}/;

export function buildSafeExportFileName(
  datasetCode: string,
  versionNumber: number,
  deliveryId: string,
  format: ExportFormat,
): string {
  const safeCode =
    datasetCode
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '') || 'dataset';
  const safeDeliveryId = deliveryId.replace(/[^a-zA-Z0-9_-]/g, '_') || '0';
  const ext = format === ExportFormat.XLSX ? 'xlsx' : 'csv';
  return `${safeCode}_v${versionNumber}_delivery_${safeDeliveryId}.${ext}`;
}

function serializeJsonValue(val: unknown): string {
  if (typeof val === 'string') {
    try {
      JSON.parse(val);
      return val;
    } catch {
      return JSON.stringify(val);
    }
  }
  return JSON.stringify(val);
}

function serializeDateValue(val: unknown): string {
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? String(val) : val.toISOString().slice(0, 10);
  }
  if (
    typeof val === 'object' &&
    val !== null &&
    'days' in val &&
    typeof (val as { days: unknown }).days === 'number'
  ) {
    const dt = new Date((val as { days: number }).days * 86_400_000);
    return Number.isNaN(dt.getTime()) ? String(val) : dt.toISOString().slice(0, 10);
  }
  if (typeof val === 'string') {
    if (ISO_DATE_PREFIX_REGEX.test(val)) {
      return val.slice(0, 10);
    }
    const dt = new Date(val);
    return Number.isNaN(dt.getTime()) ? val : dt.toISOString().slice(0, 10);
  }
  return String(val);
}

function serializeTimestampValue(val: unknown): string {
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? String(val) : val.toISOString();
  }
  if (typeof val === 'object' && val !== null && 'micros' in val) {
    const micros = (val as { micros: unknown }).micros;
    if (typeof micros === 'bigint') {
      const ms = Number(micros / 1000n);
      const dt = new Date(ms);
      return Number.isNaN(dt.getTime()) ? micros.toString() : dt.toISOString();
    }
    if (typeof micros === 'number' && Number.isFinite(micros)) {
      const dt = new Date(Math.trunc(micros / 1000));
      return Number.isNaN(dt.getTime()) ? String(micros) : dt.toISOString();
    }
  }
  if (typeof val === 'string') {
    const dt = new Date(val);
    return Number.isNaN(dt.getTime()) ? val : dt.toISOString();
  }
  return String(val);
}

function serializeCellForCsv(val: unknown, dataType: SchemaFieldDataType): string {
  if (val === null || val === undefined) return '';

  switch (dataType) {
    case SchemaFieldDataType.JSON:
      return serializeJsonValue(val);

    case SchemaFieldDataType.BOOLEAN:
      if (typeof val === 'boolean') return val ? 'true' : 'false';
      if (val === 'true' || val === 1) return 'true';
      if (val === 'false' || val === 0) return 'false';
      return String(val);

    case SchemaFieldDataType.INTEGER:
      if (typeof val === 'bigint') return val.toString();
      if (typeof val === 'number') return String(val);
      return String(val);

    case SchemaFieldDataType.DECIMAL: {
      if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '';
      const num = Number(val);
      return Number.isFinite(num) ? String(num) : String(val);
    }

    case SchemaFieldDataType.DATE:
      return serializeDateValue(val);

    case SchemaFieldDataType.TIMESTAMP:
      return serializeTimestampValue(val);

    case SchemaFieldDataType.STRING:
    default:
      return String(val);
  }
}

function serializeCellForXlsx(
  val: unknown,
  dataType: SchemaFieldDataType,
): string | number | boolean | null {
  if (val === null || val === undefined) return null;

  switch (dataType) {
    case SchemaFieldDataType.JSON:
      return serializeJsonValue(val);

    case SchemaFieldDataType.BOOLEAN:
      if (typeof val === 'boolean') return val;
      if (val === 'true' || val === 1) return true;
      if (val === 'false' || val === 0) return false;
      return Boolean(val);

    case SchemaFieldDataType.INTEGER:
      if (typeof val === 'bigint') {
        const asNum = Number(val);
        return Number.isSafeInteger(asNum) ? asNum : val.toString();
      }
      if (typeof val === 'number') {
        return Number.isSafeInteger(val) ? val : String(val);
      }
      if (typeof val === 'string' && INTEGER_STRING_REGEX.test(val.trim())) {
        const asNum = Number(val.trim());
        return Number.isSafeInteger(asNum) ? asNum : val.trim();
      }
      return String(val);

    case SchemaFieldDataType.DECIMAL: {
      if (typeof val === 'number') return Number.isFinite(val) ? val : null;
      const num = Number(val);
      return Number.isFinite(num) ? num : String(val);
    }

    case SchemaFieldDataType.DATE:
      return serializeDateValue(val);

    case SchemaFieldDataType.TIMESTAMP:
      return serializeTimestampValue(val);

    case SchemaFieldDataType.STRING:
    default:
      return String(val);
  }
}

function escapeCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export async function writeCsvExportFile(
  filePath: string,
  schema: ExportSchemaSpec,
  rowBatches: AsyncIterable<Array<Record<string, unknown>>>,
): Promise<{ recordCount: number }> {
  const fields = schema.fieldsDefinition;
  const stream = createWriteStream(filePath, { encoding: 'utf8' });
  let recordCount = 0;

  const writeChunk = async (chunk: string): Promise<void> => {
    if (!stream.write(chunk)) {
      await once(stream, 'drain');
    }
  };

  try {
    const headerLine = fields.map((f) => escapeCsvField(f.name)).join(',');
    await writeChunk(`${UTF8_BOM}${headerLine}${CSV_LINE_ENDING}`);

    for await (const batch of rowBatches) {
      if (batch.length === 0) continue;
      const lines: string[] = new Array(batch.length);
      for (let i = 0; i < batch.length; i += 1) {
        const row = batch[i]!;
        lines[i] = fields
          .map((f) => escapeCsvField(serializeCellForCsv(row[f.name], f.dataType)))
          .join(',');
      }
      await writeChunk(`${lines.join(CSV_LINE_ENDING)}${CSV_LINE_ENDING}`);
      recordCount += batch.length;
    }

    stream.end();
    await finished(stream);
    return { recordCount };
  } catch (err) {
    stream.destroy();
    throw err;
  }
}

export async function writeXlsxExportFile(
  filePath: string,
  schema: ExportSchemaSpec,
  metadata: DeliveryFileMetadata,
  rowBatches: AsyncIterable<Array<Record<string, unknown>>>,
): Promise<{ recordCount: number }> {
  const fields = schema.fieldsDefinition;
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    filename: filePath,
    useStyles: false,
    useSharedStrings: false,
  });

  const dataSheet = workbook.addWorksheet('Data');
  dataSheet.addRow(fields.map((f) => f.name)).commit();

  let recordCount = 0;
  for await (const batch of rowBatches) {
    for (const row of batch) {
      dataSheet.addRow(fields.map((f) => serializeCellForXlsx(row[f.name], f.dataType))).commit();
      recordCount += 1;
    }
  }
  dataSheet.commit();

  const metaSheet = workbook.addWorksheet('_Delivery_Metadata');
  metaSheet.addRow(['Field', 'Value']).commit();
  const metaRows: Array<[string, string | number]> = [
    ['deliveryId', metadata.deliveryId],
    ['datasetId', metadata.datasetId],
    ['datasetCode', metadata.datasetCode],
    ['datasetName', metadata.datasetName],
    ['datasetVersionId', metadata.datasetVersionId],
    ['versionNumber', metadata.versionNumber],
    ['versionStatus', metadata.versionStatus],
    ['versionContentHash', metadata.versionContentHash],
    ['schemaVersionId', metadata.schemaVersionId],
    ['exportFormat', metadata.exportFormat],
    ['recordCount', recordCount],
    ['exportedBy', metadata.exportedBy],
  ];
  if (metadata.exportedByEmail) {
    metaRows.push(['exportedByEmail', metadata.exportedByEmail]);
  }
  metaRows.push(['exportedAt', metadata.exportedAt]);

  for (const [key, value] of metaRows) {
    metaSheet.addRow([key, value]).commit();
  }
  metaSheet.commit();

  await workbook.commit();
  return { recordCount };
}
