'use client';

import {
  DatasetVersionStatus,
  Permission,
  SchemaFieldDataType,
  type VersionRowFilterDto,
  type VersionRowFilterOp,
} from '@dmgw/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { hasProjectPermission } from '@/lib/rbac';
import { versioningApi } from '@/lib/versioning-api';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

const FILTER_OPS: VersionRowFilterOp[] = [
  'EQ',
  'NEQ',
  'IN',
  'CONTAINS',
  'GTE',
  'LTE',
  'IS_NULL',
  'IS_NOT_NULL',
];

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function coerceScalar(raw: string, dataType?: SchemaFieldDataType): string | number | boolean {
  const trimmed = raw.trim();
  if (dataType === SchemaFieldDataType.INTEGER || dataType === SchemaFieldDataType.DECIMAL) {
    const n = Number(trimmed);
    return Number.isNaN(n) ? trimmed : n;
  }
  if (dataType === SchemaFieldDataType.BOOLEAN) {
    if (trimmed.toLowerCase() === 'true') return true;
    if (trimmed.toLowerCase() === 'false') return false;
  }
  return trimmed;
}

function formatCellValue(val: unknown): React.ReactNode {
  if (val === null || val === undefined) {
    return (
      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-400">
        NULL
      </span>
    );
  }
  if (typeof val === 'object') {
    return <span className="font-mono text-xs text-slate-700">{JSON.stringify(val)}</span>;
  }
  if (typeof val === 'boolean') {
    return <span className="font-mono text-xs text-slate-800">{val ? 'true' : 'false'}</span>;
  }
  return <span className="text-slate-900">{String(val)}</span>;
}

function summaryNumber(
  summary: Record<string, unknown> | null | undefined,
  key: string,
): number | null {
  if (!summary || typeof summary !== 'object') return null;
  const val = summary[key];
  return typeof val === 'number' ? val : null;
}

export default function DatasetVersionDetailPage() {
  const { projectId, datasetId, versionId } = useParams<{
    projectId: string;
    datasetId: string;
    versionId: string;
  }>();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId, projects } = useWorkspace();
  const project = projects.find((p) => p.id === projectId);
  const canReadLineage = hasProjectPermission(
    me,
    projectId,
    Permission.LINEAGE_READ,
    project?.organizationId,
  );
  const canCreateExport = hasProjectPermission(
    me,
    projectId,
    Permission.EXPORT_CREATE,
    project?.organizationId,
  );

  const [activeTab, setActiveTab] = useState<'viewer' | 'changes'>('viewer');
  const [copiedHash, setCopiedHash] = useState(false);

  // Data Viewer state
  const [selectedColumns, setSelectedColumns] = useState<string[] | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [filterField, setFilterField] = useState('');
  const [filterOp, setFilterOp] = useState<VersionRowFilterOp>('EQ');
  const [filterValue, setFilterValue] = useState('');
  const [filters, setFilters] = useState<VersionRowFilterDto[]>([]);
  const [sortField, setSortField] = useState('');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('ASC');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const versionQuery = useQuery({
    queryKey: ['dataset-version', versionId],
    queryFn: () => versioningApi.getVersion(versionId),
    enabled: Boolean(me && versionId),
  });

  const version = versionQuery.data;
  const schemaFields = version?.schemaVersion.fieldsDefinition ?? [];
  const allColumnNames = schemaFields.map((f) => f.name);
  const sortableFields = schemaFields.filter((f) => f.dataType !== SchemaFieldDataType.JSON);

  useEffect(() => {
    if (!filterField && schemaFields[0]) {
      setFilterField(schemaFields[0].name);
    }
  }, [filterField, schemaFields]);

  const effectiveColumns =
    selectedColumns && selectedColumns.length > 0 && selectedColumns.length < allColumnNames.length
      ? selectedColumns
      : undefined;

  const rowsQuery = useQuery({
    queryKey: [
      'dataset-version-rows',
      versionId,
      page,
      pageSize,
      effectiveColumns,
      sortField,
      sortDir,
      filters,
      appliedSearch,
    ],
    queryFn: () =>
      versioningApi.queryVersionRows(versionId, {
        page,
        limit: pageSize,
        columns: effectiveColumns,
        sort: sortField ? [{ field: sortField, direction: sortDir }] : undefined,
        filters: filters.length > 0 ? filters : undefined,
        search: appliedSearch.trim() || undefined,
      }),
    enabled: Boolean(me && version && activeTab === 'viewer'),
  });

  const changesQuery = useQuery({
    queryKey: ['dataset-version-changes', versionId],
    queryFn: () => versioningApi.getVersionChanges(versionId),
    enabled: Boolean(me && version && activeTab === 'changes'),
  });

  async function handleCopyHash() {
    if (!version) return;
    try {
      await navigator.clipboard.writeText(version.contentHash);
      setCopiedHash(true);
      setTimeout(() => setCopiedHash(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  function handleToggleColumn(colName: string) {
    const current = selectedColumns ?? allColumnNames;
    if (current.includes(colName)) {
      if (current.length <= 1) return; // keep at least 1 column visible
      setSelectedColumns(current.filter((c) => c !== colName));
    } else {
      // Preserve schema column order
      const nextSet = new Set([...current, colName]);
      setSelectedColumns(allColumnNames.filter((c) => nextSet.has(c)));
    }
  }

  function buildDraftFilter(): VersionRowFilterDto | null {
    if (!filterField) return null;
    if (filterOp === 'IS_NULL' || filterOp === 'IS_NOT_NULL') {
      return { field: filterField, op: filterOp };
    }
    if (!filterValue.trim()) return null;
    const fieldDef = schemaFields.find((f) => f.name === filterField);
    if (filterOp === 'IN') {
      const items = filterValue
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s !== '')
        .map((s) => coerceScalar(s, fieldDef?.dataType));
      if (items.length === 0) return null;
      return { field: filterField, op: 'IN', value: items };
    }
    return {
      field: filterField,
      op: filterOp,
      value: coerceScalar(filterValue, fieldDef?.dataType),
    };
  }

  function handleAddFilter() {
    const draft = buildDraftFilter();
    if (!draft) return;
    setFilters((prev) => [...prev, draft]);
    setFilterValue('');
    setPage(1);
  }

  function handleApplyQuery() {
    setAppliedSearch(searchInput);
    setPage(1);
  }

  function handleClearQuery() {
    setSearchInput('');
    setAppliedSearch('');
    setFilters([]);
    setFilterValue('');
    setSortField('');
    setSortDir('ASC');
    setSelectedColumns(null);
    setPage(1);
  }

  const rowsData = rowsQuery.data?.data;
  const rowsMeta = rowsQuery.data?.meta;
  const visibleColumns = rowsData?.columns ?? selectedColumns ?? allColumnNames;
  const changesData = changesQuery.data;
  const summaryObj = (changesData?.changeSummary ?? null) as Record<string, unknown> | null;
  const isNullOp = filterOp === 'IS_NULL' || filterOp === 'IS_NOT_NULL';

  return (
    <AppShell
      title={version ? `Dataset Version v${version.versionNumber}` : 'Dataset Version Detail'}
      subtitle="Immutable dataset snapshot viewer, change summary, and governance provenance"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <Link
              href={`/projects/${projectId}/datasets/${datasetId}/versions`}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
            >
              &larr; Back to Version History
            </Link>
            <Link
              href={`/projects/${projectId}/datasets/${datasetId}`}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
            >
              Dataset Overview
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canCreateExport && (
              <Link
                href={`/projects/${projectId}/datasets/${datasetId}/exports?versionId=${versionId}`}
                data-testid="export-this-version-link"
                className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Export this Version
              </Link>
            )}
            {canReadLineage && (
              <Link
                href={`/projects/${projectId}/lineage/${versionId}`}
                data-testid="open-lineage-link"
                className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                View Lineage
              </Link>
            )}
          </div>
        </div>

        <ErrorAlert
          error={versionQuery.error ?? rowsQuery.error ?? changesQuery.error}
          testId="version-detail-error"
        />

        {version && (
          <>
            {version.isOutdated && (
              <div
                role="alert"
                data-testid="version-outdated-banner"
                className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
              >
                <p className="font-semibold">This dataset version is marked OUTDATED.</p>
                <p className="mt-0.5 text-xs text-amber-800">
                  Outdated at: <span className="font-mono">{formatDateTime(version.outdatedAt)}</span>
                </p>
              </div>
            )}

            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-base font-bold text-slate-900">
                  v{version.versionNumber}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    version.status === DatasetVersionStatus.PUBLISHED
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {version.status}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                  {version.operationType}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                  Schema: v{version.schemaVersion.versionNumber}
                </span>
                <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-xs font-medium text-indigo-700">
                  {version.recordCount.toLocaleString()} records
                </span>
              </div>

              <dl className="mt-4 grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-slate-500">Content Hash</dt>
                  <dd className="mt-0.5 flex items-center gap-1.5">
                    <span title={version.contentHash} className="font-mono text-slate-800">
                      {version.contentHash.slice(0, 16)}&hellip;
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyHash}
                      className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-600 hover:bg-slate-50"
                    >
                      {copiedHash ? 'Copied' : 'Copy'}
                    </button>
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Parent Version</dt>
                  <dd className="mt-0.5 font-mono">
                    {version.parentVersion ? (
                      <Link
                        href={`/projects/${projectId}/datasets/${datasetId}/versions/${version.parentVersion.id}`}
                        className="text-indigo-600 hover:underline"
                      >
                        v{version.parentVersion.versionNumber}
                      </Link>
                    ) : (
                      <span className="text-slate-500">Initial</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Created By</dt>
                  <dd className="mt-0.5 text-slate-800">
                    {version.createdByName ?? `#${version.createdBy}`}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Created At</dt>
                  <dd className="mt-0.5 text-slate-800">{formatDateTime(version.createdAt)}</dd>
                </div>
              </dl>
            </section>

            <div className="flex gap-2 border-b border-slate-200">
              <button
                type="button"
                data-testid="tab-data-viewer"
                onClick={() => setActiveTab('viewer')}
                className={`border-b-2 px-4 py-2 text-sm font-semibold transition ${
                  activeTab === 'viewer'
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Data Viewer
              </button>
              <button
                type="button"
                data-testid="tab-changes-provenance"
                onClick={() => setActiveTab('changes')}
                className={`border-b-2 px-4 py-2 text-sm font-semibold transition ${
                  activeTab === 'changes'
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Changes &amp; Provenance
              </button>
            </div>

            {activeTab === 'viewer' && (
              <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
                {/* Search, Sort & Page Size */}
                <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
                  <div className="lg:col-span-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Business Key Search
                    </label>
                    <input
                      data-testid="viewer-search-input"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleApplyQuery();
                      }}
                      placeholder={`Search ${version.schemaVersion.businessKeyColumns.join(', ')}...`}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">Sort Field</label>
                    <select
                      data-testid="viewer-sort-field"
                      value={sortField}
                      onChange={(e) => {
                        setSortField(e.target.value);
                        setPage(1);
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value="">Default (Business Key)</option>
                      {sortableFields.map((f) => (
                        <option key={f.name} value={f.name}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">Direction</label>
                    <select
                      data-testid="viewer-sort-dir"
                      value={sortDir}
                      onChange={(e) => {
                        setSortDir(e.target.value as 'ASC' | 'DESC');
                        setPage(1);
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value="ASC">ASC</option>
                      <option value="DESC">DESC</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">Page Size</label>
                    <select
                      data-testid="viewer-page-size"
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setPage(1);
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    >
                      <option value={20}>20</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                      <option value={200}>200</option>
                    </select>
                  </div>
                </div>

                {/* Filter Builder */}
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
                  <div className="flex flex-wrap items-end gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Column</label>
                      <select
                        data-testid="viewer-filter-field"
                        value={filterField}
                        onChange={(e) => setFilterField(e.target.value)}
                        className="mt-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        {schemaFields.map((f) => (
                          <option key={f.name} value={f.name}>
                            {f.name} ({f.dataType})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Operator</label>
                      <select
                        data-testid="viewer-filter-op"
                        value={filterOp}
                        onChange={(e) => setFilterOp(e.target.value as VersionRowFilterOp)}
                        className="mt-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        {FILTER_OPS.map((op) => (
                          <option key={op} value={op}>
                            {op}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="min-w-44 flex-1">
                      <label className="block text-xs font-medium text-slate-700">
                        Value {filterOp === 'IN' ? '(comma-separated)' : ''}
                      </label>
                      <input
                        data-testid="viewer-filter-value"
                        disabled={isNullOp}
                        value={isNullOp ? '' : filterValue}
                        onChange={(e) => setFilterValue(e.target.value)}
                        placeholder={isNullOp ? 'Not applicable' : 'Enter filter value'}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-400"
                      />
                    </div>
                    <button
                      type="button"
                      data-testid="viewer-add-filter"
                      onClick={handleAddFilter}
                      className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                    >
                      Add Filter
                    </button>
                    <button
                      type="button"
                      data-testid="viewer-apply"
                      onClick={handleApplyQuery}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      Apply
                    </button>
                    <button
                      type="button"
                      data-testid="viewer-clear"
                      onClick={handleClearQuery}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Clear
                    </button>
                  </div>

                  {filters.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {filters.map((f, idx) => (
                        <span
                          key={`${f.field}-${f.op}-${idx}`}
                          className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-medium text-indigo-800"
                        >
                          <span className="font-mono">
                            {f.field} {f.op}
                            {f.value !== undefined ? ` ${JSON.stringify(f.value)}` : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setFilters((prev) => prev.filter((_, i) => i !== idx));
                              setPage(1);
                            }}
                            aria-label="Remove filter"
                            className="font-bold text-indigo-600 hover:text-indigo-900"
                          >
                            &times;
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Column Visibility Picker */}
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-medium text-slate-600">Columns:</span>
                  {schemaFields.map((f) => {
                    const checked = (selectedColumns ?? allColumnNames).includes(f.name);
                    return (
                      <label key={f.name} className="inline-flex items-center gap-1 text-slate-700">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleColumn(f.name)}
                        />
                        <span className="font-mono">{f.name}</span>
                      </label>
                    );
                  })}
                </div>

                {/* Total Count */}
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span data-testid="viewer-total-count">
                    Total matching rows: <strong>{rowsMeta?.total ?? 0}</strong>
                  </span>
                  {rowsQuery.isFetching && <span className="text-indigo-600">Loading rows...</span>}
                </div>

                {/* Rows Table */}
                {!rowsQuery.isLoading && (rowsData?.rows.length ?? 0) === 0 ? (
                  <div
                    data-testid="viewer-empty-state"
                    className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-sm text-slate-500"
                  >
                    No rows match the current query.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm" data-testid="viewer-rows-table">
                      <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <tr>
                          {visibleColumns.map((col) => (
                            <th key={col} className="whitespace-nowrap py-2 pr-4 font-mono">
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(rowsData?.rows ?? []).map((row, rowIdx) => (
                          <tr key={rowIdx}>
                            {visibleColumns.map((col) => (
                              <td key={col} className="max-w-xs truncate py-2 pr-4 text-xs">
                                {formatCellValue(row[col])}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {rowsMeta && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs text-slate-600">
                    <span>
                      Page {rowsMeta.page} of {Math.max(rowsMeta.totalPages, 1)}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={rowsMeta.page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={rowsMeta.page >= rowsMeta.totalPages}
                        onClick={() => setPage((p) => p + 1)}
                        className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            {activeTab === 'changes' && (
              <div className="space-y-6">
                {changesQuery.isLoading && (
                  <p className="text-sm text-slate-500">Loading change summary and provenance...</p>
                )}

                {changesData && (
                  <>
                    {/* Change Summary Cards */}
                    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
                      <h2 className="text-base font-semibold text-slate-900">Change Summary</h2>
                      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                        {[
                          { label: 'Inserted', key: 'insertedCount', cls: 'text-emerald-700' },
                          { label: 'Updated', key: 'updatedCount', cls: 'text-indigo-700' },
                          { label: 'Deleted', key: 'deletedCount', cls: 'text-red-700' },
                          { label: 'Unchanged', key: 'unchangedCount', cls: 'text-slate-700' },
                          { label: 'Total Records', key: 'totalRecordCount', cls: 'text-slate-900' },
                        ].map((item) => (
                          <div
                            key={item.key}
                            className="rounded-lg border border-slate-100 bg-slate-50 p-3"
                          >
                            <p className="text-xs text-slate-500">{item.label}</p>
                            <p className={`mt-0.5 font-mono text-lg font-bold ${item.cls}`}>
                              {summaryNumber(summaryObj, item.key) ?? '—'}
                            </p>
                          </div>
                        ))}
                      </div>
                    </section>

                    {/* Parent Comparison Card */}
                    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h2 className="text-base font-semibold text-slate-900">
                            Parent Version Comparison
                          </h2>
                          <p className="mt-1 text-sm text-slate-600">
                            Parent:{' '}
                            {changesData.parentVersion ? (
                              <Link
                                href={`/projects/${projectId}/datasets/${datasetId}/versions/${changesData.parentVersion.id}`}
                                className="font-mono font-semibold text-indigo-600 hover:underline"
                              >
                                v{changesData.parentVersion.versionNumber}
                              </Link>
                            ) : (
                              <span className="text-slate-500">Initial Version (No Parent)</span>
                            )}
                          </p>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            changesData.schemaChangedFromParent
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {changesData.schemaChangedFromParent
                            ? 'Schema Changed from Parent'
                            : 'Schema Unchanged'}
                        </span>
                      </div>
                    </section>

                    {/* Provenance Card */}
                    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
                      <h2 className="text-base font-semibold text-slate-900">Provenance</h2>

                      {changesData.provenance.changeRequest && (
                        <div className="space-y-2 text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              href={`/projects/${projectId}/datasets/${datasetId}/change-requests/${changesData.provenance.changeRequest.id}`}
                              className="font-mono font-semibold text-indigo-600 hover:underline"
                            >
                              Change Request #{changesData.provenance.changeRequest.id}
                            </Link>
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                              {changesData.provenance.changeRequest.sourceType}
                            </span>
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                              {changesData.provenance.changeRequest.status}
                            </span>
                          </div>
                          <p className="text-slate-700">
                            {changesData.provenance.changeRequest.requestReason}
                          </p>
                          <p className="text-xs text-slate-500">
                            Requested by{' '}
                            {changesData.provenance.changeRequest.requesterName ??
                              `#${changesData.provenance.changeRequest.requesterId}`}{' '}
                            &bull; Submitted{' '}
                            {formatDateTime(changesData.provenance.changeRequest.submittedAt)}
                          </p>
                        </div>
                      )}

                      {changesData.provenance.changeSet && (
                        <div className="space-y-4 text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              href={`/projects/${projectId}/datasets/${datasetId}/change-sets/${changesData.provenance.changeSet.id}`}
                              className="font-mono font-semibold text-indigo-600 hover:underline"
                            >
                              Change Set #{changesData.provenance.changeSet.id}
                            </Link>
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                              {changesData.provenance.changeSet.status}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500">
                            Created by{' '}
                            {changesData.provenance.changeSet.createdByName ??
                              `#${changesData.provenance.changeSet.createdBy}`}{' '}
                            &bull; Submitted{' '}
                            {formatDateTime(changesData.provenance.changeSet.submittedAt)}
                          </p>

                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="border-b border-slate-200 uppercase text-slate-500">
                                <tr>
                                  <th className="py-2 pr-4">Change Request</th>
                                  <th className="py-2 pr-4">Source Type</th>
                                  <th className="py-2 pr-4">Requester</th>
                                  <th className="py-2">Reason</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {changesData.provenance.changeSet.appliedChangeRequests.map((cr) => (
                                  <tr key={cr.id}>
                                    <td className="py-2 pr-4 font-mono">
                                      <Link
                                        href={`/projects/${projectId}/datasets/${datasetId}/change-requests/${cr.id}`}
                                        className="text-indigo-600 hover:underline"
                                      >
                                        CR #{cr.id}
                                      </Link>
                                    </td>
                                    <td className="py-2 pr-4 font-mono text-slate-700">
                                      {cr.sourceType}
                                    </td>
                                    <td className="py-2 pr-4 text-slate-700">
                                      {cr.requesterName ?? `#${cr.requesterId}`}
                                    </td>
                                    <td className="py-2 text-slate-700">{cr.requestReason}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {changesData.provenance.execution && (
                        <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                          <div>
                            <dt className="text-slate-500">Execution ID</dt>
                            <dd className="mt-0.5 font-mono text-slate-900">
                              <Link
                                href={`/projects/${projectId}/executions/${changesData.provenance.execution.id}`}
                                className="font-semibold text-indigo-600 hover:underline"
                              >
                                #{changesData.provenance.execution.id}
                              </Link>
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">Pipeline Version</dt>
                            <dd className="mt-0.5 font-mono text-slate-900">
                              {changesData.provenance.execution.pipelineVersionId ?? '—'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">Executed By</dt>
                            <dd className="mt-0.5 text-slate-900">
                              {changesData.provenance.execution.executedByName ??
                                (changesData.provenance.execution.executedBy
                                  ? `#${changesData.provenance.execution.executedBy}`
                                  : '—')}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">Executed At</dt>
                            <dd className="mt-0.5 text-slate-900">
                              {formatDateTime(changesData.provenance.execution.executedAt)}
                            </dd>
                          </div>
                        </dl>
                      )}

                      {!changesData.provenance.changeRequest &&
                        !changesData.provenance.changeSet &&
                        !changesData.provenance.execution && (
                          <p className="text-sm text-slate-500">
                            No provenance details recorded for this version.
                          </p>
                        )}
                    </section>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
