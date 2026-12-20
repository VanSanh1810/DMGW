import { createHash } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  type DatasetSchemaVersionDto,
  ImportMode,
  ReconciliationClassification,
  type SchemaFieldDataType,
  type SchemaFieldDefinitionDto,
  type SourceScopeDto,
} from '@dmgw/shared';
import { type DuckDBConnection } from '@duckdb/node-api';
import { canonicalizeJson } from '../../../core/infrastructure/idempotency/idempotency.module';

export const DIFF_PARQUET_COLUMNS = [
  'business_key_hash',
  'business_key_display',
  'business_key_values',
  'classification',
  'changed_fields',
  'old_values',
  'new_values',
  'change_source',
] as const;

export interface CompetingRecordProposal {
  fields: Map<string, unknown>;
  hasDelete: boolean;
  hasUpsert: boolean;
}

export type CompetingProposalIndex = Map<string, CompetingRecordProposal>;

export interface ReconciliationDiffRow {
  businessKeyHash: string;
  businessKeyDisplay: string;
  businessKeyValues: Record<string, unknown>;
  classification: ReconciliationClassification;
  changedFields: string[];
  oldValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  changeSource: string;
}

export interface DetectedConflict {
  businessKeyHash: string;
  businessKeyValues: Record<string, unknown>;
  fieldName: string;
  currentValue: unknown;
  incomingValue: unknown;
  existingProposedValue: unknown;
}

export interface ReconciliationCounts {
  insertCount: number;
  updateCount: number;
  unchangedCount: number;
  deleteCandidateCount: number;
  conflictCount: number;
}

export interface ReconcileRecordsResult {
  diffRows: ReconciliationDiffRow[];
  conflicts: DetectedConflict[];
  counts: ReconciliationCounts;
}

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function normalizeFieldValue(raw: unknown, dataType: SchemaFieldDataType): unknown {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;

  switch (dataType) {
    case 'STRING':
      return String(raw);

    case 'INTEGER':
    case 'DECIMAL': {
      if (typeof raw === 'number') {
        return Number.isFinite(raw) ? raw : null;
      }
      if (typeof raw === 'bigint') {
        const n = Number(raw);
        return Number.isFinite(n) ? n : String(raw);
      }
      const trimmed = String(raw).trim();
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) ? parsed : trimmed;
    }

    case 'BOOLEAN': {
      if (typeof raw === 'boolean') return raw;
      if (typeof raw === 'number') return raw !== 0;
      const lower = String(raw).trim().toLowerCase();
      if (lower === 'true' || lower === '1' || lower === 'yes') return true;
      if (lower === 'false' || lower === '0' || lower === 'no') return false;
      return Boolean(raw);
    }

    case 'DATE': {
      if (raw instanceof Date) {
        return Number.isNaN(raw.getTime()) ? String(raw) : raw.toISOString().slice(0, 10);
      }
      const trimmed = String(raw).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
      const parsed = new Date(trimmed);
      return Number.isNaN(parsed.getTime()) ? trimmed : parsed.toISOString().slice(0, 10);
    }

    case 'TIMESTAMP': {
      if (raw instanceof Date) {
        return Number.isNaN(raw.getTime()) ? String(raw) : raw.toISOString();
      }
      if (typeof raw === 'number') {
        const parsed = new Date(raw);
        return Number.isNaN(parsed.getTime()) ? String(raw) : parsed.toISOString();
      }
      const trimmed = String(raw).trim();
      const parsed = new Date(trimmed);
      return Number.isNaN(parsed.getTime()) ? trimmed : parsed.toISOString();
    }

    case 'JSON': {
      if (typeof raw === 'string') {
        try {
          return JSON.parse(raw);
        } catch {
          return raw;
        }
      }
      return raw;
    }
  }
}

export function areTypedValuesEqual(
  a: unknown,
  b: unknown,
  dataType: SchemaFieldDataType,
): boolean {
  return (
    canonicalizeJson(normalizeFieldValue(a, dataType)) ===
    canonicalizeJson(normalizeFieldValue(b, dataType))
  );
}

export function computeBusinessKeyHash(businessKeyValues: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalizeJson(businessKeyValues)).digest('hex');
}

export function formatBusinessKeyDisplay(
  businessKeyColumns: string[],
  businessKeyValues: Record<string, unknown>,
): string {
  return businessKeyColumns
    .map((col) => {
      const value = businessKeyValues[col];
      return value === null || value === undefined ? '' : String(value);
    })
    .join(' | ');
}

function validateSourceScopeFields(
  sourceScope: SourceScopeDto | null,
  fieldMap: Map<string, SchemaFieldDefinitionDto>,
): void {
  if (!sourceScope || sourceScope.mode !== 'FILTER') return;
  for (const condition of sourceScope.conditions) {
    if (!fieldMap.has(condition.field)) {
      throw new Error(`Unknown sourceScope filter field: '${condition.field}'.`);
    }
  }
}

export function matchesSourceScope(
  record: Record<string, unknown>,
  sourceScope: SourceScopeDto | null,
  fieldMap: Map<string, SchemaFieldDefinitionDto>,
): boolean {
  if (sourceScope === null) return false;
  if (sourceScope.mode === 'ENTIRE_DATASET') return true;

  validateSourceScopeFields(sourceScope, fieldMap);

  return sourceScope.conditions.every((condition) => {
    const fieldDef = fieldMap.get(condition.field)!;
    const recordValue = record[condition.field];
    if (condition.op === 'EQ') {
      if (Array.isArray(condition.value)) return false;
      return areTypedValuesEqual(recordValue, condition.value, fieldDef.dataType);
    }
    const candidates = Array.isArray(condition.value) ? condition.value : [condition.value];
    return candidates.some((candidate) =>
      areTypedValuesEqual(recordValue, candidate, fieldDef.dataType),
    );
  });
}

interface NormalizedRecord {
  businessKeyHash: string;
  businessKeyDisplay: string;
  businessKeyValues: Record<string, unknown>;
  values: Record<string, unknown>;
}

function normalizeRecord(
  rawRow: Record<string, unknown>,
  schema: DatasetSchemaVersionDto,
): NormalizedRecord {
  const values: Record<string, unknown> = {};
  for (const field of schema.fieldsDefinition) {
    values[field.name] = normalizeFieldValue(rawRow[field.name], field.dataType);
  }

  const businessKeyValues: Record<string, unknown> = {};
  for (const col of schema.businessKeyColumns) {
    businessKeyValues[col] = values[col] ?? null;
  }

  return {
    businessKeyHash: computeBusinessKeyHash(businessKeyValues),
    businessKeyDisplay: formatBusinessKeyDisplay(schema.businessKeyColumns, businessKeyValues),
    businessKeyValues,
    values,
  };
}

export function reconcileRecords(params: {
  schema: DatasetSchemaVersionDto;
  importMode: ImportMode;
  sourceScope: SourceScopeDto | null;
  changeSource: string;
  baseRows: Array<Record<string, unknown>>;
  incomingRows: Array<Record<string, unknown>>;
  competingIndex: CompetingProposalIndex;
}): ReconcileRecordsResult {
  const { schema, importMode, sourceScope, changeSource, baseRows, incomingRows, competingIndex } =
    params;

  const fieldMap = new Map<string, SchemaFieldDefinitionDto>(
    schema.fieldsDefinition.map((f) => [f.name, f]),
  );
  if (importMode === ImportMode.FULL_IMPORT && sourceScope !== null) {
    validateSourceScopeFields(sourceScope, fieldMap);
  }

  const bkSet = new Set(schema.businessKeyColumns);
  const nonBkFields = schema.fieldsDefinition.filter((f) => !bkSet.has(f.name));

  const baseMap = new Map<string, NormalizedRecord>();
  for (const rawBase of baseRows) {
    const normalized = normalizeRecord(rawBase, schema);
    baseMap.set(normalized.businessKeyHash, normalized);
  }

  const diffRows: ReconciliationDiffRow[] = [];
  const conflicts: DetectedConflict[] = [];
  const counts: ReconciliationCounts = {
    insertCount: 0,
    updateCount: 0,
    unchangedCount: 0,
    deleteCandidateCount: 0,
    conflictCount: 0,
  };

  const seenBaseKeys = new Set<string>();

  for (const rawIncoming of incomingRows) {
    const inc = normalizeRecord(rawIncoming, schema);
    const baseRec = baseMap.get(inc.businessKeyHash);
    const competing = competingIndex.get(inc.businessKeyHash);

    if (!baseRec) {
      let hasConflict = false;
      if (competing) {
        for (const field of nonBkFields) {
          if (!competing.fields.has(field.name)) continue;
          const existingProposed = competing.fields.get(field.name);
          const incomingVal = inc.values[field.name];
          if (!areTypedValuesEqual(incomingVal, existingProposed, field.dataType)) {
            hasConflict = true;
            conflicts.push({
              businessKeyHash: inc.businessKeyHash,
              businessKeyValues: inc.businessKeyValues,
              fieldName: field.name,
              currentValue: null,
              incomingValue: incomingVal,
              existingProposedValue: existingProposed,
            });
          }
        }
      }

      const classification = hasConflict
        ? ReconciliationClassification.CONFLICT
        : ReconciliationClassification.INSERT;
      if (hasConflict) {
        counts.conflictCount++;
      } else {
        counts.insertCount++;
      }

      diffRows.push({
        businessKeyHash: inc.businessKeyHash,
        businessKeyDisplay: inc.businessKeyDisplay,
        businessKeyValues: inc.businessKeyValues,
        classification,
        changedFields: nonBkFields.map((f) => f.name),
        oldValues: null,
        newValues: inc.values,
        changeSource,
      });
      continue;
    }

    seenBaseKeys.add(inc.businessKeyHash);

    const changedFields: string[] = [];
    for (const field of nonBkFields) {
      if (!areTypedValuesEqual(baseRec.values[field.name], inc.values[field.name], field.dataType)) {
        changedFields.push(field.name);
      }
    }

    if (changedFields.length === 0) {
      counts.unchangedCount++;
      diffRows.push({
        businessKeyHash: inc.businessKeyHash,
        businessKeyDisplay: inc.businessKeyDisplay,
        businessKeyValues: inc.businessKeyValues,
        classification: ReconciliationClassification.UNCHANGED,
        changedFields: [],
        oldValues: baseRec.values,
        newValues: inc.values,
        changeSource,
      });
      continue;
    }

    let hasConflict = false;
    if (competing) {
      if (competing.hasDelete) {
        hasConflict = true;
        conflicts.push({
          businessKeyHash: inc.businessKeyHash,
          businessKeyValues: inc.businessKeyValues,
          fieldName: '__record__',
          currentValue: baseRec.values,
          incomingValue: inc.values,
          existingProposedValue: 'DELETE',
        });
      }

      for (const fieldName of changedFields) {
        if (!competing.fields.has(fieldName)) continue;
        const fieldDef = fieldMap.get(fieldName)!;
        const existingProposed = competing.fields.get(fieldName);
        const incomingVal = inc.values[fieldName];
        if (!areTypedValuesEqual(incomingVal, existingProposed, fieldDef.dataType)) {
          hasConflict = true;
          conflicts.push({
            businessKeyHash: inc.businessKeyHash,
            businessKeyValues: inc.businessKeyValues,
            fieldName,
            currentValue: baseRec.values[fieldName],
            incomingValue: incomingVal,
            existingProposedValue: existingProposed,
          });
        }
      }
    }

    const classification = hasConflict
      ? ReconciliationClassification.CONFLICT
      : ReconciliationClassification.UPDATE;
    if (hasConflict) {
      counts.conflictCount++;
    } else {
      counts.updateCount++;
    }

    diffRows.push({
      businessKeyHash: inc.businessKeyHash,
      businessKeyDisplay: inc.businessKeyDisplay,
      businessKeyValues: inc.businessKeyValues,
      classification,
      changedFields,
      oldValues: baseRec.values,
      newValues: inc.values,
      changeSource,
    });
  }

  if (importMode === ImportMode.FULL_IMPORT && sourceScope !== null) {
    for (const [bkHash, baseRec] of baseMap.entries()) {
      if (seenBaseKeys.has(bkHash)) continue;
      if (!matchesSourceScope(baseRec.values, sourceScope, fieldMap)) continue;

      const competing = competingIndex.get(bkHash);
      if (competing?.hasUpsert) {
        counts.conflictCount++;
        conflicts.push({
          businessKeyHash: bkHash,
          businessKeyValues: baseRec.businessKeyValues,
          fieldName: '__record__',
          currentValue: baseRec.values,
          incomingValue: 'DELETE_CANDIDATE',
          existingProposedValue: Object.fromEntries(competing.fields),
        });
        diffRows.push({
          businessKeyHash: bkHash,
          businessKeyDisplay: baseRec.businessKeyDisplay,
          businessKeyValues: baseRec.businessKeyValues,
          classification: ReconciliationClassification.CONFLICT,
          changedFields: [],
          oldValues: baseRec.values,
          newValues: null,
          changeSource,
        });
      } else {
        counts.deleteCandidateCount++;
        diffRows.push({
          businessKeyHash: bkHash,
          businessKeyDisplay: baseRec.businessKeyDisplay,
          businessKeyValues: baseRec.businessKeyValues,
          classification: ReconciliationClassification.DELETE_CANDIDATE,
          changedFields: [],
          oldValues: baseRec.values,
          newValues: null,
          changeSource,
        });
      }
    }
  }

  return { diffRows, conflicts, counts };
}

export async function writeDiffParquet(
  conn: DuckDBConnection,
  jobDir: string,
  diffRows: ReconciliationDiffRow[],
  outParquetPath: string,
): Promise<void> {
  const duckOutPath = quoteLiteral(outParquetPath.replace(/\\/g, '/'));

  if (diffRows.length === 0) {
    await conn.run('DROP TABLE IF EXISTS diff_output_empty;');
    await conn.run(
      `CREATE TABLE diff_output_empty (${DIFF_PARQUET_COLUMNS.map((c) => `${c} VARCHAR`).join(', ')});`,
    );
    await conn.run(`COPY diff_output_empty TO ${duckOutPath} (FORMAT PARQUET);`);
    await conn.run('DROP TABLE IF EXISTS diff_output_empty;');
    return;
  }

  const ndjsonPath = path.join(jobDir, 'diff-rows.ndjson');
  const lines = diffRows.map((row) =>
    JSON.stringify({
      business_key_hash: row.businessKeyHash,
      business_key_display: row.businessKeyDisplay,
      business_key_values: JSON.stringify(row.businessKeyValues),
      classification: row.classification,
      changed_fields: JSON.stringify(row.changedFields),
      old_values: row.oldValues === null ? null : JSON.stringify(row.oldValues),
      new_values: row.newValues === null ? null : JSON.stringify(row.newValues),
      change_source: row.changeSource,
    }),
  );
  await fs.writeFile(ndjsonPath, `${lines.join('\n')}\n`, 'utf8');

  const duckNdjsonPath = quoteLiteral(ndjsonPath.replace(/\\/g, '/'));
  const columnSpec = DIFF_PARQUET_COLUMNS.map((c) => `${c}: 'VARCHAR'`).join(', ');
  await conn.run(
    `COPY (SELECT ${DIFF_PARQUET_COLUMNS.join(', ')} FROM read_json(${duckNdjsonPath}, format='newline_delimited', columns={${columnSpec}})) TO ${duckOutPath} (FORMAT PARQUET);`,
  );
}

export async function readParquetRows(
  conn: DuckDBConnection,
  localParquetPath: string,
): Promise<Array<Record<string, unknown>>> {
  const duckPath = quoteLiteral(localParquetPath.replace(/\\/g, '/'));
  const reader = await conn.runAndReadAll(`SELECT * FROM read_parquet(${duckPath});`);
  return reader.getRowObjectsJson() as Array<Record<string, unknown>>;
}
