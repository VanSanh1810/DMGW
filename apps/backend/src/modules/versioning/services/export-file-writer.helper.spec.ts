import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { DatasetVersionStatus, ExportFormat, SchemaFieldDataType } from '@dmgw/shared';
import ExcelJS from 'exceljs';
import {
  type DeliveryFileMetadata,
  type ExportSchemaSpec,
  buildSafeExportFileName,
  writeCsvExportFile,
  writeXlsxExportFile,
} from './export-file-writer.helper';

const FULL_7_TYPE_SCHEMA: ExportSchemaSpec = {
  businessKeyColumns: ['code'],
  fieldsDefinition: [
    { name: 'code', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
    { name: 'qty', dataType: SchemaFieldDataType.INTEGER, required: false, nullable: true },
    { name: 'amount', dataType: SchemaFieldDataType.DECIMAL, required: false, nullable: true },
    { name: 'active', dataType: SchemaFieldDataType.BOOLEAN, required: false, nullable: true },
    { name: 'biz_date', dataType: SchemaFieldDataType.DATE, required: false, nullable: true },
    { name: 'created_ts', dataType: SchemaFieldDataType.TIMESTAMP, required: false, nullable: true },
    { name: 'meta', dataType: SchemaFieldDataType.JSON, required: false, nullable: true },
  ],
};

const BASE_METADATA: DeliveryFileMetadata = {
  deliveryId: '101',
  datasetId: '10',
  datasetCode: 'CUST_MASTER',
  datasetName: 'Customer Master',
  datasetVersionId: '55',
  versionNumber: 3,
  versionStatus: DatasetVersionStatus.PUBLISHED,
  versionContentHash: 'a'.repeat(64),
  schemaVersionId: '22',
  exportFormat: ExportFormat.XLSX,
  recordCount: 2,
  exportedBy: '7',
  exportedByEmail: 'steward@dmgw.local',
  exportedAt: '2026-04-01T10:00:00.000Z',
};

async function* asBatches(
  batches: Array<Array<Record<string, unknown>>>,
): AsyncIterable<Array<Record<string, unknown>>> {
  for (const batch of batches) {
    yield batch;
  }
}

describe('export-file-writer.helper', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dmgw-export-writer-spec-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('builds clean ASCII export file names for CSV and XLSX', () => {
    expect(buildSafeExportFileName('CUST/MASTER 01', 4, '99', ExportFormat.CSV)).toBe(
      'CUST_MASTER_01_v4_delivery_99.csv',
    );
    expect(buildSafeExportFileName('ORDERS', 12, '501', ExportFormat.XLSX)).toBe(
      'ORDERS_v12_delivery_501.xlsx',
    );
  });

  it('writes UTF-8 BOM, RFC-4180 quoting, and all 7 data types cleanly to CSV', async () => {
    const filePath = path.join(tmpDir, 'export.csv');
    const rows: Array<Record<string, unknown>> = [
      {
        code: 'A, "quoted"\nline',
        qty: 42,
        amount: 123.45,
        active: true,
        biz_date: { days: 20544 }, // 2026-04-01
        created_ts: { micros: BigInt(Date.UTC(2026, 3, 1, 8, 30, 0)) * 1000n },
        meta: { nested: ['x', 1], ok: true },
      },
      {
        code: 'B-NULLS',
        qty: BigInt('9007199254740995'),
        amount: null,
        active: false,
        biz_date: '2026-04-02',
        created_ts: '2026-04-02T09:15:00.000Z',
        meta: '{"already":"json"}',
      },
      {
        code: 'C-EMPTY',
        qty: null,
        amount: undefined,
        active: null,
        biz_date: null,
        created_ts: null,
        meta: null,
      },
    ];

    const result = await writeCsvExportFile(filePath, FULL_7_TYPE_SCHEMA, asBatches([rows]));
    expect(result.recordCount).toBe(3);

    const rawBuffer = await fs.readFile(filePath);
    // UTF-8 BOM bytes: EF BB BF
    expect(rawBuffer[0]).toBe(0xef);
    expect(rawBuffer[1]).toBe(0xbb);
    expect(rawBuffer[2]).toBe(0xbf);

    const content = rawBuffer.toString('utf8');
    expect(content.startsWith('\uFEFFcode,qty,amount,active,biz_date,created_ts,meta\r\n')).toBe(
      true,
    );
    expect(content).not.toContain('[object Object]');
    expect(content).toContain('"A, ""quoted""\nline",42,123.45,true,2026-04-01,2026-04-01T08:30:00.000Z,"{""nested"":[""x"",1],""ok"":true}"');
    expect(content).toContain('B-NULLS,9007199254740995,,false,2026-04-02,2026-04-02T09:15:00.000Z,"{""already"":""json""}"');
    expect(content).toContain('C-EMPTY,,,,,,\r\n');
  });

  it('writes UTF-8 BOM and full schema header row on 0-row CSV', async () => {
    const filePath = path.join(tmpDir, 'empty.csv');
    const result = await writeCsvExportFile(filePath, FULL_7_TYPE_SCHEMA, asBatches([]));
    expect(result.recordCount).toBe(0);

    const content = await fs.readFile(filePath, 'utf8');
    expect(content).toBe('\uFEFFcode,qty,amount,active,biz_date,created_ts,meta\r\n');
  });

  it('streams XLSX with Data + _Delivery_Metadata sheets and all 7 data types', async () => {
    const filePath = path.join(tmpDir, 'export.xlsx');
    const rows: Array<Record<string, unknown>> = [
      {
        code: 'C001',
        qty: 100,
        amount: 99.95,
        active: true,
        biz_date: new Date('2026-04-01T00:00:00.000Z'),
        created_ts: new Date('2026-04-01T12:00:00.000Z'),
        meta: { tags: ['vip'], count: 2 },
      },
      {
        code: 'C002',
        qty: BigInt('9007199254740995'),
        amount: null,
        active: false,
        biz_date: null,
        created_ts: null,
        meta: null,
      },
    ];

    const result = await writeXlsxExportFile(
      filePath,
      FULL_7_TYPE_SCHEMA,
      BASE_METADATA,
      asBatches([rows]),
    );
    expect(result.recordCount).toBe(2);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(filePath);

    const dataSheet = wb.getWorksheet('Data');
    const metaSheet = wb.getWorksheet('_Delivery_Metadata');
    expect(dataSheet).toBeDefined();
    expect(metaSheet).toBeDefined();

    // Header row
    expect(dataSheet!.getRow(1).values).toEqual([
      undefined,
      'code',
      'qty',
      'amount',
      'active',
      'biz_date',
      'created_ts',
      'meta',
    ]);

    // Row 2 (all 7 types)
    const row2 = dataSheet!.getRow(2);
    expect(row2.getCell(1).value).toBe('C001');
    expect(row2.getCell(2).value).toBe(100);
    expect(row2.getCell(3).value).toBe(99.95);
    expect(row2.getCell(4).value).toBe(true);
    expect(row2.getCell(5).value).toBe('2026-04-01');
    expect(row2.getCell(6).value).toBe('2026-04-01T12:00:00.000Z');
    expect(row2.getCell(7).value).toBe('{"tags":["vip"],"count":2}');
    expect(String(row2.getCell(7).value)).not.toContain('[object Object]');

    // Row 3 (unsafe BigInt -> string, nulls -> null)
    const row3 = dataSheet!.getRow(3);
    expect(row3.getCell(1).value).toBe('C002');
    expect(row3.getCell(2).value).toBe('9007199254740995');
    expect(row3.getCell(3).value).toBeNull();
    expect(row3.getCell(4).value).toBe(false);
    expect(row3.getCell(5).value).toBeNull();
    expect(row3.getCell(6).value).toBeNull();
    expect(row3.getCell(7).value).toBeNull();

    // Metadata sheet
    const metaEntries: Record<string, unknown> = {};
    metaSheet!.eachRow((r, idx) => {
      if (idx === 1) {
        expect(r.getCell(1).value).toBe('Field');
        expect(r.getCell(2).value).toBe('Value');
        return;
      }
      metaEntries[String(r.getCell(1).value)] = r.getCell(2).value;
    });

    expect(metaEntries.deliveryId).toBe('101');
    expect(metaEntries.datasetCode).toBe('CUST_MASTER');
    expect(metaEntries.versionNumber).toBe(3);
    expect(metaEntries.versionStatus).toBe(DatasetVersionStatus.PUBLISHED);
    expect(metaEntries.recordCount).toBe(2);
    expect(metaEntries.exportedByEmail).toBe('steward@dmgw.local');
  });

  it('writes Data header row and _Delivery_Metadata on 0-row XLSX', async () => {
    const filePath = path.join(tmpDir, 'empty.xlsx');
    const result = await writeXlsxExportFile(
      filePath,
      FULL_7_TYPE_SCHEMA,
      { ...BASE_METADATA, recordCount: 0, exportedByEmail: undefined },
      asBatches([]),
    );
    expect(result.recordCount).toBe(0);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(filePath);

    const dataSheet = wb.getWorksheet('Data');
    const metaSheet = wb.getWorksheet('_Delivery_Metadata');
    expect(dataSheet!.rowCount).toBe(1);
    expect(dataSheet!.getRow(1).values).toEqual([
      undefined,
      'code',
      'qty',
      'amount',
      'active',
      'biz_date',
      'created_ts',
      'meta',
    ]);

    const metaEntries: Record<string, unknown> = {};
    metaSheet!.eachRow((r, idx) => {
      if (idx > 1) {
        metaEntries[String(r.getCell(1).value)] = r.getCell(2).value;
      }
    });
    expect(metaEntries.recordCount).toBe(0);
    expect(metaEntries.exportedByEmail).toBeUndefined();
  });
});
