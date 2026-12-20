import {
  type DatasetSchemaVersionDto,
  ImportMode,
  ReconciliationClassification,
  SchemaFieldDataType,
  SchemaVersionStatus,
} from '@dmgw/shared';
import {
  type CompetingProposalIndex,
  areTypedValuesEqual,
  computeBusinessKeyHash,
  formatBusinessKeyDisplay,
  matchesSourceScope,
  normalizeFieldValue,
  reconcileRecords,
} from './reconciliation-engine';

function makeSchema(businessKeyColumns = ['id']): DatasetSchemaVersionDto {
  return {
    id: '10',
    datasetId: '1',
    versionNumber: 1,
    status: SchemaVersionStatus.ACTIVE,
    businessKeyColumns,
    fieldsDefinition: [
      { name: 'id', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
      { name: 'region', dataType: SchemaFieldDataType.STRING, required: true, nullable: false },
      { name: 'amount', dataType: SchemaFieldDataType.DECIMAL, required: true, nullable: true },
      { name: 'active', dataType: SchemaFieldDataType.BOOLEAN, required: false, nullable: true },
      { name: 'name', dataType: SchemaFieldDataType.STRING, required: false, nullable: true },
    ],
    validationRuleVersionIds: [],
    validationRules: [],
    changeNote: null,
    activatedBy: '1',
    activatedAt: '2026-01-01T00:00:00.000Z',
    createdBy: '1',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('reconciliation-engine', () => {
  it('classifies 100% INSERT on initial import (single and composite BK)', () => {
    const singleSchema = makeSchema(['id']);
    const single = reconcileRecords({
      schema: singleSchema,
      importMode: ImportMode.FULL_IMPORT,
      sourceScope: { mode: 'ENTIRE_DATASET' },
      changeSource: 'ERP (ERP_01)',
      baseRows: [],
      incomingRows: [
        { id: 'A1', region: 'APAC', amount: '100', active: 'true', name: 'Alpha' },
        { id: 'A2', region: 'EU', amount: '200.5', active: 'false', name: 'Beta' },
      ],
      competingIndex: new Map(),
    });

    expect(single.counts).toEqual({
      insertCount: 2,
      updateCount: 0,
      unchangedCount: 0,
      deleteCandidateCount: 0,
      conflictCount: 0,
    });
    expect(single.diffRows.every((r) => r.classification === ReconciliationClassification.INSERT)).toBe(true);
    expect(single.diffRows[0]!.businessKeyDisplay).toBe('A1');

    const compositeSchema = makeSchema(['region', 'id']);
    const composite = reconcileRecords({
      schema: compositeSchema,
      importMode: ImportMode.DELTA_IMPORT,
      sourceScope: null,
      changeSource: 'ERP (ERP_01)',
      baseRows: [],
      incomingRows: [{ id: 'A1', region: 'APAC', amount: '50', active: 'true', name: 'Alpha' }],
      competingIndex: new Map(),
    });

    expect(composite.counts.insertCount).toBe(1);
    expect(composite.diffRows[0]!.businessKeyDisplay).toBe('APAC | A1');
    expect(composite.diffRows[0]!.businessKeyHash).toBe(
      computeBusinessKeyHash({ id: 'A1', region: 'APAC' }),
    );
    expect(formatBusinessKeyDisplay(['region', 'id'], { id: 'A1', region: 'APAC' })).toBe(
      'APAC | A1',
    );
  });

  it('produces 0 DELETE_CANDIDATE for FULL_IMPORT with sourceScope = null (SRS §6.2)', () => {
    const schema = makeSchema(['id']);
    const result = reconcileRecords({
      schema,
      importMode: ImportMode.FULL_IMPORT,
      sourceScope: null,
      changeSource: 'CRM',
      baseRows: [
        { id: 'A1', region: 'APAC', amount: 100, active: true, name: 'Alpha' },
        { id: 'A2', region: 'EU', amount: 200, active: false, name: 'Beta' },
      ],
      incomingRows: [{ id: 'A1', region: 'APAC', amount: '100', active: 'true', name: 'Alpha' }],
      competingIndex: new Map(),
    });

    expect(result.counts).toEqual({
      insertCount: 0,
      updateCount: 0,
      unchangedCount: 1,
      deleteCandidateCount: 0,
      conflictCount: 0,
    });
  });

  it('computes exact INSERT, UPDATE (typed equality), UNCHANGED, DELETE_CANDIDATE for ENTIRE_DATASET', () => {
    const schema = makeSchema(['id']);
    expect(areTypedValuesEqual('100', 100, SchemaFieldDataType.DECIMAL)).toBe(true);
    expect(normalizeFieldValue('   ', SchemaFieldDataType.STRING)).toBeNull();

    const result = reconcileRecords({
      schema,
      importMode: ImportMode.FULL_IMPORT,
      sourceScope: { mode: 'ENTIRE_DATASET' },
      changeSource: 'ERP',
      baseRows: [
        { id: 'U1', region: 'APAC', amount: 100, active: true, name: 'Same' },
        { id: 'U2', region: 'APAC', amount: 100, active: true, name: 'OldName' },
        { id: 'D1', region: 'EU', amount: 50, active: false, name: 'Missing' },
      ],
      incomingRows: [
        { id: 'U1', region: 'APAC', amount: '100.00', active: 'true', name: 'Same' },
        { id: 'U2', region: 'APAC', amount: '100', active: 'true', name: 'NewName' },
        { id: 'I1', region: 'US', amount: '300', active: 'true', name: 'BrandNew' },
      ],
      competingIndex: new Map(),
    });

    expect(result.counts).toEqual({
      insertCount: 1,
      updateCount: 1,
      unchangedCount: 1,
      deleteCandidateCount: 1,
      conflictCount: 0,
    });

    const updated = result.diffRows.find((r) => r.businessKeyDisplay === 'U2');
    expect(updated?.classification).toBe(ReconciliationClassification.UPDATE);
    expect(updated?.changedFields).toEqual(['name']);

    const deleted = result.diffRows.find((r) => r.businessKeyDisplay === 'D1');
    expect(deleted?.classification).toBe(ReconciliationClassification.DELETE_CANDIDATE);
    expect(deleted?.newValues).toBeNull();
    expect(deleted?.changedFields).toEqual([]);
  });

  it('applies FILTER sourceScope (EQ and IN) and rejects unknown/injection field names', () => {
    const schema = makeSchema(['id']);
    const fieldMap = new Map(schema.fieldsDefinition.map((f) => [f.name, f]));

    expect(() =>
      matchesSourceScope(
        { id: '1', region: 'APAC' },
        { mode: 'FILTER', conditions: [{ field: 'region; DROP TABLE users', op: 'EQ', value: 'APAC' }] },
        fieldMap,
      ),
    ).toThrow(/Unknown sourceScope filter field/);

    const result = reconcileRecords({
      schema,
      importMode: ImportMode.FULL_IMPORT,
      sourceScope: {
        mode: 'FILTER',
        conditions: [
          { field: 'region', op: 'IN', value: ['APAC', 'US'] },
          { field: 'active', op: 'EQ', value: true },
        ],
      },
      changeSource: 'ERP',
      baseRows: [
        { id: 'D_MATCH', region: 'APAC', amount: 10, active: true, name: 'InScope' },
        { id: 'D_OUT_REGION', region: 'EU', amount: 10, active: true, name: 'OutRegion' },
        { id: 'D_OUT_ACTIVE', region: 'US', amount: 10, active: false, name: 'OutActive' },
      ],
      incomingRows: [],
      competingIndex: new Map(),
    });

    expect(result.counts.deleteCandidateCount).toBe(1);
    expect(result.diffRows[0]!.businessKeyDisplay).toBe('D_MATCH');
  });

  it('produces 0 DELETE_CANDIDATE for DELTA_IMPORT even when sourceScope is set', () => {
    const schema = makeSchema(['id']);
    const result = reconcileRecords({
      schema,
      importMode: ImportMode.DELTA_IMPORT,
      sourceScope: { mode: 'ENTIRE_DATASET' },
      changeSource: 'DeltaFeed',
      baseRows: [
        { id: 'A1', region: 'APAC', amount: 100, active: true, name: 'Alpha' },
        { id: 'A2', region: 'EU', amount: 200, active: true, name: 'Beta' },
      ],
      incomingRows: [{ id: 'A1', region: 'APAC', amount: '150', active: 'true', name: 'Alpha' }],
      competingIndex: new Map(),
    });

    expect(result.counts).toEqual({
      insertCount: 0,
      updateCount: 1,
      unchangedCount: 0,
      deleteCandidateCount: 0,
      conflictCount: 0,
    });
  });

  it('detects 3-way competing conflicts (UPDATE field, INSERT field, DELETE vs UPDATE __record__) with mutually exclusive counts', () => {
    const schema = makeSchema(['id']);
    const bkUpdate = computeBusinessKeyHash({ id: 'C_UPD' });
    const bkInsert = computeBusinessKeyHash({ id: 'C_INS' });
    const bkDelVsUpd = computeBusinessKeyHash({ id: 'C_DEL_UPD' });
    const bkUpdVsDel = computeBusinessKeyHash({ id: 'C_UPD_DEL' });

    const competingIndex: CompetingProposalIndex = new Map([
      [
        bkUpdate,
        { fields: new Map<string, unknown>([['amount', 999]]), hasDelete: false, hasUpsert: true },
      ],
      [
        bkInsert,
        { fields: new Map<string, unknown>([['name', 'CompetingName']]), hasDelete: false, hasUpsert: true },
      ],
      [
        bkDelVsUpd,
        { fields: new Map<string, unknown>(), hasDelete: true, hasUpsert: false },
      ],
      [
        bkUpdVsDel,
        { fields: new Map<string, unknown>([['name', 'KeepMe']]), hasDelete: false, hasUpsert: true },
      ],
    ]);

    const result = reconcileRecords({
      schema,
      importMode: ImportMode.FULL_IMPORT,
      sourceScope: { mode: 'ENTIRE_DATASET' },
      changeSource: 'Batch#2',
      baseRows: [
        { id: 'C_UPD', region: 'APAC', amount: 100, active: true, name: 'Orig' },
        { id: 'C_DEL_UPD', region: 'APAC', amount: 50, active: true, name: 'ToBeDeleted' },
        { id: 'C_UPD_DEL', region: 'APAC', amount: 75, active: true, name: 'CompetingUpsert' },
      ],
      incomingRows: [
        { id: 'C_UPD', region: 'APAC', amount: '200', active: 'true', name: 'Orig' },
        { id: 'C_INS', region: 'US', amount: '10', active: 'true', name: 'IncomingName' },
        { id: 'C_DEL_UPD', region: 'APAC', amount: '60', active: 'true', name: 'ToBeDeleted' },
      ],
      competingIndex,
    });

    expect(result.counts).toEqual({
      insertCount: 0,
      updateCount: 0,
      unchangedCount: 0,
      deleteCandidateCount: 0,
      conflictCount: 4,
    });

    const totalClassified =
      result.counts.insertCount +
      result.counts.updateCount +
      result.counts.unchangedCount +
      result.counts.deleteCandidateCount +
      result.counts.conflictCount;
    expect(totalClassified).toBe(result.diffRows.length);

    expect(result.conflicts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          businessKeyHash: bkUpdate,
          fieldName: 'amount',
          currentValue: 100,
          incomingValue: 200,
          existingProposedValue: 999,
        }),
        expect.objectContaining({
          businessKeyHash: bkInsert,
          fieldName: 'name',
          currentValue: null,
          incomingValue: 'IncomingName',
          existingProposedValue: 'CompetingName',
        }),
        expect.objectContaining({
          businessKeyHash: bkDelVsUpd,
          fieldName: '__record__',
          existingProposedValue: 'DELETE',
        }),
        expect.objectContaining({
          businessKeyHash: bkUpdVsDel,
          fieldName: '__record__',
          incomingValue: 'DELETE_CANDIDATE',
          existingProposedValue: { name: 'KeepMe' },
        }),
      ]),
    );
  });
});
