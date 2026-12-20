import * as fs from 'fs/promises';
import * as path from 'path';
import {
  ChangeItemType,
  type DatasetSchemaVersionDto,
  type DatasetVersionChangeSummaryDto,
  DeleteCandidateDecision,
  ReconciliationClassification,
  SchemaFieldDataType,
  type SchemaFieldDefinitionDto,
  type ValidationErrorSummaryDto,
  type ValidationRuleErrorSummaryDto,
  ValidationSeverity,
} from '@dmgw/shared';
import { type DuckDBConnection } from '@duckdb/node-api';
import { canonicalizeJson } from '../../../core/infrastructure/idempotency/idempotency.module';
import { type ValidationFinding } from '../../intake/facades/intake.facade';
import {
  type ReconciliationDiffRow,
  areTypedValuesEqual,
  computeBusinessKeyHash,
  formatBusinessKeyDisplay,
  normalizeFieldValue,
} from '../../reconciliation/services/reconciliation-engine';

export interface ResolvedConflictPatch {
  businessKeyHash: string;
  businessKeyValues: Record<string, unknown>;
  fieldName: string;
  existingProposedValue: unknown;
  resolutionValue: unknown;
}

export interface ManualCrItemPatch {
  businessKeyHash: string;
  businessKeyValues: Record<string, unknown>;
  changeType: ChangeItemType;
  fieldName: string | null;
  oldValue: unknown;
  proposedValue: unknown;
}

export type MemberCrPatchInput =
  | {
      changeRequestId: string;
      sourceType: 'IMPORT';
      createdAt: Date | string;
      diffRows: ReconciliationDiffRow[];
      resolvedConflicts: ResolvedConflictPatch[];
      openConflictCount: number;
      bulkDeleteCandidateAction: DeleteCandidateDecision | null;
      deleteDecisions: Map<string, DeleteCandidateDecision>;
    }
  | {
      changeRequestId: string;
      sourceType: 'MANUAL';
      createdAt: Date | string;
      items: ManualCrItemPatch[];
    };

export interface MergeChangesResult {
  mergedRows: Array<Record<string, unknown>>;
  findings: ValidationFinding[];
  changeSummary: DatasetVersionChangeSummaryDto;
}

interface CrRecordMutation {
  kind: 'INSERT' | 'UPDATE' | 'DELETE' | 'NOOP';
  businessKeyHash: string;
  businessKeyDisplay: string;
  businessKeyValues: Record<string, unknown>;
  fields: Map<string, unknown>;
  resolvedFields: Map<string, { existingProposedValue: unknown; resolutionValue: unknown }>;
  resolvedRecord?: { existingProposedValue: unknown; resolutionValue: unknown };
}

interface MergedRecordMutation {
  kind: 'INSERT' | 'UPDATE' | 'DELETE';
  businessKeyHash: string;
  businessKeyDisplay: string;
  businessKeyValues: Record<string, unknown>;
  fields: Map<string, unknown>;
  fieldSources: Map<string, string>;
  recordSourceCrId: string;
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function compareCrOrder(a: MemberCrPatchInput, b: MemberCrPatchInput): number {
  const timeA = new Date(a.createdAt).getTime();
  const timeB = new Date(b.createdAt).getTime();
  if (timeA !== timeB) return timeA - timeB;
  try {
    const idA = BigInt(a.changeRequestId);
    const idB = BigInt(b.changeRequestId);
    if (idA !== idB) return idA < idB ? -1 : 1;
    return 0;
  } catch {
    return a.changeRequestId.localeCompare(b.changeRequestId);
  }
}

function buildNormalizedFullRecord(
  source: Record<string, unknown>,
  bkValues: Record<string, unknown>,
  schema: DatasetSchemaVersionDto,
): Map<string, unknown> {
  const fields = new Map<string, unknown>();
  for (const field of schema.fieldsDefinition) {
    const raw = Object.prototype.hasOwnProperty.call(source, field.name)
      ? source[field.name]
      : bkValues[field.name];
    fields.set(field.name, normalizeFieldValue(raw, field.dataType));
  }
  return fields;
}

function extractImportCrMutations(
  cr: Extract<MemberCrPatchInput, { sourceType: 'IMPORT' }>,
  schema: DatasetSchemaVersionDto,
  fieldMap: Map<string, SchemaFieldDefinitionDto>,
  findings: ValidationFinding[],
): CrRecordMutation[] {
  if (cr.openConflictCount > 0) {
    findings.push({
      rowNumber: null,
      businessKey: '',
      fieldName: null,
      ruleCode: 'OPEN_CONFLICTS_EXIST',
      ruleVersion: null,
      ruleType: 'OPEN_CONFLICTS_EXIST',
      severity: ValidationSeverity.ERROR,
      rawValue: String(cr.openConflictCount),
      errorMessage: `Change Request #${cr.changeRequestId} has ${cr.openConflictCount} unresolved reconciliation conflict(s).`,
    });
  }

  const resolvedByBk = new Map<string, Map<string, ResolvedConflictPatch>>();
  for (const conflict of cr.resolvedConflicts) {
    let fieldConflicts = resolvedByBk.get(conflict.businessKeyHash);
    if (!fieldConflicts) {
      fieldConflicts = new Map();
      resolvedByBk.set(conflict.businessKeyHash, fieldConflicts);
    }
    fieldConflicts.set(conflict.fieldName, conflict);
  }

  const bkSet = new Set(schema.businessKeyColumns);
  const mutations: CrRecordMutation[] = [];

  for (const row of cr.diffRows) {
    if (row.classification === ReconciliationClassification.UNCHANGED) {
      continue;
    }

    const bkHash = row.businessKeyHash;
    const bkValues = row.businessKeyValues;
    const bkDisplay =
      row.businessKeyDisplay || formatBusinessKeyDisplay(schema.businessKeyColumns, bkValues);

    if (row.classification === ReconciliationClassification.DELETE_CANDIDATE) {
      const effectiveDecision = cr.deleteDecisions.get(bkHash) ?? cr.bulkDeleteCandidateAction;
      if (!effectiveDecision) {
        findings.push({
          rowNumber: null,
          businessKey: bkDisplay,
          fieldName: null,
          ruleCode: 'UNRESOLVED_DELETE_CANDIDATES',
          ruleVersion: null,
          ruleType: 'UNRESOLVED_DELETE_CANDIDATES',
          severity: ValidationSeverity.ERROR,
          rawValue: '',
          errorMessage: `Change Request #${cr.changeRequestId} has an undecided DELETE_CANDIDATE for key '${bkDisplay}'.`,
        });
        continue;
      }
      if (effectiveDecision === DeleteCandidateDecision.KEEP) {
        continue;
      }
      mutations.push({
        kind: 'DELETE',
        businessKeyHash: bkHash,
        businessKeyDisplay: bkDisplay,
        businessKeyValues: bkValues,
        fields: new Map(),
        resolvedFields: new Map(),
      });
      continue;
    }

    const bkResolved = resolvedByBk.get(bkHash);
    const recordResolved = bkResolved?.get('__record__');

    if (recordResolved) {
      const resVal = recordResolved.resolutionValue;
      const resolvedMeta = {
        existingProposedValue: recordResolved.existingProposedValue,
        resolutionValue: resVal,
      };

      if (resVal === 'DELETE' || resVal === DeleteCandidateDecision.CONFIRM_DELETE) {
        mutations.push({
          kind: 'DELETE',
          businessKeyHash: bkHash,
          businessKeyDisplay: bkDisplay,
          businessKeyValues: bkValues,
          fields: new Map(),
          resolvedFields: new Map(),
          resolvedRecord: resolvedMeta,
        });
        continue;
      }

      if (resVal === 'KEEP' || resVal === DeleteCandidateDecision.KEEP) {
        mutations.push({
          kind: 'NOOP',
          businessKeyHash: bkHash,
          businessKeyDisplay: bkDisplay,
          businessKeyValues: bkValues,
          fields: new Map(),
          resolvedFields: new Map(),
          resolvedRecord: resolvedMeta,
        });
        continue;
      }

      if (resVal && typeof resVal === 'object' && !Array.isArray(resVal)) {
        const resObj = resVal as Record<string, unknown>;
        const isInsert = row.oldValues === null;
        const fields = isInsert
          ? buildNormalizedFullRecord(resObj, bkValues, schema)
          : new Map<string, unknown>();

        if (!isInsert) {
          for (const [k, v] of Object.entries(resObj)) {
            const def = fieldMap.get(k);
            if (!def || bkSet.has(k)) continue;
            fields.set(k, normalizeFieldValue(v, def.dataType));
          }
        }

        const resolvedFields = new Map<
          string,
          { existingProposedValue: unknown; resolutionValue: unknown }
        >();
        if (bkResolved) {
          for (const [fieldName, c] of bkResolved.entries()) {
            if (fieldName === '__record__') continue;
            const def = fieldMap.get(fieldName);
            const normalized = def
              ? normalizeFieldValue(c.resolutionValue, def.dataType)
              : c.resolutionValue;
            fields.set(fieldName, normalized);
            resolvedFields.set(fieldName, {
              existingProposedValue: c.existingProposedValue,
              resolutionValue: normalized,
            });
          }
        }

        mutations.push({
          kind: isInsert ? 'INSERT' : 'UPDATE',
          businessKeyHash: bkHash,
          businessKeyDisplay: bkDisplay,
          businessKeyValues: bkValues,
          fields,
          resolvedFields,
          resolvedRecord: resolvedMeta,
        });
        continue;
      }
    }

    const isInsert =
      row.classification === ReconciliationClassification.INSERT ||
      (row.classification === ReconciliationClassification.CONFLICT && row.oldValues === null);

    if (isInsert) {
      const fields = buildNormalizedFullRecord(row.newValues ?? {}, bkValues, schema);
      const resolvedFields = new Map<
        string,
        { existingProposedValue: unknown; resolutionValue: unknown }
      >();

      if (bkResolved) {
        for (const [fieldName, c] of bkResolved.entries()) {
          if (fieldName === '__record__') continue;
          const def = fieldMap.get(fieldName);
          const normalized = def
            ? normalizeFieldValue(c.resolutionValue, def.dataType)
            : c.resolutionValue;
          fields.set(fieldName, normalized);
          resolvedFields.set(fieldName, {
            existingProposedValue: c.existingProposedValue,
            resolutionValue: normalized,
          });
        }
      }

      mutations.push({
        kind: 'INSERT',
        businessKeyHash: bkHash,
        businessKeyDisplay: bkDisplay,
        businessKeyValues: bkValues,
        fields,
        resolvedFields,
      });
      continue;
    }

    // UPDATE (or field-level CONFLICT on existing base record)
    const fields = new Map<string, unknown>();
    if (row.newValues) {
      const targetFields =
        row.changedFields.length > 0
          ? row.changedFields
          : schema.fieldsDefinition.filter((f) => !bkSet.has(f.name)).map((f) => f.name);
      for (const fieldName of targetFields) {
        const def = fieldMap.get(fieldName);
        if (!def || bkSet.has(fieldName)) continue;
        fields.set(fieldName, normalizeFieldValue(row.newValues[fieldName], def.dataType));
      }
    }

    const resolvedFields = new Map<
      string,
      { existingProposedValue: unknown; resolutionValue: unknown }
    >();
    if (bkResolved) {
      for (const [fieldName, c] of bkResolved.entries()) {
        if (fieldName === '__record__') continue;
        const def = fieldMap.get(fieldName);
        const normalized = def
          ? normalizeFieldValue(c.resolutionValue, def.dataType)
          : c.resolutionValue;
        fields.set(fieldName, normalized);
        resolvedFields.set(fieldName, {
          existingProposedValue: c.existingProposedValue,
          resolutionValue: normalized,
        });
      }
    }

    if (fields.size > 0) {
      mutations.push({
        kind: 'UPDATE',
        businessKeyHash: bkHash,
        businessKeyDisplay: bkDisplay,
        businessKeyValues: bkValues,
        fields,
        resolvedFields,
      });
    }
  }

  return mutations;
}

function extractManualCrMutations(
  cr: Extract<MemberCrPatchInput, { sourceType: 'MANUAL' }>,
  schema: DatasetSchemaVersionDto,
  fieldMap: Map<string, SchemaFieldDefinitionDto>,
): CrRecordMutation[] {
  const grouped = new Map<string, ManualCrItemPatch[]>();
  for (const item of cr.items) {
    const list = grouped.get(item.businessKeyHash) ?? [];
    list.push(item);
    grouped.set(item.businessKeyHash, list);
  }

  const mutations: CrRecordMutation[] = [];

  for (const [bkHash, items] of grouped.entries()) {
    const first = items[0]!;
    const bkValues = first.businessKeyValues;
    const bkDisplay = formatBusinessKeyDisplay(schema.businessKeyColumns, bkValues);

    const deleteItem = items.find((i) => i.changeType === ChangeItemType.DELETE);
    if (deleteItem) {
      mutations.push({
        kind: 'DELETE',
        businessKeyHash: bkHash,
        businessKeyDisplay: bkDisplay,
        businessKeyValues: bkValues,
        fields: new Map(),
        resolvedFields: new Map(),
      });
      continue;
    }

    const insertItem = items.find((i) => i.changeType === ChangeItemType.INSERT);
    if (insertItem) {
      const proposedObj =
        insertItem.proposedValue &&
        typeof insertItem.proposedValue === 'object' &&
        !Array.isArray(insertItem.proposedValue)
          ? (insertItem.proposedValue as Record<string, unknown>)
          : {};
      mutations.push({
        kind: 'INSERT',
        businessKeyHash: bkHash,
        businessKeyDisplay: bkDisplay,
        businessKeyValues: bkValues,
        fields: buildNormalizedFullRecord(proposedObj, bkValues, schema),
        resolvedFields: new Map(),
      });
      continue;
    }

    const fields = new Map<string, unknown>();
    for (const item of items) {
      if (item.changeType !== ChangeItemType.UPDATE || !item.fieldName) continue;
      const def = fieldMap.get(item.fieldName);
      fields.set(
        item.fieldName,
        def ? normalizeFieldValue(item.proposedValue, def.dataType) : item.proposedValue,
      );
    }

    if (fields.size > 0) {
      mutations.push({
        kind: 'UPDATE',
        businessKeyHash: bkHash,
        businessKeyDisplay: bkDisplay,
        businessKeyValues: bkValues,
        fields,
        resolvedFields: new Map(),
      });
    }
  }

  return mutations;
}

function matchesExistingProposedRecord(
  existingProposed: unknown,
  prior: MergedRecordMutation,
  fieldMap: Map<string, SchemaFieldDefinitionDto>,
): boolean {
  if (prior.kind === 'DELETE') {
    return existingProposed === 'DELETE' || existingProposed === DeleteCandidateDecision.CONFIRM_DELETE;
  }

  if (
    !existingProposed ||
    typeof existingProposed !== 'object' ||
    Array.isArray(existingProposed)
  ) {
    return false;
  }

  const obj = existingProposed as Record<string, unknown>;
  const objKeys = Object.keys(obj);
  if (objKeys.length === 0) return false;

  for (const key of objKeys) {
    if (!prior.fields.has(key)) return false;
    const dt = fieldMap.get(key)?.dataType ?? SchemaFieldDataType.STRING;
    if (!areTypedValuesEqual(obj[key], prior.fields.get(key), dt)) {
      return false;
    }
  }
  return true;
}

function matchesExistingProposedField(
  existingProposed: unknown,
  prior: MergedRecordMutation,
  fieldName: string,
  fieldMap: Map<string, SchemaFieldDefinitionDto>,
): boolean {
  if (!prior.fields.has(fieldName)) return false;
  const dt = fieldMap.get(fieldName)?.dataType ?? SchemaFieldDataType.STRING;
  return areTypedValuesEqual(existingProposed, prior.fields.get(fieldName), dt);
}

export function mergeChanges(params: {
  schema: DatasetSchemaVersionDto;
  baseRows: Array<Record<string, unknown>>;
  memberCrs: MemberCrPatchInput[];
}): MergeChangesResult {
  const { schema, baseRows } = params;
  const sortedCrs = [...params.memberCrs].sort(compareCrOrder);
  const fieldMap = new Map<string, SchemaFieldDefinitionDto>(
    schema.fieldsDefinition.map((f) => [f.name, f]),
  );
  const bkSet = new Set(schema.businessKeyColumns);
  const nonBkFields = schema.fieldsDefinition.filter((f) => !bkSet.has(f.name));

  const findings: ValidationFinding[] = [];
  const mergedMutations = new Map<string, MergedRecordMutation>();

  for (const cr of sortedCrs) {
    const crMutations =
      cr.sourceType === 'IMPORT'
        ? extractImportCrMutations(cr, schema, fieldMap, findings)
        : extractManualCrMutations(cr, schema, fieldMap);

    for (const mut of crMutations) {
      const existing = mergedMutations.get(mut.businessKeyHash);

      if (!existing) {
        if (mut.kind === 'NOOP') continue;
        const fieldSources = new Map<string, string>();
        for (const fieldName of mut.fields.keys()) {
          fieldSources.set(fieldName, cr.changeRequestId);
        }
        mergedMutations.set(mut.businessKeyHash, {
          kind: mut.kind,
          businessKeyHash: mut.businessKeyHash,
          businessKeyDisplay: mut.businessKeyDisplay,
          businessKeyValues: mut.businessKeyValues,
          fields: new Map(mut.fields),
          fieldSources,
          recordSourceCrId: cr.changeRequestId,
        });
        continue;
      }

      // CONFLICT-17: __record__ resolved conflict supersedes matching earlier proposal
      if (
        mut.resolvedRecord &&
        matchesExistingProposedRecord(
          mut.resolvedRecord.existingProposedValue,
          existing,
          fieldMap,
        )
      ) {
        if (mut.kind === 'NOOP') {
          mergedMutations.delete(mut.businessKeyHash);
        } else {
          const fieldSources = new Map<string, string>();
          for (const fieldName of mut.fields.keys()) {
            fieldSources.set(fieldName, cr.changeRequestId);
          }
          mergedMutations.set(mut.businessKeyHash, {
            kind: mut.kind,
            businessKeyHash: mut.businessKeyHash,
            businessKeyDisplay: mut.businessKeyDisplay,
            businessKeyValues: mut.businessKeyValues,
            fields: new Map(mut.fields),
            fieldSources,
            recordSourceCrId: cr.changeRequestId,
          });
        }
        continue;
      }

      if (mut.kind === 'NOOP') continue;

      if (existing.kind === 'DELETE' && mut.kind === 'DELETE') {
        continue;
      }

      if (existing.kind === 'DELETE' || mut.kind === 'DELETE') {
        findings.push({
          rowNumber: null,
          businessKey: mut.businessKeyDisplay,
          fieldName: '__record__',
          ruleCode: 'CROSS_CR_CONFLICT',
          ruleVersion: null,
          ruleType: 'CROSS_CR_CONFLICT',
          severity: ValidationSeverity.ERROR,
          rawValue: `${existing.kind} vs ${mut.kind}`,
          errorMessage: `Cross-CR conflict on key '${mut.businessKeyDisplay}' (__record__): CR #${existing.recordSourceCrId} (${existing.kind}) conflicts with CR #${cr.changeRequestId} (${mut.kind}).`,
        });
        continue;
      }

      if (existing.kind === 'INSERT' && mut.kind === 'INSERT') {
        for (const field of nonBkFields) {
          const existingVal = existing.fields.get(field.name) ?? null;
          const newVal = mut.fields.get(field.name) ?? null;
          if (areTypedValuesEqual(existingVal, newVal, field.dataType)) {
            continue;
          }
          const resolvedField = mut.resolvedFields.get(field.name);
          if (
            resolvedField &&
            matchesExistingProposedField(
              resolvedField.existingProposedValue,
              existing,
              field.name,
              fieldMap,
            )
          ) {
            existing.fields.set(field.name, newVal);
            existing.fieldSources.set(field.name, cr.changeRequestId);
            continue;
          }
          const priorCrId = existing.fieldSources.get(field.name) ?? existing.recordSourceCrId;
          findings.push({
            rowNumber: null,
            businessKey: mut.businessKeyDisplay,
            fieldName: field.name,
            ruleCode: 'CROSS_CR_CONFLICT',
            ruleVersion: null,
            ruleType: 'CROSS_CR_CONFLICT',
            severity: ValidationSeverity.ERROR,
            rawValue: canonicalizeJson(newVal),
            errorMessage: `Cross-CR conflict on key '${mut.businessKeyDisplay}' field '${field.name}': CR #${priorCrId} conflicts with CR #${cr.changeRequestId}.`,
          });
        }
        continue;
      }

      if (existing.kind === 'UPDATE' && mut.kind === 'UPDATE') {
        for (const [fieldName, newVal] of mut.fields.entries()) {
          if (!existing.fields.has(fieldName)) {
            existing.fields.set(fieldName, newVal);
            existing.fieldSources.set(fieldName, cr.changeRequestId);
            continue;
          }
          const existingVal = existing.fields.get(fieldName);
          const dt = fieldMap.get(fieldName)?.dataType ?? SchemaFieldDataType.STRING;
          if (areTypedValuesEqual(existingVal, newVal, dt)) {
            continue;
          }
          const resolvedField = mut.resolvedFields.get(fieldName);
          if (
            resolvedField &&
            matchesExistingProposedField(
              resolvedField.existingProposedValue,
              existing,
              fieldName,
              fieldMap,
            )
          ) {
            existing.fields.set(fieldName, newVal);
            existing.fieldSources.set(fieldName, cr.changeRequestId);
            continue;
          }
          const priorCrId = existing.fieldSources.get(fieldName) ?? existing.recordSourceCrId;
          findings.push({
            rowNumber: null,
            businessKey: mut.businessKeyDisplay,
            fieldName,
            ruleCode: 'CROSS_CR_CONFLICT',
            ruleVersion: null,
            ruleType: 'CROSS_CR_CONFLICT',
            severity: ValidationSeverity.ERROR,
            rawValue: canonicalizeJson(newVal),
            errorMessage: `Cross-CR conflict on key '${mut.businessKeyDisplay}' field '${fieldName}': CR #${priorCrId} conflicts with CR #${cr.changeRequestId}.`,
          });
        }
        continue;
      }

      // INSERT vs UPDATE on same BK
      findings.push({
        rowNumber: null,
        businessKey: mut.businessKeyDisplay,
        fieldName: '__record__',
        ruleCode: 'CROSS_CR_CONFLICT',
        ruleVersion: null,
        ruleType: 'CROSS_CR_CONFLICT',
        severity: ValidationSeverity.ERROR,
        rawValue: `${existing.kind} vs ${mut.kind}`,
        errorMessage: `Cross-CR conflict on key '${mut.businessKeyDisplay}' (__record__): CR #${existing.recordSourceCrId} (${existing.kind}) conflicts with CR #${cr.changeRequestId} (${mut.kind}).`,
      });
    }
  }

  // Normalize Base Version rows keyed by businessKeyHash
  const baseMap = new Map<string, Record<string, unknown>>();
  for (const rawBase of baseRows) {
    const values: Record<string, unknown> = {};
    for (const field of schema.fieldsDefinition) {
      values[field.name] = normalizeFieldValue(rawBase[field.name], field.dataType);
    }
    const bkValues: Record<string, unknown> = {};
    for (const col of schema.businessKeyColumns) {
      bkValues[col] = values[col] ?? null;
    }
    baseMap.set(computeBusinessKeyHash(bkValues), values);
  }

  const resultMap = new Map<string, Record<string, unknown>>();
  for (const [bkHash, row] of baseMap.entries()) {
    resultMap.set(bkHash, { ...row });
  }

  let insertedCount = 0;
  let updatedCount = 0;
  let deletedCount = 0;

  for (const [bkHash, mut] of mergedMutations.entries()) {
    const baseRec = baseMap.get(bkHash);

    if (mut.kind === 'INSERT') {
      if (baseRec) {
        findings.push({
          rowNumber: null,
          businessKey: mut.businessKeyDisplay,
          fieldName: null,
          ruleCode: 'RECORD_ALREADY_EXISTS',
          ruleVersion: null,
          ruleType: 'RECORD_ALREADY_EXISTS',
          severity: ValidationSeverity.ERROR,
          rawValue: mut.businessKeyDisplay,
          errorMessage: `Cannot INSERT key '${mut.businessKeyDisplay}': record already exists in base version.`,
        });
        continue;
      }
      const newRecord: Record<string, unknown> = {};
      for (const field of schema.fieldsDefinition) {
        newRecord[field.name] = mut.fields.has(field.name)
          ? (mut.fields.get(field.name) ?? null)
          : null;
      }
      resultMap.set(bkHash, newRecord);
      insertedCount += 1;
      continue;
    }

    if (mut.kind === 'UPDATE') {
      if (!baseRec) {
        findings.push({
          rowNumber: null,
          businessKey: mut.businessKeyDisplay,
          fieldName: null,
          ruleCode: 'RECORD_NOT_FOUND',
          ruleVersion: null,
          ruleType: 'RECORD_NOT_FOUND',
          severity: ValidationSeverity.ERROR,
          rawValue: mut.businessKeyDisplay,
          errorMessage: `Cannot UPDATE key '${mut.businessKeyDisplay}': record does not exist in base version.`,
        });
        continue;
      }
      const nextRecord = { ...baseRec };
      for (const [fieldName, value] of mut.fields.entries()) {
        nextRecord[fieldName] = value ?? null;
      }
      resultMap.set(bkHash, nextRecord);
      updatedCount += 1;
      continue;
    }

    if (mut.kind === 'DELETE') {
      if (!baseRec) {
        findings.push({
          rowNumber: null,
          businessKey: mut.businessKeyDisplay,
          fieldName: null,
          ruleCode: 'RECORD_NOT_FOUND',
          ruleVersion: null,
          ruleType: 'RECORD_NOT_FOUND',
          severity: ValidationSeverity.ERROR,
          rawValue: mut.businessKeyDisplay,
          errorMessage: `Cannot DELETE key '${mut.businessKeyDisplay}': record does not exist in base version.`,
        });
        continue;
      }
      resultMap.delete(bkHash);
      deletedCount += 1;
    }
  }

  const mergedRows = Array.from(resultMap.values());
  const unchangedCount = Math.max(0, baseMap.size - updatedCount - deletedCount);

  return {
    mergedRows,
    findings,
    changeSummary: {
      insertedCount,
      updatedCount,
      deletedCount,
      unchangedCount,
      totalRecordCount: mergedRows.length,
      changeRequestIds: sortedCrs.map((c) => c.changeRequestId),
    },
  };
}

export function summarizeValidationFindings(findings: ValidationFinding[]): {
  errorCount: number;
  warningCount: number;
  errorSummary: ValidationErrorSummaryDto;
} {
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
    if (entry.sampleMessages.length < 5 && !entry.sampleMessages.includes(f.errorMessage)) {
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
  };
}

function serializeValueForDuckDbVarchar(
  value: unknown,
  dataType: SchemaFieldDataType,
): string | null {
  if (value === null || value === undefined) return null;
  switch (dataType) {
    case SchemaFieldDataType.JSON:
      return typeof value === 'string' ? value : JSON.stringify(value);
    case SchemaFieldDataType.BOOLEAN:
      return typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value);
    case SchemaFieldDataType.DATE:
      if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? String(value) : value.toISOString().slice(0, 10);
      }
      return String(value);
    case SchemaFieldDataType.TIMESTAMP:
      if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
      }
      return String(value);
    default:
      return String(value);
  }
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

export async function loadRowsIntoValidationTable(
  conn: DuckDBConnection,
  jobDir: string,
  schema: DatasetSchemaVersionDto,
  rows: Array<Record<string, unknown>>,
): Promise<void> {
  await conn.run('DROP TABLE IF EXISTS raw_batch;');

  const colDefs = [
    `${quoteIdent('__row_num')} BIGINT`,
    ...schema.fieldsDefinition.map((f) => `${quoteIdent(f.name)} VARCHAR`),
  ];

  if (rows.length === 0) {
    await conn.run(`CREATE TABLE raw_batch (${colDefs.join(', ')});`);
    return;
  }

  const ndjsonPath = path.join(jobDir, 'merged-validation-rows.ndjson');
  const lines = rows.map((row, index) => {
    const obj: Record<string, unknown> = { __row_num: index + 1 };
    for (const field of schema.fieldsDefinition) {
      obj[field.name] = serializeValueForDuckDbVarchar(row[field.name], field.dataType);
    }
    return JSON.stringify(obj);
  });
  await fs.writeFile(ndjsonPath, `${lines.join('\n')}\n`, 'utf8');

  const duckNdjsonPath = quoteLiteral(ndjsonPath.replace(/\\/g, '/'));
  const columnSpec = [
    `${quoteLiteral('__row_num')}: 'BIGINT'`,
    ...schema.fieldsDefinition.map((f) => `${quoteLiteral(f.name)}: 'VARCHAR'`),
  ].join(', ');
  const selectCols = [
    quoteIdent('__row_num'),
    ...schema.fieldsDefinition.map((f) => quoteIdent(f.name)),
  ].join(', ');

  await conn.run(
    `CREATE TABLE raw_batch AS SELECT ${selectCols} FROM read_json(${duckNdjsonPath}, format='newline_delimited', columns={${columnSpec}});`,
  );
}

export async function writeTypedDatasetParquet(
  conn: DuckDBConnection,
  jobDir: string,
  schema: DatasetSchemaVersionDto,
  rows: Array<Record<string, unknown>>,
  outParquetPath: string,
): Promise<void> {
  const duckOutPath = quoteLiteral(outParquetPath.replace(/\\/g, '/'));

  if (rows.length === 0) {
    const emptyColDefs = schema.fieldsDefinition
      .map((f) => `${quoteIdent(f.name)} ${schemaTypeToDuckDbType(f.dataType)}`)
      .join(', ');
    await conn.run('DROP TABLE IF EXISTS typed_dataset_empty;');
    await conn.run(`CREATE TABLE typed_dataset_empty (${emptyColDefs});`);
    await conn.run(`COPY typed_dataset_empty TO ${duckOutPath} (FORMAT PARQUET);`);
    await conn.run('DROP TABLE IF EXISTS typed_dataset_empty;');
    return;
  }

  const ndjsonPath = path.join(jobDir, 'merged-typed-rows.ndjson');
  const lines = rows.map((row) => {
    const obj: Record<string, string | null> = {};
    for (const field of schema.fieldsDefinition) {
      obj[field.name] = serializeValueForDuckDbVarchar(row[field.name], field.dataType);
    }
    return JSON.stringify(obj);
  });
  await fs.writeFile(ndjsonPath, `${lines.join('\n')}\n`, 'utf8');

  const duckNdjsonPath = quoteLiteral(ndjsonPath.replace(/\\/g, '/'));
  const columnSpec = schema.fieldsDefinition
    .map((f) => `${quoteLiteral(f.name)}: 'VARCHAR'`)
    .join(', ');
  const selectExprs = schema.fieldsDefinition
    .map((f) => {
      const ident = quoteIdent(f.name);
      const duckType = schemaTypeToDuckDbType(f.dataType);
      if (duckType === 'VARCHAR') {
        return ident;
      }
      return `CAST(NULLIF(TRIM(${ident}), '') AS ${duckType}) AS ${ident}`;
    })
    .join(', ');

  await conn.run(
    `COPY (SELECT ${selectExprs} FROM read_json(${duckNdjsonPath}, format='newline_delimited', columns={${columnSpec}})) TO ${duckOutPath} (FORMAT PARQUET);`,
  );
}
