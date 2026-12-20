import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import {
  ChangeItemType,
  type DatasetSchemaVersionDto,
  DeleteCandidateDecision,
  ReconciliationClassification,
  SchemaFieldDataType,
  SchemaVersionStatus,
} from '@dmgw/shared';
import { DuckDBInstance } from '@duckdb/node-api';
import {
  computeBusinessKeyHash,
  normalizeFieldValue,
  readParquetRows,
} from '../../reconciliation/services/reconciliation-engine';
import {
  type MemberCrPatchInput,
  loadRowsIntoValidationTable,
  mergeChanges,
  writeTypedDatasetParquet,
} from './change-merge-engine';

function makeSchema(
  fieldsDefinition: DatasetSchemaVersionDto['fieldsDefinition'],
  businessKeyColumns = ['code'],
): DatasetSchemaVersionDto {
  return {
    id: '10',
    datasetId: '1',
    versionNumber: 1,
    status: SchemaVersionStatus.ACTIVE,
    fieldsDefinition,
    businessKeyColumns,
    validationRuleVersionIds: [],
    validationRules: [],
    changeNote: null,
    activatedBy: '1',
    activatedAt: '2026-01-01T00:00:00.000Z',
    createdBy: '1',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

const basicSchema = makeSchema([
  { name: 'code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
  { name: 'name', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
  { name: 'qty', dataType: SchemaFieldDataType.INTEGER, nullable: true, required: false },
  { name: 'status', dataType: SchemaFieldDataType.STRING, nullable: true, required: false },
]);

describe('change-merge-engine', () => {
  it('merges IMPORT and MANUAL CRs including disjoint-field updates on the same BK', () => {
    const baseRows = [
      { code: 'EQ-001', name: 'Pump A', qty: 10, status: 'ACTIVE' },
      { code: 'EQ-002', name: 'Valve B', qty: 5, status: 'ACTIVE' },
    ];
    const bk1 = computeBusinessKeyHash({ code: 'EQ-001' });
    const bk3 = computeBusinessKeyHash({ code: 'EQ-003' });

    const importCr: MemberCrPatchInput = {
      changeRequestId: '101',
      sourceType: 'IMPORT',
      createdAt: '2026-01-02T10:00:00.000Z',
      openConflictCount: 0,
      bulkDeleteCandidateAction: null,
      deleteDecisions: new Map(),
      resolvedConflicts: [],
      diffRows: [
        {
          businessKeyHash: bk1,
          businessKeyDisplay: 'EQ-001',
          businessKeyValues: { code: 'EQ-001' },
          classification: ReconciliationClassification.UPDATE,
          changedFields: ['name'],
          oldValues: baseRows[0]!,
          newValues: { code: 'EQ-001', name: 'Pump A v2', qty: 10, status: 'ACTIVE' },
          changeSource: 'ERP',
        },
        {
          businessKeyHash: computeBusinessKeyHash({ code: 'EQ-002' }),
          businessKeyDisplay: 'EQ-002',
          businessKeyValues: { code: 'EQ-002' },
          classification: ReconciliationClassification.UNCHANGED,
          changedFields: [],
          oldValues: baseRows[1]!,
          newValues: baseRows[1]!,
          changeSource: 'ERP',
        },
      ],
    };

    const manualCr: MemberCrPatchInput = {
      changeRequestId: '102',
      sourceType: 'MANUAL',
      createdAt: '2026-01-02T10:05:00.000Z',
      items: [
        {
          businessKeyHash: bk1,
          businessKeyValues: { code: 'EQ-001' },
          changeType: ChangeItemType.UPDATE,
          fieldName: 'qty',
          oldValue: 10,
          proposedValue: 25,
        },
        {
          businessKeyHash: bk3,
          businessKeyValues: { code: 'EQ-003' },
          changeType: ChangeItemType.INSERT,
          fieldName: null,
          oldValue: null,
          proposedValue: { code: 'EQ-003', name: 'Sensor C', qty: 3, status: 'NEW' },
        },
      ],
    };

    const res = mergeChanges({
      schema: basicSchema,
      baseRows,
      memberCrs: [manualCr, importCr], // intentionally out of order
    });

    expect(res.findings).toHaveLength(0);
    expect(res.changeSummary).toEqual({
      insertedCount: 1,
      updatedCount: 1,
      deletedCount: 0,
      unchangedCount: 1,
      totalRecordCount: 3,
      changeRequestIds: ['101', '102'],
    });
    const eq1 = res.mergedRows.find((r) => r.code === 'EQ-001');
    expect(eq1).toEqual({ code: 'EQ-001', name: 'Pump A v2', qty: 25, status: 'ACTIVE' });
    const eq3 = res.mergedRows.find((r) => r.code === 'EQ-003');
    expect(eq3).toEqual({ code: 'EQ-003', name: 'Sensor C', qty: 3, status: 'NEW' });
  });

  it('applies DELETE_CANDIDATE BULK decision with INDIVIDUAL override and flags undecided candidates', () => {
    const baseRows = [
      { code: 'EQ-001', name: 'Pump A', qty: 10, status: 'ACTIVE' },
      { code: 'EQ-002', name: 'Valve B', qty: 5, status: 'ACTIVE' },
      { code: 'EQ-003', name: 'Sensor C', qty: 1, status: 'ACTIVE' },
    ];
    const bk1 = computeBusinessKeyHash({ code: 'EQ-001' });
    const bk2 = computeBusinessKeyHash({ code: 'EQ-002' });

    const crWithDecisions: MemberCrPatchInput = {
      changeRequestId: '201',
      sourceType: 'IMPORT',
      createdAt: '2026-01-03T00:00:00.000Z',
      openConflictCount: 0,
      bulkDeleteCandidateAction: DeleteCandidateDecision.CONFIRM_DELETE,
      deleteDecisions: new Map([[bk2, DeleteCandidateDecision.KEEP]]),
      resolvedConflicts: [],
      diffRows: [
        {
          businessKeyHash: bk1,
          businessKeyDisplay: 'EQ-001',
          businessKeyValues: { code: 'EQ-001' },
          classification: ReconciliationClassification.DELETE_CANDIDATE,
          changedFields: [],
          oldValues: baseRows[0]!,
          newValues: null,
          changeSource: 'ERP',
        },
        {
          businessKeyHash: bk2,
          businessKeyDisplay: 'EQ-002',
          businessKeyValues: { code: 'EQ-002' },
          classification: ReconciliationClassification.DELETE_CANDIDATE,
          changedFields: [],
          oldValues: baseRows[1]!,
          newValues: null,
          changeSource: 'ERP',
        },
      ],
    };

    const res = mergeChanges({
      schema: basicSchema,
      baseRows,
      memberCrs: [crWithDecisions],
    });
    expect(res.findings).toHaveLength(0);
    expect(res.changeSummary.deletedCount).toBe(1);
    expect(res.mergedRows.map((r) => r.code)).toEqual(['EQ-002', 'EQ-003']);

    // Missing both bulk and individual decision + open conflict
    const crUndecided: MemberCrPatchInput = {
      ...crWithDecisions,
      openConflictCount: 2,
      bulkDeleteCandidateAction: null,
      deleteDecisions: new Map(),
    };
    const resErr = mergeChanges({
      schema: basicSchema,
      baseRows,
      memberCrs: [crUndecided],
    });
    expect(resErr.findings.some((f) => f.ruleCode === 'OPEN_CONFLICTS_EXIST')).toBe(true);
    expect(
      resErr.findings.filter((f) => f.ruleCode === 'UNRESOLVED_DELETE_CANDIDATES'),
    ).toHaveLength(2);
  });

  it('detects CROSS_CR_CONFLICT vs honors CONFLICT-17 Phase 3 resolved conflict precedence', () => {
    const baseRows = [{ code: 'EQ-001', name: 'Pump Base', qty: 10, status: 'ACTIVE' }];
    const bk1 = computeBusinessKeyHash({ code: 'EQ-001' });

    const cr1: MemberCrPatchInput = {
      changeRequestId: '301',
      sourceType: 'MANUAL',
      createdAt: '2026-01-04T09:00:00.000Z',
      items: [
        {
          businessKeyHash: bk1,
          businessKeyValues: { code: 'EQ-001' },
          changeType: ChangeItemType.UPDATE,
          fieldName: 'name',
          oldValue: 'Pump Base',
          proposedValue: 'Pump V1',
        },
      ],
    };

    // Unresolved competing mutation from another Manual CR -> CROSS_CR_CONFLICT
    const cr2Conflict: MemberCrPatchInput = {
      changeRequestId: '302',
      sourceType: 'MANUAL',
      createdAt: '2026-01-04T09:10:00.000Z',
      items: [
        {
          businessKeyHash: bk1,
          businessKeyValues: { code: 'EQ-001' },
          changeType: ChangeItemType.UPDATE,
          fieldName: 'name',
          oldValue: 'Pump Base',
          proposedValue: 'Pump V2',
        },
      ],
    };

    const conflictRes = mergeChanges({
      schema: basicSchema,
      baseRows,
      memberCrs: [cr1, cr2Conflict],
    });
    expect(conflictRes.findings).toHaveLength(1);
    expect(conflictRes.findings[0]?.ruleCode).toBe('CROSS_CR_CONFLICT');
    expect(conflictRes.findings[0]?.fieldName).toBe('name');
    expect(conflictRes.findings[0]?.errorMessage).toContain('301');
    expect(conflictRes.findings[0]?.errorMessage).toContain('302');

    // CONFLICT-17: Import CR-2 carries Phase 3 RESOLVED conflict matching CR-1's existingProposedValue
    const cr2Resolved: MemberCrPatchInput = {
      changeRequestId: '303',
      sourceType: 'IMPORT',
      createdAt: '2026-01-04T09:15:00.000Z',
      openConflictCount: 0,
      bulkDeleteCandidateAction: null,
      deleteDecisions: new Map(),
      diffRows: [
        {
          businessKeyHash: bk1,
          businessKeyDisplay: 'EQ-001',
          businessKeyValues: { code: 'EQ-001' },
          classification: ReconciliationClassification.CONFLICT,
          changedFields: ['name'],
          oldValues: baseRows[0]!,
          newValues: { code: 'EQ-001', name: 'Pump V2', qty: 10, status: 'ACTIVE' },
          changeSource: 'ERP',
        },
      ],
      resolvedConflicts: [
        {
          businessKeyHash: bk1,
          businessKeyValues: { code: 'EQ-001' },
          fieldName: 'name',
          existingProposedValue: 'Pump V1',
          resolutionValue: 'Pump Final',
        },
      ],
    };

    const resolvedRes = mergeChanges({
      schema: basicSchema,
      baseRows,
      memberCrs: [cr1, cr2Resolved],
    });
    expect(resolvedRes.findings).toHaveLength(0);
    expect(resolvedRes.mergedRows[0]?.name).toBe('Pump Final');
  });

  it('reports RECORD_ALREADY_EXISTS and RECORD_NOT_FOUND against base version', () => {
    const baseRows = [{ code: 'EQ-001', name: 'Pump A', qty: 10, status: 'ACTIVE' }];
    const bk1 = computeBusinessKeyHash({ code: 'EQ-001' });
    const bkMissingUpdate = computeBusinessKeyHash({ code: 'EQ-404' });
    const bkMissingDelete = computeBusinessKeyHash({ code: 'EQ-405' });

    const manualCr: MemberCrPatchInput = {
      changeRequestId: '401',
      sourceType: 'MANUAL',
      createdAt: '2026-01-05T00:00:00.000Z',
      items: [
        {
          businessKeyHash: bk1,
          businessKeyValues: { code: 'EQ-001' },
          changeType: ChangeItemType.INSERT,
          fieldName: null,
          oldValue: null,
          proposedValue: { code: 'EQ-001', name: 'Duplicate', qty: 1, status: 'ACTIVE' },
        },
        {
          businessKeyHash: bkMissingUpdate,
          businessKeyValues: { code: 'EQ-404' },
          changeType: ChangeItemType.UPDATE,
          fieldName: 'name',
          oldValue: null,
          proposedValue: 'Ghost',
        },
        {
          businessKeyHash: bkMissingDelete,
          businessKeyValues: { code: 'EQ-405' },
          changeType: ChangeItemType.DELETE,
          fieldName: null,
          oldValue: null,
          proposedValue: null,
        },
      ],
    };

    const res = mergeChanges({
      schema: basicSchema,
      baseRows,
      memberCrs: [manualCr],
    });

    expect(res.findings.filter((f) => f.ruleCode === 'RECORD_ALREADY_EXISTS')).toHaveLength(1);
    expect(res.findings.filter((f) => f.ruleCode === 'RECORD_NOT_FOUND')).toHaveLength(2);
  });

  it('roundtrips all 7 SchemaFieldDataTypes and 0-row Parquet via DuckDB writeTypedDatasetParquet', async () => {
    const allTypesSchema = makeSchema([
      { name: 'code', dataType: SchemaFieldDataType.STRING, nullable: false, required: true },
      { name: 'count_val', dataType: SchemaFieldDataType.INTEGER, nullable: true, required: false },
      { name: 'price_val', dataType: SchemaFieldDataType.DECIMAL, nullable: true, required: false },
      { name: 'active_flag', dataType: SchemaFieldDataType.BOOLEAN, nullable: true, required: false },
      { name: 'install_date', dataType: SchemaFieldDataType.DATE, nullable: true, required: false },
      { name: 'updated_ts', dataType: SchemaFieldDataType.TIMESTAMP, nullable: true, required: false },
      { name: 'meta_json', dataType: SchemaFieldDataType.JSON, nullable: true, required: false },
    ]);

    const jobDir = path.join(os.tmpdir(), 'dmgw-jobs', `merge-spec-${randomUUID()}`);
    await fs.mkdir(jobDir, { recursive: true });
    const instance = await DuckDBInstance.create(':memory:');
    const conn = await instance.connect();

    try {
      const inputRows: Array<Record<string, unknown>> = [
        {
          code: 'EQ-100',
          count_val: 42,
          price_val: 123.45,
          active_flag: true,
          install_date: '2026-06-15',
          updated_ts: '2026-06-15T10:30:00.000Z',
          meta_json: { vendor: 'Siemens', tags: ['critical', 'p1'] },
        },
        {
          code: 'EQ-101',
          count_val: null,
          price_val: null,
          active_flag: false,
          install_date: null,
          updated_ts: null,
          meta_json: null,
        },
      ];

      // 1. Typed Parquet write & readback
      const outParquet = path.join(jobDir, 'typed.parquet');
      await writeTypedDatasetParquet(conn, jobDir, allTypesSchema, inputRows, outParquet);

      const readBack = await readParquetRows(conn, outParquet);
      expect(readBack).toHaveLength(2);

      const r0 = readBack[0]!;
      expect(normalizeFieldValue(r0.code, SchemaFieldDataType.STRING)).toBe('EQ-100');
      expect(normalizeFieldValue(r0.count_val, SchemaFieldDataType.INTEGER)).toBe(42);
      expect(normalizeFieldValue(r0.price_val, SchemaFieldDataType.DECIMAL)).toBeCloseTo(123.45);
      expect(normalizeFieldValue(r0.active_flag, SchemaFieldDataType.BOOLEAN)).toBe(true);
      expect(normalizeFieldValue(r0.install_date, SchemaFieldDataType.DATE)).toBe('2026-06-15');
      expect(normalizeFieldValue(r0.updated_ts, SchemaFieldDataType.TIMESTAMP)).toBe(
        '2026-06-15T10:30:00.000Z',
      );
      expect(normalizeFieldValue(r0.meta_json, SchemaFieldDataType.JSON)).toEqual({
        vendor: 'Siemens',
        tags: ['critical', 'p1'],
      });

      const r1 = readBack[1]!;
      expect(normalizeFieldValue(r1.code, SchemaFieldDataType.STRING)).toBe('EQ-101');
      expect(normalizeFieldValue(r1.count_val, SchemaFieldDataType.INTEGER)).toBeNull();
      expect(normalizeFieldValue(r1.active_flag, SchemaFieldDataType.BOOLEAN)).toBe(false);
      expect(normalizeFieldValue(r1.meta_json, SchemaFieldDataType.JSON)).toBeNull();

      // 2. 0-row Typed Parquet write & readback
      const emptyParquet = path.join(jobDir, 'empty.parquet');
      await writeTypedDatasetParquet(conn, jobDir, allTypesSchema, [], emptyParquet);
      const emptyRead = await readParquetRows(conn, emptyParquet);
      expect(emptyRead).toHaveLength(0);

      // 3. loadRowsIntoValidationTable
      await loadRowsIntoValidationTable(conn, jobDir, allTypesSchema, inputRows);
      const valReader = await conn.runAndReadAll(
        'SELECT __row_num, code, active_flag, meta_json FROM raw_batch ORDER BY __row_num;',
      );
      const valRows = valReader.getRowObjectsJson() as Array<Record<string, unknown>>;
      expect(valRows).toHaveLength(2);
      expect(Number(valRows[0]?.__row_num)).toBe(1);
      expect(valRows[0]?.code).toBe('EQ-100');
      expect(valRows[0]?.active_flag).toBe('true');
      expect(JSON.parse(String(valRows[0]?.meta_json))).toEqual({
        vendor: 'Siemens',
        tags: ['critical', 'p1'],
      });
    } finally {
      conn.closeSync();
      instance.closeSync();
      await fs.rm(jobDir, { recursive: true, force: true });
    }
  });
});
