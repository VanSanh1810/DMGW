import * as fs from 'fs/promises';
import * as path from 'path';
import {
  type DatasetSchemaVersionDto,
  FileFormat,
  SchemaFieldDataType,
  SchemaVersionStatus,
  type SchemaAttachedRuleVersionDto,
  ValidationRuleStatus,
  ValidationRuleType,
  ValidationSeverity,
} from '@dmgw/shared';
import { DuckDbEphemeralFactory } from '../../../core/infrastructure/duckdb/duckdb.module';
import { type S3Service } from '../../../core/infrastructure/s3/s3.module';
import { type DatasetFacade } from '../../dataset/facades/dataset.facade';
import { type VersioningFacade } from '../../versioning/facades/versioning.facade';
import { loadBatchFileIntoDuckDb } from './intake-file-parser';
import {
  profileBatchInDuckDb,
  validateBatchInDuckDb,
  writeErrorReportCsv,
} from './intake-validator';

function buildSchema(overrides?: Partial<DatasetSchemaVersionDto>): DatasetSchemaVersionDto {
  return {
    id: '1',
    datasetId: '1',
    versionNumber: 1,
    status: SchemaVersionStatus.ACTIVE,
    fieldsDefinition: [
      { name: 'code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
      { name: 'age', dataType: SchemaFieldDataType.INTEGER, nullable: false, required: true },
      { name: 'email', dataType: SchemaFieldDataType.STRING, nullable: true, required: true },
      { name: 'status', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
      { name: 'birth_date', dataType: SchemaFieldDataType.DATE, nullable: true, required: false },
      { name: 'missing_req', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
    ],
    businessKeyColumns: ['code'],
    validationRuleVersionIds: [],
    validationRules: [],
    changeNote: null,
    activatedBy: '1',
    createdBy: '1',
    createdAt: new Date().toISOString(),
    activatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeRule(
  id: string,
  ruleCode: string,
  ruleType: ValidationRuleType,
  fieldName: string | null,
  severity: ValidationSeverity,
  ruleConfig: Record<string, unknown>,
  errorMessageTemplate: string | null = null,
): SchemaAttachedRuleVersionDto {
  return {
    validationRuleVersionId: id,
    validationRuleId: id,
    ruleCode,
    ruleName: ruleCode,
    fieldName,
    ruleType,
    ruleStatus: ValidationRuleStatus.ACTIVE,
    versionNumber: 1,
    severity,
    ruleConfig,
    errorMessageTemplate,
  };
}

describe('intake-validator (Unit)', () => {
  const factory = new DuckDbEphemeralFactory();

  it('profiles batch stats and duplicateBkCount accurately', async () => {
    const jobId = `unit-profile-${Date.now()}`;
    const schema = buildSchema({
      fieldsDefinition: [
        { name: 'code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
        { name: 'qty', dataType: SchemaFieldDataType.INTEGER, nullable: true, required: true },
      ],
    });

    const profile = await factory.runWithEphemeralDb(jobId, async ({ conn, jobDir }) => {
      const csvPath = path.join(jobDir, 'profile.csv');
      await fs.writeFile(csvPath, 'code,qty\nC1,10\nC1,20\nC2,\nC3,bad\n', 'utf8');
      const { fileHeaders, totalRecords } = await loadBatchFileIntoDuckDb(
        conn,
        csvPath,
        FileFormat.CSV,
        jobDir,
      );
      return profileBatchInDuckDb(conn, schema, fileHeaders, totalRecords);
    });

    expect(profile.totalRecords).toBe(4);
    expect(profile.duplicateBkCount).toBe(1);

    const qtyStat = profile.columnStats.find((c) => c.columnName === 'qty')!;
    expect(qtyStat.presentInFile).toBe(true);
    expect(qtyStat.nullCount).toBe(1);
    expect(qtyStat.nonNullCount).toBe(3);
    expect(qtyStat.invalidFormatCount).toBe(1);
  });

  it('evaluates structural checks, 8 rule types, ERROR vs WARNING separation, and writes UTF-8 BOM error CSV', async () => {
    const jobId = `unit-validate-${Date.now()}`;
    const schema = buildSchema({
      validationRules: [
        makeRule('1', 'R_REQ_EMAIL', ValidationRuleType.REQUIRED, 'email', ValidationSeverity.WARNING, {}),
        makeRule('2', 'R_TYPE_AGE', ValidationRuleType.DATA_TYPE, 'age', ValidationSeverity.ERROR, { dataType: SchemaFieldDataType.INTEGER }),
        makeRule('3', 'R_UQ_EMAIL', ValidationRuleType.UNIQUE, 'email', ValidationSeverity.ERROR, {}),
        makeRule('4', 'R_ENUM_STATUS', ValidationRuleType.ENUM, 'status', ValidationSeverity.ERROR, { allowedValues: ['OPEN', 'CLOSED'] }),
        makeRule('5', 'R_DATE_FMT', ValidationRuleType.DATE_FORMAT, 'birth_date', ValidationSeverity.ERROR, { format: 'YYYY-MM-DD' }),
        makeRule('6', 'R_RANGE_AGE', ValidationRuleType.NUMERIC_RANGE, 'age', ValidationSeverity.ERROR, { min: 18, max: 65 }),
        makeRule('7', 'R_LEN_CODE', ValidationRuleType.STRING_LENGTH, 'code', ValidationSeverity.WARNING, { minLength: 2, maxLength: 5 }),
        makeRule('8', 'R_BK', ValidationRuleType.BUSINESS_KEY, 'code', ValidationSeverity.ERROR, {}, 'Duplicate BK rule'),
      ],
    });

    const csv = [
      'code,age,email,status,birth_date',
      'A,10,dup@x.com,OPEN,2000-01-01', // short code (WARNING), age < 18 (ERROR)
      'A1,bad,dup@x.com,BAD,not-a-date', // non-int age, dup email, bad enum, bad date
      'A1,, ,CLOSED,1990-05-05', // dup BK, null status/email (WARNING on email)
    ].join('\n');

    let writtenCsv = '';
    const validation = await factory.runWithEphemeralDb(jobId, async ({ conn, jobDir }) => {
      const csvPath = path.join(jobDir, 'invalid.csv');
      await fs.writeFile(csvPath, `${csv}\n`, 'utf8');
      const { fileHeaders, totalRecords } = await loadBatchFileIntoDuckDb(
        conn,
        csvPath,
        FileFormat.CSV,
        jobDir,
      );

      const res = await validateBatchInDuckDb({
        conn,
        jobDir,
        projectId: '1',
        schema,
        fileHeaders,
        totalRecords,
        maxRecords: 100,
        datasetFacade: {} as DatasetFacade,
        versioningFacade: {} as VersioningFacade,
        s3Service: {} as S3Service,
      });

      const reportPath = path.join(jobDir, 'errors.csv');
      await writeErrorReportCsv(reportPath, res.findings);
      writtenCsv = await fs.readFile(reportPath, 'utf8');
      return res;
    });

    expect(validation.errorCount).toBeGreaterThan(0);
    expect(validation.warningCount).toBe(2); // R_LEN_CODE ('A') + R_REQ_EMAIL (row 3)
    expect(validation.errorSummary.totalErrors).toBe(validation.errorCount);
    expect(validation.errorSummary.totalWarnings).toBe(2);

    const ruleCodes = new Set(validation.errorSummary.byRule.map((r) => r.ruleCode));
    expect(ruleCodes).toEqual(
      new Set([
        'SCHEMA_REQUIRED_COLUMN',
        'SCHEMA_NOT_NULL',
        'SCHEMA_DATA_TYPE',
        'SCHEMA_BUSINESS_KEY',
        'R_REQ_EMAIL',
        'R_TYPE_AGE',
        'R_UQ_EMAIL',
        'R_ENUM_STATUS',
        'R_DATE_FMT',
        'R_RANGE_AGE',
        'R_LEN_CODE',
        'R_BK',
      ]),
    );

    expect(writtenCsv.startsWith('\uFEFF')).toBe(true);
    const lines = writtenCsv.slice(1).trim().split('\n');
    expect(lines[0]).toBe(
      'rowNumber,businessKey,fieldName,ruleCode,ruleVersion,ruleType,severity,rawValue,errorMessage',
    );
    expect(lines.length).toBe(1 + validation.findings.length);
  });
});
