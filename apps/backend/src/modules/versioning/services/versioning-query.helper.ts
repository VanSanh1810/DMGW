import {
  type DatasetSchemaVersionDto,
  ErrorCode,
  type QueryVersionRowsRequestDto,
  SchemaFieldDataType,
  type SchemaFieldDefinitionDto,
  type VersionRowFilterDto,
} from '@dmgw/shared';
import { HttpStatus } from '@nestjs/common';
import { AppError } from '../../../core/common/app-error';

export type VersionQuerySchema = Pick<
  DatasetSchemaVersionDto,
  'fieldsDefinition' | 'businessKeyColumns'
>;

export interface BuildVersionRowsQueryParams {
  parquetSourceSql: string;
  schema: VersionQuerySchema;
  query: QueryVersionRowsRequestDto;
  page: number;
  limit: number;
}

export interface BuiltVersionRowsSql {
  projectedColumns: string[];
  countSql: string;
  dataSql: string;
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const INTEGER_STRING_REGEX = /^-?\d+$/;
const DECIMAL_STRING_REGEX = /^-?\d+(\.\d+)?$/;

function validationError(message: string): AppError {
  return new AppError(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_ERROR, message);
}

export function quoteSqlIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

export function quoteSqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export function buildParquetSourceSql(uri: string): string {
  return `read_parquet(${quoteSqlLiteral(uri)})`;
}

function isValidCalendarDate(value: string): boolean {
  if (!ISO_DATE_REGEX.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    !Number.isNaN(dt.getTime()) &&
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m! - 1 &&
    dt.getUTCDate() === d
  );
}

function formatTypedSqlLiteral(value: unknown, field: SchemaFieldDefinitionDto): string {
  if (value === null || value === undefined || Array.isArray(value)) {
    throw validationError(`Filter value for column '${field.name}' must be a non-null scalar.`);
  }

  switch (field.dataType) {
    case SchemaFieldDataType.STRING:
    case SchemaFieldDataType.JSON:
      if (typeof value !== 'string') {
        throw validationError(`Filter value for ${field.dataType} column '${field.name}' must be a string.`);
      }
      return quoteSqlLiteral(value);

    case SchemaFieldDataType.INTEGER:
      if (typeof value === 'number') {
        if (!Number.isInteger(value) || !Number.isSafeInteger(value)) {
          throw validationError(`Filter value for INTEGER column '${field.name}' must be an integer.`);
        }
        return `CAST(${value} AS BIGINT)`;
      }
      if (typeof value === 'string' && INTEGER_STRING_REGEX.test(value)) {
        return `CAST(${quoteSqlLiteral(value)} AS BIGINT)`;
      }
      throw validationError(`Filter value for INTEGER column '${field.name}' must be an integer.`);

    case SchemaFieldDataType.DECIMAL:
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
          throw validationError(`Filter value for DECIMAL column '${field.name}' must be a finite number.`);
        }
        return `CAST(${value} AS DOUBLE)`;
      }
      if (typeof value === 'string' && DECIMAL_STRING_REGEX.test(value)) {
        return `CAST(${quoteSqlLiteral(value)} AS DOUBLE)`;
      }
      throw validationError(`Filter value for DECIMAL column '${field.name}' must be a number.`);

    case SchemaFieldDataType.BOOLEAN:
      if (typeof value !== 'boolean') {
        throw validationError(`Filter value for BOOLEAN column '${field.name}' must be a boolean.`);
      }
      return value ? 'TRUE' : 'FALSE';

    case SchemaFieldDataType.DATE:
      if (typeof value !== 'string' || !isValidCalendarDate(value)) {
        throw validationError(
          `Filter value for DATE column '${field.name}' must be a valid YYYY-MM-DD date string.`,
        );
      }
      return `CAST(${quoteSqlLiteral(value)} AS DATE)`;

    case SchemaFieldDataType.TIMESTAMP:
      if (typeof value !== 'string' || value.trim().length === 0 || Number.isNaN(Date.parse(value))) {
        throw validationError(
          `Filter value for TIMESTAMP column '${field.name}' must be a valid ISO-8601 timestamp string.`,
        );
      }
      return `CAST(${quoteSqlLiteral(value)} AS TIMESTAMPTZ)`;

    default:
      throw validationError(`Unsupported data type for column '${field.name}'.`);
  }
}

function buildFilterPredicate(
  filter: VersionRowFilterDto,
  fieldMap: Map<string, SchemaFieldDefinitionDto>,
): string {
  const field = fieldMap.get(filter.field);
  if (!field) {
    throw validationError(`Unknown filter column '${filter.field}'.`);
  }

  const colSql = quoteSqlIdent(field.name);

  switch (filter.op) {
    case 'IS_NULL':
      if (filter.value !== undefined && filter.value !== null) {
        throw validationError(
          `Filter '${field.name}' with op 'IS_NULL' must not provide a non-null value.`,
        );
      }
      return `${colSql} IS NULL`;

    case 'IS_NOT_NULL':
      if (filter.value !== undefined && filter.value !== null) {
        throw validationError(
          `Filter '${field.name}' with op 'IS_NOT_NULL' must not provide a non-null value.`,
        );
      }
      return `${colSql} IS NOT NULL`;

    case 'EQ':
      return `${colSql} = ${formatTypedSqlLiteral(filter.value, field)}`;

    case 'NEQ':
      return `${colSql} <> ${formatTypedSqlLiteral(filter.value, field)}`;

    case 'GTE':
    case 'LTE': {
      if (
        field.dataType === SchemaFieldDataType.BOOLEAN ||
        field.dataType === SchemaFieldDataType.JSON
      ) {
        throw validationError(
          `Operator '${filter.op}' is not supported for ${field.dataType} column '${field.name}'.`,
        );
      }
      const sqlOp = filter.op === 'GTE' ? '>=' : '<=';
      return `${colSql} ${sqlOp} ${formatTypedSqlLiteral(filter.value, field)}`;
    }

    case 'IN': {
      if (!Array.isArray(filter.value) || filter.value.length === 0) {
        throw validationError(`Filter '${field.name}' with op 'IN' requires a non-empty array.`);
      }
      const literals = filter.value.map((item) => formatTypedSqlLiteral(item, field));
      return `${colSql} IN (${literals.join(', ')})`;
    }

    case 'CONTAINS': {
      if (typeof filter.value !== 'string') {
        throw validationError(
          `Filter '${field.name}' with op 'CONTAINS' requires a string value.`,
        );
      }
      const pattern = `%${escapeLikePattern(filter.value)}%`;
      return `CAST(${colSql} AS VARCHAR) ILIKE ${quoteSqlLiteral(pattern)} ESCAPE '\\'`;
    }

    default:
      throw validationError(`Unsupported filter operator '${String(filter.op)}'.`);
  }
}

export function buildVersionRowsQuerySql(params: BuildVersionRowsQueryParams): BuiltVersionRowsSql {
  const { parquetSourceSql, schema, query, page, limit } = params;

  if (!Number.isInteger(page) || page < 1) {
    throw validationError('page must be a positive integer.');
  }
  if (!Number.isInteger(limit) || limit < 1) {
    throw validationError('limit must be a positive integer.');
  }

  const fieldMap = new Map<string, SchemaFieldDefinitionDto>(
    schema.fieldsDefinition.map((f) => [f.name, f]),
  );

  // 1. Validate and resolve projected columns
  let projectedColumns: string[];
  if (query.columns && query.columns.length > 0) {
    for (const col of query.columns) {
      if (!fieldMap.has(col)) {
        throw validationError(`Unknown column '${col}' in columns.`);
      }
    }
    projectedColumns = Array.from(new Set(query.columns));
  } else {
    projectedColumns = schema.fieldsDefinition.map((f) => f.name);
  }

  // 2. Build WHERE predicates (filters + BK search)
  const whereParts: string[] = [];

  for (const filter of query.filters ?? []) {
    whereParts.push(buildFilterPredicate(filter, fieldMap));
  }

  if (query.search !== undefined && query.search.trim().length > 0) {
    const bkCols = schema.businessKeyColumns.filter((c) => fieldMap.has(c));
    if (bkCols.length > 0) {
      const pattern = `%${escapeLikePattern(query.search.trim())}%`;
      const patternLit = quoteSqlLiteral(pattern);
      const bkPredicates = bkCols.map(
        (c) => `CAST(${quoteSqlIdent(c)} AS VARCHAR) ILIKE ${patternLit} ESCAPE '\\'`,
      );
      whereParts.push(`(${bkPredicates.join(' OR ')})`);
    }
  }

  const whereSql = whereParts.length > 0 ? ` WHERE ${whereParts.join(' AND ')}` : '';

  // 3. Build ORDER BY (forbid JSON sort; default to businessKeyColumns ASC)
  const orderParts: string[] = [];
  if (query.sort && query.sort.length > 0) {
    for (const sortSpec of query.sort) {
      const field = fieldMap.get(sortSpec.field);
      if (!field) {
        throw validationError(`Unknown sort column '${sortSpec.field}'.`);
      }
      if (field.dataType === SchemaFieldDataType.JSON) {
        throw validationError(`Sorting by JSON column '${field.name}' is not supported.`);
      }
      if (sortSpec.direction !== 'ASC' && sortSpec.direction !== 'DESC') {
        throw validationError(`Invalid sort direction '${String(sortSpec.direction)}'.`);
      }
      orderParts.push(`${quoteSqlIdent(field.name)} ${sortSpec.direction}`);
    }
  } else {
    for (const bkCol of schema.businessKeyColumns) {
      const field = fieldMap.get(bkCol);
      if (field && field.dataType !== SchemaFieldDataType.JSON) {
        orderParts.push(`${quoteSqlIdent(field.name)} ASC`);
      }
    }
  }

  const orderBySql = orderParts.length > 0 ? ` ORDER BY ${orderParts.join(', ')}` : '';
  const selectSql = projectedColumns.map((c) => quoteSqlIdent(c)).join(', ');
  const offset = (page - 1) * limit;

  return {
    projectedColumns,
    countSql: `SELECT COUNT(*)::BIGINT AS total FROM ${parquetSourceSql}${whereSql};`,
    dataSql: `SELECT ${selectSql} FROM ${parquetSourceSql}${whereSql}${orderBySql} LIMIT ${limit} OFFSET ${offset};`,
  };
}

function normalizeCellValue(raw: unknown, dataType: SchemaFieldDataType): unknown {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === 'bigint') {
    const asNum = Number(raw);
    return Number.isSafeInteger(asNum) ? asNum : raw.toString();
  }

  switch (dataType) {
    case SchemaFieldDataType.INTEGER:
      if (typeof raw === 'string' && INTEGER_STRING_REGEX.test(raw)) {
        const asNum = Number(raw);
        return Number.isSafeInteger(asNum) ? asNum : raw;
      }
      return raw;

    case SchemaFieldDataType.DECIMAL:
      if (typeof raw === 'string' && raw.trim() !== '') {
        const asNum = Number(raw);
        return Number.isFinite(asNum) ? asNum : raw;
      }
      return raw;

    case SchemaFieldDataType.BOOLEAN:
      if (typeof raw === 'string') {
        if (raw === 'true') return true;
        if (raw === 'false') return false;
      }
      return raw;

    case SchemaFieldDataType.JSON:
      if (typeof raw === 'string') {
        try {
          return JSON.parse(raw);
        } catch {
          return raw;
        }
      }
      return raw;

    case SchemaFieldDataType.DATE:
    case SchemaFieldDataType.TIMESTAMP:
    case SchemaFieldDataType.STRING:
    default:
      return raw;
  }
}

export function normalizeDuckDbVersionRows(
  rawRows: Array<Record<string, unknown>>,
  schema: VersionQuerySchema,
  projectedColumns: string[],
): Array<Record<string, unknown>> {
  const fieldMap = new Map<string, SchemaFieldDefinitionDto>(
    schema.fieldsDefinition.map((f) => [f.name, f]),
  );

  return rawRows.map((row) => {
    const normalized: Record<string, unknown> = {};
    for (const col of projectedColumns) {
      const def = fieldMap.get(col);
      normalized[col] = def ? normalizeCellValue(row[col], def.dataType) : (row[col] ?? null);
    }
    return normalized;
  });
}
