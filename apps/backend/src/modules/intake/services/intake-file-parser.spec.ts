import * as fs from 'fs/promises';
import * as path from 'path';
import { FileFormat } from '@dmgw/shared';
import ExcelJS from 'exceljs';
import { DuckDbEphemeralFactory } from '../../../core/infrastructure/duckdb/duckdb.module';
import { CorruptFileError, loadBatchFileIntoDuckDb } from './intake-file-parser';

describe('intake-file-parser (Unit)', () => {
  const factory = new DuckDbEphemeralFactory();

  it('loads valid CSV, UTF-8 BOM CSV, CRLF CSV, and header-only CSV via DuckDbEphemeralFactory and cleans jobDir', async () => {
    const cases = [
      {
        id: `unit-csv-valid-${Date.now()}`,
        content: Buffer.from('code,name,qty\nA1,Alpha,10\nA2,Beta,20\n', 'utf8'),
        expectedHeaders: ['code', 'name', 'qty'],
        expectedCount: 2,
      },
      {
        id: `unit-csv-bom-crlf-${Date.now()}`,
        content: Buffer.concat([
          Buffer.from([0xef, 0xbb, 0xbf]),
          Buffer.from('code,name\r\nB1,One\r\nB2,Two\r\n', 'utf8'),
        ]),
        expectedHeaders: ['code', 'name'],
        expectedCount: 2,
      },
      {
        id: `unit-csv-header-only-${Date.now()}`,
        content: Buffer.from('code,name\n', 'utf8'),
        expectedHeaders: ['code', 'name'],
        expectedCount: 0,
      },
    ];

    for (const c of cases) {
      const result = await factory.runWithEphemeralDb(c.id, async ({ conn, jobDir }) => {
        const filePath = path.join(jobDir, 'input.csv');
        await fs.writeFile(filePath, c.content);
        return loadBatchFileIntoDuckDb(conn, filePath, FileFormat.CSV, jobDir);
      });

      expect(result.fileHeaders).toEqual(c.expectedHeaders);
      expect(result.totalRecords).toBe(c.expectedCount);
      await expect(fs.access(factory.getJobDir(c.id))).rejects.toThrow();
    }
  });

  it('throws CorruptFileError on CSV containing null bytes and cleans jobDir', async () => {
    const jobId = `unit-csv-nullbyte-${Date.now()}`;

    await expect(
      factory.runWithEphemeralDb(jobId, async ({ conn, jobDir }) => {
        const filePath = path.join(jobDir, 'bad.csv');
        await fs.writeFile(filePath, Buffer.from('code,name\nA1,\x00Bad\n', 'utf8'));
        return loadBatchFileIntoDuckDb(conn, filePath, FileFormat.CSV, jobDir);
      }),
    ).rejects.toThrow(CorruptFileError);

    await expect(fs.access(factory.getJobDir(jobId))).rejects.toThrow();
  });

  it('loads valid XLSX generated offline via ExcelJS and throws CorruptFileError on non-ZIP XLSX', async () => {
    const validJobId = `unit-xlsx-valid-${Date.now()}`;
    const validResult = await factory.runWithEphemeralDb(
      validJobId,
      async ({ conn, jobDir }) => {
        const filePath = path.join(jobDir, 'valid.xlsx');
        const wb = new ExcelJS.Workbook();
        const sheet = wb.addWorksheet('Sheet1');
        sheet.addRow(['code', 'amount', 'active']);
        sheet.addRow(['X1', 42, true]);
        sheet.addRow(['X2', 99, false]);
        await wb.xlsx.writeFile(filePath);

        return loadBatchFileIntoDuckDb(conn, filePath, FileFormat.XLSX, jobDir);
      },
    );

    expect(validResult.fileHeaders).toEqual(['code', 'amount', 'active']);
    expect(validResult.totalRecords).toBe(2);
    await expect(fs.access(factory.getJobDir(validJobId))).rejects.toThrow();

    const corruptJobId = `unit-xlsx-corrupt-${Date.now()}`;
    await expect(
      factory.runWithEphemeralDb(corruptJobId, async ({ conn, jobDir }) => {
        const filePath = path.join(jobDir, 'corrupt.xlsx');
        await fs.writeFile(filePath, 'NOT_A_ZIP_ARCHIVE', 'utf8');
        return loadBatchFileIntoDuckDb(conn, filePath, FileFormat.XLSX, jobDir);
      }),
    ).rejects.toThrow(CorruptFileError);

    await expect(fs.access(factory.getJobDir(corruptJobId))).rejects.toThrow();
  });
});
