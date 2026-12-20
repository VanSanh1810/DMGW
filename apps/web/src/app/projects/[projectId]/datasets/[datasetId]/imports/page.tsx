'use client';

import {
  type DataBatchDto,
  DataBatchStatus,
  DataSourceStatus,
  ImportMode,
  Permission,
  type SourceScopeDto,
  type SourceScopeFilterConditionDto,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useRef, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { datasetApi } from '@/lib/dataset-api';
import { intakeApi } from '@/lib/intake-api';
import { hasProjectPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

type ScopeModeOption = 'NONE' | 'ENTIRE_DATASET' | 'FILTER';

interface FilterRowDraft {
  field: string;
  op: 'EQ' | 'IN';
  value: string;
}

const NON_TERMINAL_STATUSES = new Set<DataBatchStatus>([
  DataBatchStatus.UPLOADED,
  DataBatchStatus.PROFILING,
  DataBatchStatus.VALIDATING,
]);

function formatBytes(raw: string | number): string {
  const bytes = typeof raw === 'string' ? Number(raw) : raw;
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function statusBadgeClass(status: DataBatchStatus): string {
  switch (status) {
    case DataBatchStatus.VALID:
      return 'bg-emerald-100 text-emerald-700';
    case DataBatchStatus.INVALID:
      return 'bg-amber-100 text-amber-800';
    case DataBatchStatus.FAILED:
      return 'bg-red-100 text-red-700';
    default:
      return 'bg-indigo-100 text-indigo-700';
  }
}

export default function DatasetImportsPage() {
  const { projectId, datasetId } = useParams<{ projectId: string; datasetId: string }>();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId, projects } = useWorkspace();

  const project = projects.find((p) => p.id === projectId);
  const canUpload = hasProjectPermission(
    me,
    projectId,
    Permission.INTAKE_UPLOAD,
    project?.organizationId,
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dataSourceId, setDataSourceId] = useState('');
  const [importMode, setImportMode] = useState<ImportMode>(ImportMode.FULL_IMPORT);
  const [scopeMode, setScopeMode] = useState<ScopeModeOption>('NONE');
  const [filterRows, setFilterRows] = useState<FilterRowDraft[]>([
    { field: '', op: 'EQ', value: '' },
  ]);

  const [statusFilter, setStatusFilter] = useState<string>('');
  const [modeFilter, setModeFilter] = useState<string>('');
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState<unknown>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const datasetQuery = useQuery({
    queryKey: ['dataset', datasetId],
    queryFn: () => datasetApi.getDataset(datasetId),
    enabled: Boolean(me && datasetId),
  });

  const activeSchemaId = datasetQuery.data?.activeSchemaVersionId ?? null;

  const activeSchemaQuery = useQuery({
    queryKey: ['dataset-schema', datasetId, activeSchemaId],
    queryFn: () => datasetApi.getSchema(datasetId, activeSchemaId!),
    enabled: Boolean(me && datasetId && activeSchemaId),
  });

  const dataSourcesQuery = useQuery({
    queryKey: ['data-sources', projectId, 'ACTIVE'],
    queryFn: () =>
      datasetApi.listDataSources({
        projectId,
        status: DataSourceStatus.ACTIVE,
        limit: 100,
      }),
    enabled: Boolean(me && projectId),
  });

  const importsQuery = useQuery({
    queryKey: ['imports', datasetId, page, statusFilter, modeFilter],
    queryFn: () =>
      intakeApi.listImports(datasetId, {
        page,
        limit: 20,
        status: (statusFilter || undefined) as DataBatchStatus | undefined,
        importMode: (modeFilter || undefined) as ImportMode | undefined,
      }),
    enabled: Boolean(me && datasetId),
    refetchInterval: (query) => {
      const rows = query.state.data?.data ?? [];
      return rows.some((b) => NON_TERMINAL_STATUSES.has(b.status)) ? 2500 : false;
    },
  });

  const schemaFields = activeSchemaQuery.data?.fieldsDefinition ?? [];
  const activeDataSources = dataSourcesQuery.data?.data ?? [];
  const batches: DataBatchDto[] = importsQuery.data?.data ?? [];
  const meta = importsQuery.data?.meta;
  const isPolling = batches.some((b) => NON_TERMINAL_STATUSES.has(b.status));

  useEffect(() => {
    const firstSource = activeDataSources[0];
    if (!dataSourceId && firstSource) {
      setDataSourceId(firstSource.id);
    }
  }, [dataSourceId, activeDataSources]);

  useEffect(() => {
    const firstField = schemaFields[0];
    if (firstField) {
      setFilterRows((prev) =>
        prev.map((row) => (row.field ? row : { ...row, field: firstField.name })),
      );
    }
  }, [schemaFields]);

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!selectedFile) {
        throw new Error('Please choose a .csv or .xlsx file to upload.');
      }

      let sourceScope: SourceScopeDto | null = null;
      if (importMode === ImportMode.FULL_IMPORT) {
        if (scopeMode === 'ENTIRE_DATASET') {
          sourceScope = { mode: 'ENTIRE_DATASET' };
        } else if (scopeMode === 'FILTER') {
          const conditions: SourceScopeFilterConditionDto[] = filterRows
            .filter((r) => r.field && r.value.trim() !== '')
            .map((r) => ({
              field: r.field,
              op: r.op,
              value:
                r.op === 'IN'
                  ? r.value
                      .split(',')
                      .map((v) => v.trim())
                      .filter(Boolean)
                  : r.value.trim(),
            }));
          sourceScope = { mode: 'FILTER', conditions };
        }
      }

      return intakeApi.uploadImport(datasetId, {
        file: selectedFile,
        dataSourceId,
        importMode,
        sourceScope,
      });
    },
    onSuccess: async () => {
      setActionError(null);
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setPage(1);
      await queryClient.invalidateQueries({ queryKey: ['imports', datasetId] });
    },
    onError: (err) => setActionError(err),
  });

  const downloadMutation = useMutation({
    mutationFn: (batchId: string) => intakeApi.downloadErrorReport(batchId),
    onSuccess: () => setActionError(null),
    onError: (err) => setActionError(err),
  });

  const dataset = datasetQuery.data;

  return (
    <AppShell
      title={dataset ? `Data Intake — ${dataset.name}` : 'Data Intake & Imports'}
      subtitle="Upload CSV or XLSX batches, monitor automated profiling, and inspect validation runs"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/projects/${projectId}/datasets/${datasetId}`}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
          >
            &larr; Back to Dataset Detail
          </Link>
          {isPolling && (
            <span
              data-testid="imports-polling-badge"
              className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-600" />
              Live polling
            </span>
          )}
        </div>

        <ErrorAlert
          error={actionError ?? datasetQuery.error ?? importsQuery.error}
          testId="imports-error"
        />

        {canUpload && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-semibold text-slate-900">Upload Data Batch</h2>

            {dataset && !dataset.activeSchemaVersionId && (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
              >
                This dataset has no active schema version.{' '}
                <Link
                  href={`/projects/${projectId}/datasets/${datasetId}/schemas`}
                  className="font-semibold underline hover:text-amber-950"
                >
                  Activate a schema
                </Link>{' '}
                before uploading files.
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                uploadMutation.mutate();
              }}
              className="mt-4 space-y-4"
            >
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    File (.csv, .xlsx)
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.xlsx"
                    data-testid="import-file-input"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                    className="mt-1 block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">Data Source</label>
                  <select
                    required
                    data-testid="import-datasource-select"
                    value={dataSourceId}
                    onChange={(e) => setDataSourceId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                  >
                    <option value="">Select data source...</option>
                    {activeDataSources.map((ds) => (
                      <option key={ds.id} value={ds.id}>
                        {ds.name} ({ds.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">Import Mode</label>
                  <select
                    data-testid="import-mode-select"
                    value={importMode}
                    onChange={(e) => setImportMode(e.target.value as ImportMode)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                  >
                    <option value={ImportMode.FULL_IMPORT}>FULL_IMPORT</option>
                    <option value={ImportMode.DELTA_IMPORT}>DELTA_IMPORT</option>
                  </select>
                </div>
              </div>

              {importMode === ImportMode.FULL_IMPORT && (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <div className="max-w-xs">
                    <label className="block text-xs font-medium text-slate-700">
                      Source Scope
                    </label>
                    <select
                      data-testid="import-scope-mode-select"
                      value={scopeMode}
                      onChange={(e) => setScopeMode(e.target.value as ScopeModeOption)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800"
                    >
                      <option value="NONE">None</option>
                      <option value="ENTIRE_DATASET">ENTIRE_DATASET</option>
                      <option value="FILTER">FILTER</option>
                    </select>
                  </div>

                  {scopeMode === 'FILTER' && (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-slate-600">
                        Filter Conditions (comma-separated values for IN)
                      </p>
                      {filterRows.map((row, idx) => (
                        <div key={idx} className="flex flex-wrap items-center gap-2">
                          <select
                            value={row.field}
                            onChange={(e) =>
                              setFilterRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, field: e.target.value } : r)),
                              )
                            }
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                          >
                            {schemaFields.length === 0 && <option value="">No schema fields</option>}
                            {schemaFields.map((f) => (
                              <option key={f.name} value={f.name}>
                                {f.name}
                              </option>
                            ))}
                          </select>

                          <select
                            value={row.op}
                            onChange={(e) =>
                              setFilterRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, op: e.target.value as 'EQ' | 'IN' } : r,
                                ),
                              )
                            }
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                          >
                            <option value="EQ">EQ</option>
                            <option value="IN">IN</option>
                          </select>

                          <input
                            type="text"
                            value={row.value}
                            placeholder={row.op === 'IN' ? 'val1, val2' : 'value'}
                            onChange={(e) =>
                              setFilterRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)),
                              )
                            }
                            className="min-w-48 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                          />

                          {filterRows.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setFilterRows((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      ))}

                      <button
                        type="button"
                        onClick={() =>
                          setFilterRows((prev) => [
                            ...prev,
                            { field: schemaFields[0]?.name ?? '', op: 'EQ', value: '' },
                          ])
                        }
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        + Add Condition
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  data-testid="import-upload-submit"
                  disabled={
                    !dataset?.activeSchemaVersionId ||
                    !selectedFile ||
                    !dataSourceId ||
                    uploadMutation.isPending
                  }
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {uploadMutation.isPending ? 'Uploading...' : 'Upload & Queue Validation'}
                </button>
              </div>
            </form>
          </section>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">Batch History</h2>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="">All Statuses</option>
                {Object.values(DataBatchStatus).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by import mode"
                value={modeFilter}
                onChange={(e) => {
                  setModeFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                <option value="">All Modes</option>
                <option value={ImportMode.FULL_IMPORT}>FULL_IMPORT</option>
                <option value={ImportMode.DELTA_IMPORT}>DELTA_IMPORT</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table data-testid="imports-table" className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">ID</th>
                  <th className="py-2 pr-3 font-semibold">File</th>
                  <th className="py-2 pr-3 font-semibold">Data Source</th>
                  <th className="py-2 pr-3 font-semibold">Mode</th>
                  <th className="py-2 pr-3 font-semibold">Records</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Validation</th>
                  <th className="py-2 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      {importsQuery.isLoading ? 'Loading batches...' : 'No import batches found.'}
                    </td>
                  </tr>
                ) : (
                  batches.map((b) => {
                    const run = b.latestValidationRun;
                    const totalErrors = run?.errorSummary?.totalErrors ?? run?.errorCount ?? 0;
                    const totalWarnings = run?.errorSummary?.totalWarnings ?? 0;
                    return (
                      <tr key={b.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-3 font-mono text-slate-600">{b.id}</td>
                        <td className="py-3 pr-3">
                          <div className="font-medium text-slate-900">{b.originalFileName}</div>
                          <div className="text-[11px] text-slate-500">
                            {b.fileFormat} &middot; {formatBytes(b.fileSizeBytes)}
                          </div>
                        </td>
                        <td className="py-3 pr-3 text-slate-700">
                          {b.dataSourceName ?? b.dataSourceId}
                        </td>
                        <td className="py-3 pr-3 font-mono text-slate-700">{b.importMode}</td>
                        <td className="py-3 pr-3 text-slate-700">{b.recordCount ?? '—'}</td>
                        <td className="py-3 pr-3">
                          <span
                            data-testid={`batch-status-${b.id}`}
                            className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(b.status)}`}
                          >
                            {b.status}
                          </span>
                        </td>
                        <td className="py-3 pr-3 text-slate-700">
                          {run ? `${totalErrors} errors / ${totalWarnings} warnings` : '—'}
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <Link
                              href={`/projects/${projectId}/datasets/${datasetId}/imports/${b.id}`}
                              data-testid={`view-batch-${b.id}`}
                              className="rounded-lg border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
                            >
                              Inspect
                            </Link>
                            {b.status === DataBatchStatus.INVALID && run?.hasErrorReport && (
                              <button
                                type="button"
                                data-testid={`download-error-report-${b.id}`}
                                disabled={downloadMutation.isPending}
                                onClick={() => downloadMutation.mutate(b.id)}
                                className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                              >
                                Error CSV
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {meta && meta.totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-3 text-xs text-slate-600">
              <span>
                Page {meta.page} of {meta.totalPages} ({meta.total} total)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={meta.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-slate-300 px-3 py-1 disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={meta.page >= meta.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="rounded-lg border border-slate-300 px-3 py-1 disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
