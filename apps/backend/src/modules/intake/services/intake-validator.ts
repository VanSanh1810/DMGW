import * as fs from 'fs/promises';
import * as path from 'path';
import {
  type ColumnProfileStatDto,
  type DatasetSchemaVersionDto,
  SchemaFieldDataType,
  type SchemaFieldDefinitionDto,
  type ValidationErrorSummaryDto,
  type ValidationRuleErrorSummaryDto,
  ValidationRuleType,
  ValidationSeverity,
} from '@dmgw/shared';
import { type DuckDBConnection } from '@duckdb/node-api';
import { type S3Service } from '../../../core/infrastructure/s3/s3.module';
import { type DatasetFacade } from '../../dataset/facades/dataset.facade';
import { type VersioningFacade } from '../../versioning/facades/versioning.facade';
import { csvEscape, quoteIdent, quoteLiteral } from './intake-file-parser';

export interface ValidationFinding {
  rowNumber: number | null;
  businessKey: string;
  fieldName: string | null;
  ruleCode: string;
  ruleVersion: number | null;
  ruleType: string;
  severity: ValidationSeverity;
  rawValue: string;
  errorMessage: string;
}

function trimmedExpr(colName: string): string {
  return `NULLIF(TRIM(${quoteIdent(colName)}), '')`;
}

function typePredicate(colName: string, dataType: SchemaFieldDataType): string {
  const expr = trimmedExpr(colName);
  switch (dataType) {
    case SchemaFieldDataType.INTEGER:
      return `(regexp_matches(${expr}, '^-?[0-9]+$') AND TRY_CAST(${expr} AS BIGINT) IS NOT NULL)`;
    case SchemaFieldDataType.DECIMAL:
      return `(TRY_CAST(${expr} AS DOUBLE) IS NOT NULL AND isfinite(TRY_CAST(${expr} AS DOUBLE)))`;
    case SchemaFieldDataType.BOOLEAN:
      return `(LOWER(${expr}) IN ('true', 'false', '1', '0'))`;
    case SchemaFieldDataType.DATE:
      return `(TRY_CAST(${expr} AS DATE) IS NOT NULL)`;
    case SchemaFieldDataType.TIMESTAMP:
      return `(TRY_CAST(${expr} AS TIMESTAMPTZ) IS NOT NULL)`;
    case SchemaFieldDataType.JSON:
      return `json_valid(${expr})`;
    case SchemaFieldDataType.STRING:
    default:
      return 'TRUE';
  }
}

function toDuckDbStrptimeFormat(format: string): string {
  if (format.includes('%')) return format;
  return format
    .replace(/YYYY/g, '%Y')
    .replace(/MM/g, '%m')
    .replace(/DD/g, '%d')
    .replace(/HH/g, '%H')
    .replace(/mm/g, '%M')
    .replace(/ss/g, '%S');
}

function buildBusinessKeySelect(
  businessKeyColumns: string[],
  headerSet: Set<string>,
): string {
  if (
    businessKeyColumns.length === 0 ||
    !businessKeyColumns.every((col) => headerSet.has(col))
  ) {
    return `'' AS __bk`;
  }
  const parts = businessKeyColumns.map(
    (col) => `COALESCE(${trimmedExpr(col)}, '')`,
  );
  return `${parts.join(` || '|' || `)} AS __bk`;
}

export async function profileBatchInDuckDb(
  conn: DuckDBConnection,
  schema: DatasetSchemaVersionDto,
  fileHeaders: string[],
  totalRecords: number,
): Promise<{
  totalRecords: number;
  duplicateBkCount: number;
  columnStats: ColumnProfileStatDto[];
}> {
  const headerSet = new Set(fileHeaders);
  let duplicateBkCount = 0;

  if (
    totalRecords > 0 &&
    schema.businessKeyColumns.length > 0 &&
    schema.businessKeyColumns.every((col) => headerSet.has(col))
  ) {
    const nonNullFilter = schema.businessKeyColumns
      .map((col) => `${trimmedExpr(col)} IS NOT NULL`)
      .join(' AND ');
    const groupBy = schema.businessKeyColumns.map(quoteIdent).join(', ');
    const dupReader = await conn.runAndReadAll(`
      SELECT COALESCE(SUM(cnt - 1), 0)::BIGINT AS dup_count
      FROM (
        SELECT COUNT(*) AS cnt
        FROM raw_batch
        WHERE ${nonNullFilter}
        GROUP BY ${groupBy}
        HAVING COUNT(*) > 1
      ) t;
    `);
    const dupRows = dupReader.getRowObjectsJson() as Array<{ dup_count?: unknown }>;
    duplicateBkCount = Number(dupRows[0]?.dup_count ?? 0);
  }

  const orderedColumns: Array<{
    name: string;
    declaredDataType: SchemaFieldDataType | null;
  }> = schema.fieldsDefinition.map((f) => ({
    name: f.name,
    declaredDataType: f.dataType,
  }));

  const declaredNames = new Set(orderedColumns.map((c) => c.name));
  for (const header of fileHeaders) {
    if (!declaredNames.has(header)) {
      orderedColumns.push({ name: header, declaredDataType: null });
    }
  }

  const columnStats: ColumnProfileStatDto[] = [];

  for (const col of orderedColumns) {
    const presentInFile = headerSet.has(col.name);
    if (!presentInFile) {
      columnStats.push({
        columnName: col.name,
        declaredDataType: col.declaredDataType,
        inferredDataType: 'UNKNOWN',
        presentInFile: false,
        totalCount: totalRecords,
        nullCount: totalRecords,
        nonNullCount: 0,
        distinctCount: 0,
        minValue: null,
        maxValue: null,
        invalidFormatCount: 0,
        sampleValues: [],
      });
      continue;
    }

    const expr = trimmedExpr(col.name);
    const invalidExpr =
      col.declaredDataType && col.declaredDataType !== SchemaFieldDataType.STRING
        ? `COUNT(*) FILTER (WHERE ${expr} IS NOT NULL AND NOT ${typePredicate(col.name, col.declaredDataType)})::BIGINT`
        : '0::BIGINT';

    const statsReader = await conn.runAndReadAll(`
      SELECT
        COUNT(*) FILTER (WHERE ${expr} IS NULL)::BIGINT AS null_count,
        COUNT(${expr})::BIGINT AS non_null_count,
        COUNT(DISTINCT ${expr})::BIGINT AS distinct_count,
        MIN(${expr}) AS min_val,
        MAX(${expr}) AS max_val,
        ${invalidExpr} AS invalid_count,
        COUNT(*) FILTER (WHERE ${expr} IS NOT NULL AND ${typePredicate(col.name, SchemaFieldDataType.INTEGER)})::BIGINT AS int_ok,
        COUNT(*) FILTER (WHERE ${expr} IS NOT NULL AND ${typePredicate(col.name, SchemaFieldDataType.DECIMAL)})::BIGINT AS dec_ok,
        COUNT(*) FILTER (WHERE ${expr} IS NOT NULL AND ${typePredicate(col.name, SchemaFieldDataType.BOOLEAN)})::BIGINT AS bool_ok,
        COUNT(*) FILTER (WHERE ${expr} IS NOT NULL AND ${typePredicate(col.name, SchemaFieldDataType.DATE)})::BIGINT AS date_ok,
        COUNT(*) FILTER (WHERE ${expr} IS NOT NULL AND ${typePredicate(col.name, SchemaFieldDataType.TIMESTAMP)})::BIGINT AS ts_ok
      FROM raw_batch;
    `);
    const s = (statsReader.getRowObjectsJson()[0] ?? {}) as Record<string, unknown>;
    const nullCount = Number(s.null_count ?? 0);
    const nonNullCount = Number(s.non_null_count ?? 0);
    const distinctCount = Number(s.distinct_count ?? 0);
    const invalidFormatCount = Number(s.invalid_count ?? 0);

    let inferredDataType = 'STRING';
    if (nonNullCount === 0) {
      inferredDataType = 'UNKNOWN';
    } else if (Number(s.int_ok ?? 0) === nonNullCount) {
      inferredDataType = SchemaFieldDataType.INTEGER;
    } else if (Number(s.dec_ok ?? 0) === nonNullCount) {
      inferredDataType = SchemaFieldDataType.DECIMAL;
    } else if (Number(s.bool_ok ?? 0) === nonNullCount) {
      inferredDataType = SchemaFieldDataType.BOOLEAN;
    } else if (Number(s.date_ok ?? 0) === nonNullCount) {
      inferredDataType = SchemaFieldDataType.DATE;
    } else if (Number(s.ts_ok ?? 0) === nonNullCount) {
      inferredDataType = SchemaFieldDataType.TIMESTAMP;
    }

    const sampleReader = await conn.runAndReadAll(`
      SELECT DISTINCT ${expr} AS val
      FROM raw_batch
      WHERE ${expr} IS NOT NULL
      LIMIT 5;
    `);
    const sampleValues = (
      sampleReader.getRowObjectsJson() as Array<{ val?: unknown }>
    ).map((r) => String(r.val ?? ''));

    columnStats.push({
      columnName: col.name,
      declaredDataType: col.declaredDataType,
      inferredDataType,
      presentInFile: true,
      totalCount: totalRecords,
      nullCount,
      nonNullCount,
      distinctCount,
      minValue: s.min_val !== null && s.min_val !== undefined ? String(s.min_val) : null,
      maxValue: s.max_val !== null && s.max_val !== undefined ? String(s.max_val) : null,
      invalidFormatCount,
      sampleValues,
    });
  }

  return { totalRecords, duplicateBkCount, columnStats };
}

async function queryFindings(
  conn: DuckDBConnection,
  sql: string,
  meta: Omit<ValidationFinding, 'rowNumber' | 'businessKey' | 'rawValue' | 'errorMessage'> & {
    errorMessage: string | ((row: Record<string, unknown>) => string);
  },
): Promise<ValidationFinding[]> {
  const reader = await conn.runAndReadAll(sql);
  const rows = reader.getRowObjectsJson() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    rowNumber: row.__row_num !== null && row.__row_num !== undefined ? Number(row.__row_num) : null,
    businessKey: String(row.__bk ?? ''),
    fieldName: meta.fieldName,
    ruleCode: meta.ruleCode,
    ruleVersion: meta.ruleVersion,
    ruleType: meta.ruleType,
    severity: meta.severity,
    rawValue: row.raw_val !== null && row.raw_val !== undefined ? String(row.raw_val) : '',
    errorMessage:
      typeof meta.errorMessage === 'function' ? meta.errorMessage(row) : meta.errorMessage,
  }));
}

export async function validateBatchInDuckDb(params: {
  conn: DuckDBConnection;
  jobDir: string;
  projectId: string;
  schema: DatasetSchemaVersionDto;
  fileHeaders: string[];
  totalRecords: number;
  maxRecords: number;
  datasetFacade: DatasetFacade;
  versioningFacade: VersioningFacade;
  s3Service: S3Service;
}): Promise<{
  errorCount: number;
  warningCount: number;
  errorSummary: ValidationErrorSummaryDto;
  findings: ValidationFinding[];
}> {
  const {
    conn,
    jobDir,
    projectId,
    schema,
    fileHeaders,
    totalRecords,
    maxRecords,
    datasetFacade,
    versioningFacade,
    s3Service,
  } = params;

  const headerSet = new Set(fileHeaders);
  const bkSelect = buildBusinessKeySelect(schema.businessKeyColumns, headerSet);
  const schemaFieldMap = new Map<string, SchemaFieldDefinitionDto>(
    schema.fieldsDefinition.map((f) => [f.name, f]),
  );
  const findings: ValidationFinding[] = [];
  const downloadedRefParquet = new Map<string, string>();

  // 1. Built-in Schema Structural Checks (ERROR)
  for (const field of schema.fieldsDefinition) {
    if (field.required && !headerSet.has(field.name)) {
      findings.push({
        rowNumber: null,
        businessKey: '',
        fieldName: field.name,
        ruleCode: 'SCHEMA_REQUIRED_COLUMN',
        ruleVersion: null,
        ruleType: 'SCHEMA_REQUIRED_COLUMN',
        severity: ValidationSeverity.ERROR,
        rawValue: '',
        errorMessage: `Required column '${field.name}' is missing from file.`,
      });
    }
  }

  for (const field of schema.fieldsDefinition) {
    if (!headerSet.has(field.name)) continue;
    const expr = trimmedExpr(field.name);

    if (!field.nullable) {
      findings.push(
        ...(await queryFindings(
          conn,
          `SELECT __row_num, ${bkSelect}, COALESCE(${quoteIdent(field.name)}, '') AS raw_val
           FROM raw_batch
           WHERE ${expr} IS NULL
           ORDER BY __row_num;`,
          {
            fieldName: field.name,
            ruleCode: 'SCHEMA_NOT_NULL',
            ruleVersion: null,
            ruleType: 'SCHEMA_NOT_NULL',
            severity: ValidationSeverity.ERROR,
            errorMessage: `Column '${field.name}' cannot be null or empty.`,
          },
        )),
      );
    }

    if (field.dataType !== SchemaFieldDataType.STRING) {
      findings.push(
        ...(await queryFindings(
          conn,
          `SELECT __row_num, ${bkSelect}, ${expr} AS raw_val
           FROM raw_batch
           WHERE ${expr} IS NOT NULL AND NOT ${typePredicate(field.name, field.dataType)}
           ORDER BY __row_num;`,
          {
            fieldName: field.name,
            ruleCode: 'SCHEMA_DATA_TYPE',
            ruleVersion: null,
            ruleType: 'SCHEMA_DATA_TYPE',
            severity: ValidationSeverity.ERROR,
            errorMessage: `Column '${field.name}' must be a valid ${field.dataType}.`,
          },
        )),
      );
    }
  }

  const bkAllPresent =
    schema.businessKeyColumns.length > 0 &&
    schema.businessKeyColumns.every((col) => headerSet.has(col));

  const runBusinessKeyCheck = async (
    ruleCode: string,
    ruleVersion: number | null,
    ruleType: string,
    severity: ValidationSeverity,
    customMessage: string | null,
  ) => {
    if (!bkAllPresent) return;
    const anyNull = schema.businessKeyColumns
      .map((col) => `${trimmedExpr(col)} IS NULL`)
      .join(' OR ');
    const allNotNull = schema.businessKeyColumns
      .map((col) => `${trimmedExpr(col)} IS NOT NULL`)
      .join(' AND ');
    const partitionCols = schema.businessKeyColumns.map((c) => trimmedExpr(c)).join(', ');

    findings.push(
      ...(await queryFindings(
        conn,
        `WITH bk_eval AS (
           SELECT
             __row_num,
             ${bkSelect},
             (${anyNull}) AS has_null_bk,
             CASE WHEN (${allNotNull}) THEN COUNT(*) OVER (PARTITION BY ${partitionCols}) ELSE 1 END AS bk_cnt
           FROM raw_batch
         )
         SELECT __row_num, __bk, __bk AS raw_val, has_null_bk
         FROM bk_eval
         WHERE has_null_bk OR bk_cnt > 1
         ORDER BY __row_num;`,
        {
          fieldName: schema.businessKeyColumns.join(','),
          ruleCode,
          ruleVersion,
          ruleType,
          severity,
          errorMessage: (row) =>
            customMessage ??
            (row.has_null_bk
              ? 'Business key contains null or empty component.'
              : 'Duplicate composite business key.'),
        },
      )),
    );
  };

  await runBusinessKeyCheck(
    'SCHEMA_BUSINESS_KEY',
    null,
    'SCHEMA_BUSINESS_KEY',
    ValidationSeverity.ERROR,
    null,
  );

  if (totalRecords > maxRecords) {
    findings.push({
      rowNumber: null,
      businessKey: '',
      fieldName: null,
      ruleCode: 'DATASET_MAX_RECORDS',
      ruleVersion: null,
      ruleType: 'DATASET_MAX_RECORDS',
      severity: ValidationSeverity.ERROR,
      rawValue: String(totalRecords),
      errorMessage: `Batch record count (${totalRecords}) exceeds maximum allowed (${maxRecords}).`,
    });
  }

  // 2. Attached Schema Validation Rules (All 9 ValidationRuleTypes)
  for (const rule of schema.validationRules) {
    const fieldName = rule.fieldName;
    const cfg = rule.ruleConfig ?? {};
    const msg = rule.errorMessageTemplate;

    if (rule.ruleType === ValidationRuleType.BUSINESS_KEY) {
      await runBusinessKeyCheck(
        rule.ruleCode,
        rule.versionNumber,
        ValidationRuleType.BUSINESS_KEY,
        rule.severity,
        msg,
      );
      continue;
    }

    if (!fieldName || !headerSet.has(fieldName)) {
      continue;
    }

    const expr = trimmedExpr(fieldName);
    const meta = {
      fieldName,
      ruleCode: rule.ruleCode,
      ruleVersion: rule.versionNumber,
      ruleType: rule.ruleType,
      severity: rule.severity,
    };

    switch (rule.ruleType) {
      case ValidationRuleType.REQUIRED: {
        findings.push(
          ...(await queryFindings(
            conn,
            `SELECT __row_num, ${bkSelect}, COALESCE(${quoteIdent(fieldName)}, '') AS raw_val
             FROM raw_batch
             WHERE ${expr} IS NULL
             ORDER BY __row_num;`,
            {
              ...meta,
              errorMessage: msg ?? `Field '${fieldName}' is required.`,
            },
          )),
        );
        break;
      }

      case ValidationRuleType.DATA_TYPE: {
        const targetType =
          (cfg.dataType as SchemaFieldDataType | undefined) ??
          schemaFieldMap.get(fieldName)?.dataType ??
          SchemaFieldDataType.STRING;
        if (targetType !== SchemaFieldDataType.STRING) {
          findings.push(
            ...(await queryFindings(
              conn,
              `SELECT __row_num, ${bkSelect}, ${expr} AS raw_val
               FROM raw_batch
               WHERE ${expr} IS NOT NULL AND NOT ${typePredicate(fieldName, targetType)}
               ORDER BY __row_num;`,
              {
                ...meta,
                errorMessage: msg ?? `Field '${fieldName}' must match ${targetType}.`,
              },
            )),
          );
        }
        break;
      }

      case ValidationRuleType.UNIQUE: {
        findings.push(
          ...(await queryFindings(
            conn,
            `WITH uq AS (
               SELECT __row_num, ${bkSelect}, ${expr} AS raw_val,
                 COUNT(*) OVER (PARTITION BY ${expr}) AS cnt
               FROM raw_batch
               WHERE ${expr} IS NOT NULL
             )
             SELECT __row_num, __bk, raw_val
             FROM uq
             WHERE cnt > 1
             ORDER BY __row_num;`,
            {
              ...meta,
              errorMessage: msg ?? `Field '${fieldName}' must be unique.`,
            },
          )),
        );
        break;
      }

      case ValidationRuleType.ENUM: {
        const allowed = Array.isArray(cfg.allowedValues)
          ? cfg.allowedValues.map((v) => String(v))
          : [];
        const predicate =
          allowed.length === 0
            ? 'TRUE'
            : `${expr} NOT IN (${allowed.map(quoteLiteral).join(', ')})`;
        findings.push(
          ...(await queryFindings(
            conn,
            `SELECT __row_num, ${bkSelect}, ${expr} AS raw_val
             FROM raw_batch
             WHERE ${expr} IS NOT NULL AND ${predicate}
             ORDER BY __row_num;`,
            {
              ...meta,
              errorMessage:
                msg ??
                `Field '${fieldName}' must be one of: ${allowed.join(', ')}.`,
            },
          )),
        );
        break;
      }

      case ValidationRuleType.REFERENCE: {
        const targetDatasetId =
          typeof cfg.targetDatasetId === 'string' ? cfg.targetDatasetId : undefined;
        const targetDatasetCode =
          typeof cfg.targetDatasetCode === 'string' ? cfg.targetDatasetCode : undefined;
        const targetField =
          typeof cfg.targetField === 'string' ? cfg.targetField.trim() : '';

        const target = targetDatasetId
          ? await datasetFacade.getDatasetById(targetDatasetId)
          : targetDatasetCode
            ? await datasetFacade.getDatasetByCodeInProject(projectId, targetDatasetCode)
            : null;

        if (!target || target.projectId !== projectId || !targetField) {
          findings.push(
            ...(await queryFindings(
              conn,
              `SELECT __row_num, ${bkSelect}, ${expr} AS raw_val
               FROM raw_batch
               WHERE ${expr} IS NOT NULL
               ORDER BY __row_num;`,
              {
                ...meta,
                errorMessage:
                  msg ?? `Reference target dataset or field for '${fieldName}' is invalid.`,
              },
            )),
          );
          break;
        }

        const pub = await versioningFacade.getPublishedVersionForDataset(target.id);
        if (!pub) {
          findings.push(
            ...(await queryFindings(
              conn,
              `SELECT __row_num, ${bkSelect}, ${expr} AS raw_val
               FROM raw_batch
               WHERE ${expr} IS NOT NULL
               ORDER BY __row_num;`,
              {
                ...meta,
                errorMessage:
                  msg ??
                  `Reference target dataset '${target.code}' has no published version.`,
              },
            )),
          );
          break;
        }

        let refPath = downloadedRefParquet.get(target.id);
        if (!refPath) {
          refPath = path.join(jobDir, `ref_${target.id}.parquet`);
          await s3Service.downloadToFile(pub.s3Key, refPath);
          downloadedRefParquet.set(target.id, refPath);
        }

        const duckRefPath = refPath.replace(/\\/g, '/');
        findings.push(
          ...(await queryFindings(
            conn,
            `SELECT r.__row_num, ${bkSelect}, NULLIF(TRIM(r.${quoteIdent(fieldName)}), '') AS raw_val
             FROM raw_batch r
             ANTI JOIN (
               SELECT DISTINCT TRIM(CAST(${quoteIdent(targetField)} AS VARCHAR)) AS ref_val
               FROM read_parquet(${quoteLiteral(duckRefPath)})
               WHERE ${quoteIdent(targetField)} IS NOT NULL
             ) ref ON TRIM(r.${quoteIdent(fieldName)}) = ref.ref_val
             WHERE NULLIF(TRIM(r.${quoteIdent(fieldName)}), '') IS NOT NULL
             ORDER BY r.__row_num;`,
            {
              ...meta,
              errorMessage:
                msg ??
                `Value in '${fieldName}' does not exist in '${target.code}.${targetField}'.`,
            },
          )),
        );
        break;
      }

      case ValidationRuleType.DATE_FORMAT: {
        const format = typeof cfg.format === 'string' ? cfg.format : 'YYYY-MM-DD';
        const strptimeFmt = toDuckDbStrptimeFormat(format);
        findings.push(
          ...(await queryFindings(
            conn,
            `SELECT __row_num, ${bkSelect}, ${expr} AS raw_val
             FROM raw_batch
             WHERE ${expr} IS NOT NULL AND try_strptime(${expr}, ${quoteLiteral(strptimeFmt)}) IS NULL
             ORDER BY __row_num;`,
            {
              ...meta,
              errorMessage:
                msg ?? `Field '${fieldName}' does not match date format '${format}'.`,
            },
          )),
        );
        break;
      }

      case ValidationRuleType.NUMERIC_RANGE: {
        const min = typeof cfg.min === 'number' ? cfg.min : undefined;
        const max = typeof cfg.max === 'number' ? cfg.max : undefined;
        const checks = [`TRY_CAST(${expr} AS DOUBLE) IS NULL`];
        if (min !== undefined) {
          checks.push(`TRY_CAST(${expr} AS DOUBLE) < ${min}`);
        }
        if (max !== undefined) {
          checks.push(`TRY_CAST(${expr} AS DOUBLE) > ${max}`);
        }
        findings.push(
          ...(await queryFindings(
            conn,
            `SELECT __row_num, ${bkSelect}, ${expr} AS raw_val
             FROM raw_batch
             WHERE ${expr} IS NOT NULL AND (${checks.join(' OR ')})
             ORDER BY __row_num;`,
            {
              ...meta,
              errorMessage:
                msg ??
                `Field '${fieldName}' is outside allowed numeric range [${min ?? '-inf'}, ${max ?? '+inf'}].`,
            },
          )),
        );
        break;
      }

      case ValidationRuleType.STRING_LENGTH: {
        const minLen = typeof cfg.minLength === 'number' ? cfg.minLength : undefined;
        const maxLen = typeof cfg.maxLength === 'number' ? cfg.maxLength : undefined;
        const checks: string[] = [];
        if (minLen !== undefined) checks.push(`LENGTH(${expr}) < ${minLen}`);
        if (maxLen !== undefined) checks.push(`LENGTH(${expr}) > ${maxLen}`);
        if (checks.length > 0) {
          findings.push(
            ...(await queryFindings(
              conn,
              `SELECT __row_num, ${bkSelect}, ${expr} AS raw_val
               FROM raw_batch
               WHERE ${expr} IS NOT NULL AND (${checks.join(' OR ')})
               ORDER BY __row_num;`,
              {
                ...meta,
                errorMessage:
                  msg ??
                  `Field '${fieldName}' length must be within [${minLen ?? 0}, ${maxLen ?? 'inf'}].`,
              },
            )),
          );
        }
        break;
      }

      default:
        break;
    }
  }

  let errorCount = 0;
  let warningCount = 0;
  const byRuleMap = new Map<string, ValidationRuleErrorSummaryDto>();

  for (const f of findings) {
    if (f.severity === ValidationSeverity.ERROR) {
      errorCount += 1;
    } else {
      warningCount += 1;
    }

    const key = `${f.ruleCode}::${f.ruleVersion ?? ''}::${f.fieldName ?? ''}::${f.severity}`;
    let entry = byRuleMap.get(key);
    if (!entry) {
      entry = {
        ruleCode: f.ruleCode,
        ruleVersion: f.ruleVersion,
        ruleType: f.ruleType,
        fieldName: f.fieldName,
        severity: f.severity,
        count: 0,
        sampleMessages: [],
      };
      byRuleMap.set(key, entry);
    }
    entry.count += 1;
    if (
      entry.sampleMessages.length < 5 &&
      !entry.sampleMessages.includes(f.errorMessage)
    ) {
      entry.sampleMessages.push(f.errorMessage);
    }
  }

  return {
    errorCount,
    warningCount,
    errorSummary: {
      totalErrors: errorCount,
      totalWarnings: warningCount,
      byRule: Array.from(byRuleMap.values()),
    },
    findings,
  };
}

export async function writeErrorReportCsv(
  filePath: string,
  findings: ValidationFinding[],
): Promise<void> {
  const header =
    'rowNumber,businessKey,fieldName,ruleCode,ruleVersion,ruleType,severity,rawValue,errorMessage';
  const lines = [header];

  for (const f of findings) {
    lines.push(
      [
        f.rowNumber === null ? '' : String(f.rowNumber),
        f.businessKey,
        f.fieldName ?? '',
        f.ruleCode,
        f.ruleVersion === null ? '' : String(f.ruleVersion),
        f.ruleType,
        f.severity,
        f.rawValue,
        f.errorMessage,
      ]
        .map(csvEscape)
        .join(','),
    );
  }

  await fs.writeFile(filePath, `\uFEFF${lines.join('\n')}\n`, 'utf8');
}
