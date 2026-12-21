'use client';

import {
  DatasetVersionStatus,
  DeliveryStatus,
  ExportFormat,
  Permission,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { datasetApi } from '@/lib/dataset-api';
import { hasProjectPermission } from '@/lib/rbac';
import { versioningApi } from '@/lib/versioning-api';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function formatFileSize(bytesRaw: string | number | null | undefined): string {
  if (bytesRaw === null || bytesRaw === undefined) return '—';
  const bytes = Number(bytesRaw);
  if (Number.isNaN(bytes) || bytes < 0) return String(bytesRaw);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function deliveryStatusBadgeClass(status: DeliveryStatus): string {
  switch (status) {
    case DeliveryStatus.COMPLETED:
      return 'bg-emerald-100 text-emerald-700';
    case DeliveryStatus.FAILED:
      return 'bg-red-100 text-red-700';
    case DeliveryStatus.RUNNING:
      return 'bg-indigo-100 text-indigo-700';
    case DeliveryStatus.QUEUED:
    default:
      return 'bg-amber-100 text-amber-800';
  }
}

function DatasetExportsContent() {
  const { projectId, datasetId } = useParams<{ projectId: string; datasetId: string }>();
  const searchParams = useSearchParams();
  const queryVersionId = searchParams.get('versionId');
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId, projects } = useWorkspace();

  const project = projects.find((p) => p.id === projectId);
  const canReadExports = hasProjectPermission(
    me,
    projectId,
    Permission.EXPORT_READ,
    project?.organizationId,
  );
  const canCreateExport = hasProjectPermission(
    me,
    projectId,
    Permission.EXPORT_CREATE,
    project?.organizationId,
  );

  // Create export form state
  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [exportFormat, setExportFormat] = useState<ExportFormat>(ExportFormat.XLSX);
  const [reason, setReason] = useState<string>('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  // History filter & pagination state
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [formatFilter, setFormatFilter] = useState<string>('ALL');
  const [page, setPage] = useState<number>(1);
  const limit = 20;

  // Delivery metadata inspector & download state
  const [selectedDeliveryId, setSelectedDeliveryId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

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

  const versionsQuery = useQuery({
    queryKey: ['dataset-versions-for-export', datasetId],
    queryFn: () => versioningApi.listVersions(datasetId, { page: 1, limit: 100 }),
    enabled: Boolean(me && datasetId && canCreateExport),
  });

  const exportableVersions = useMemo(
    () =>
      (versionsQuery.data?.data ?? []).filter(
        (v) =>
          v.status === DatasetVersionStatus.PUBLISHED ||
          v.status === DatasetVersionStatus.SUPERSEDED,
      ),
    [versionsQuery.data],
  );

  useEffect(() => {
    if (exportableVersions.length === 0) return;
    if (selectedVersionId && exportableVersions.some((v) => v.id === selectedVersionId)) {
      return;
    }
    const fromQuery = queryVersionId
      ? exportableVersions.find((v) => v.id === queryVersionId)
      : undefined;
    if (fromQuery) {
      setSelectedVersionId(fromQuery.id);
      return;
    }
    const published = exportableVersions.find((v) => v.status === DatasetVersionStatus.PUBLISHED);
    setSelectedVersionId((published ?? exportableVersions[0])!.id);
  }, [exportableVersions, queryVersionId, selectedVersionId]);

  const selectedVersion = useMemo(
    () => exportableVersions.find((v) => v.id === selectedVersionId) ?? null,
    [exportableVersions, selectedVersionId],
  );

  const exportsQuery = useQuery({
    queryKey: ['dataset-exports', datasetId, statusFilter, formatFilter, page],
    queryFn: () =>
      versioningApi.listExports(datasetId, {
        status: statusFilter === 'ALL' ? undefined : (statusFilter as DeliveryStatus),
        exportFormat: formatFilter === 'ALL' ? undefined : (formatFilter as ExportFormat),
        page,
        limit,
      }),
    enabled: Boolean(me && datasetId && canReadExports),
    refetchInterval: (query) => {
      const rows = query.state.data?.data ?? [];
      return rows.some(
        (d) => d.status === DeliveryStatus.QUEUED || d.status === DeliveryStatus.RUNNING,
      )
        ? 2500
        : false;
    },
  });

  const deliveryDetailQuery = useQuery({
    queryKey: ['delivery-detail', selectedDeliveryId],
    queryFn: () => versioningApi.getDelivery(selectedDeliveryId!),
    enabled: Boolean(me && canReadExports && selectedDeliveryId),
  });

  const createExportMutation = useMutation({
    mutationFn: () =>
      versioningApi.createExport(datasetId, {
        datasetVersionId: selectedVersionId,
        exportFormat,
        reason: reason.trim() || null,
      }),
    onSuccess: async (res) => {
      setActionError(null);
      setReason('');
      setFeedback(`Export delivery #${res.delivery.id} queued (${res.delivery.exportFormat}).`);
      await queryClient.invalidateQueries({ queryKey: ['dataset-exports', datasetId] });
    },
    onError: (err) => {
      setFeedback(null);
      setActionError(err);
    },
  });

  async function handleDownload(deliveryId: string, artifactFileName: string) {
    setActionError(null);
    setDownloadingId(deliveryId);
    try {
      const { blob, fileName } = await versioningApi.downloadDelivery(deliveryId, artifactFileName);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      setActionError(err);
    } finally {
      setDownloadingId(null);
    }
  }

  const dataset = datasetQuery.data;
  const deliveries = exportsQuery.data?.data ?? [];
  const meta = exportsQuery.data?.meta;
  const detail = deliveryDetailQuery.data;
  const detailArtifact = detail?.artifacts[0] ?? null;

  return (
    <AppShell
      title={dataset ? `Export & Delivery — ${dataset.name}` : 'Export & Delivery'}
      subtitle="Generate audited XLSX/CSV deliveries from published dataset versions and verify checksums"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <Link
              href={`/projects/${projectId}/datasets/${datasetId}`}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
            >
              &larr; Back to Dataset
            </Link>
            <Link
              href={`/projects/${projectId}/datasets/${datasetId}/versions`}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
            >
              Version History
            </Link>
          </div>
        </div>

        <ErrorAlert
          error={actionError ?? datasetQuery.error ?? versionsQuery.error ?? exportsQuery.error ?? deliveryDetailQuery.error}
          testId="exports-error"
        />

        {me && !canReadExports && !canCreateExport ? (
          <section
            data-testid="exports-permission-notice"
            className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900"
          >
            You do not have permission to view or create exports for this project. Contact a project
            administrator to request <span className="font-mono">export:read</span> or{' '}
            <span className="font-mono">export:create</span> access.
          </section>
        ) : (
          <>
            {canCreateExport && (
              <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
                <h2 className="text-base font-semibold text-slate-900">Create Export Delivery</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Exports are generated asynchronously from immutable published or superseded
                  dataset snapshots.
                </p>

                <form
                  data-testid="create-export-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!selectedVersionId) return;
                    createExportMutation.mutate();
                  }}
                  className="mt-4 space-y-4"
                >
                  <div className="grid gap-4 md:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Dataset Version
                      </label>
                      <select
                        data-testid="export-version-select"
                        value={selectedVersionId}
                        onChange={(e) => setSelectedVersionId(e.target.value)}
                        disabled={versionsQuery.isLoading || exportableVersions.length === 0}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                      >
                        {exportableVersions.length === 0 ? (
                          <option value="">No exportable versions available</option>
                        ) : (
                          exportableVersions.map((v) => (
                            <option key={v.id} value={v.id}>
                              v{v.versionNumber} — {v.status} ({v.recordCount} rows)
                              {v.isOutdated ? ' [OUTDATED]' : ''}
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Export Format
                      </label>
                      <select
                        data-testid="export-format-select"
                        value={exportFormat}
                        onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value={ExportFormat.XLSX}>
                          Excel (.xlsx) + _Delivery_Metadata sheet
                        </option>
                        <option value={ExportFormat.CSV}>CSV (UTF-8 BOM)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Reason (Optional)
                      </label>
                      <input
                        type="text"
                        maxLength={500}
                        data-testid="export-reason-input"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="e.g. Monthly regulatory submission"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  {selectedVersion?.isOutdated && (
                    <div
                      role="alert"
                      data-testid="export-outdated-warning"
                      className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
                    >
                      <strong>Warning:</strong> Dataset version v{selectedVersion.versionNumber} is
                      marked <strong>OUTDATED</strong> because an upstream dependency has changed.
                      Exporting will still proceed with this immutable snapshot.
                    </div>
                  )}

                  {feedback && (
                    <div
                      data-testid="export-create-feedback"
                      className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-800"
                    >
                      {feedback}
                    </div>
                  )}

                  <div>
                    <button
                      type="submit"
                      data-testid="create-export-submit"
                      disabled={createExportMutation.isPending || !selectedVersionId}
                      className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {createExportMutation.isPending ? 'Queuing Export...' : 'Create Export'}
                    </button>
                  </div>
                </form>
              </section>
            )}

            {canReadExports && (
              <>
                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                  <div className="flex flex-wrap items-end gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Status</label>
                      <select
                        data-testid="exports-filter-status"
                        value={statusFilter}
                        onChange={(e) => {
                          setStatusFilter(e.target.value);
                          setPage(1);
                        }}
                        className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                      >
                        <option value="ALL">All Statuses</option>
                        <option value={DeliveryStatus.QUEUED}>QUEUED</option>
                        <option value={DeliveryStatus.RUNNING}>RUNNING</option>
                        <option value={DeliveryStatus.COMPLETED}>COMPLETED</option>
                        <option value={DeliveryStatus.FAILED}>FAILED</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700">Format</label>
                      <select
                        data-testid="exports-filter-format"
                        value={formatFilter}
                        onChange={(e) => {
                          setFormatFilter(e.target.value);
                          setPage(1);
                        }}
                        className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                      >
                        <option value="ALL">All Formats</option>
                        <option value={ExportFormat.XLSX}>XLSX</option>
                        <option value={ExportFormat.CSV}>CSV</option>
                      </select>
                    </div>
                  </div>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm" data-testid="exports-table">
                      <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <tr>
                          <th className="py-2 pr-4">Delivery</th>
                          <th className="py-2 pr-4">Version</th>
                          <th className="py-2 pr-4">Format</th>
                          <th className="py-2 pr-4">Status</th>
                          <th className="py-2 pr-4">Artifact</th>
                          <th className="py-2 pr-4">Exported By</th>
                          <th className="py-2 pr-4">Timestamps</th>
                          <th className="py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {deliveries.map((d) => {
                          const artifact = d.artifacts[0] ?? null;
                          const canDownload =
                            d.status === DeliveryStatus.COMPLETED && Boolean(artifact);
                          const isSelected = selectedDeliveryId === d.id;

                          return (
                            <tr key={d.id} data-testid={`delivery-row-${d.id}`}>
                              <td className="py-3 pr-4 font-mono text-xs font-semibold text-slate-900">
                                #{d.id}
                              </td>
                              <td className="py-3 pr-4">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Link
                                    href={`/projects/${projectId}/datasets/${datasetId}/versions/${d.datasetVersionId}`}
                                    data-testid={`delivery-version-link-${d.id}`}
                                    className="font-mono text-xs font-semibold text-indigo-600 hover:underline"
                                  >
                                    v{d.versionNumber ?? '?'}
                                  </Link>
                                  {d.isOutdated && (
                                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                                      OUTDATED
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 pr-4 font-mono text-xs text-slate-700">
                                {d.exportFormat}
                              </td>
                              <td className="py-3 pr-4">
                                <span
                                  data-testid={`delivery-status-${d.id}`}
                                  title={d.errorSummary ?? undefined}
                                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${deliveryStatusBadgeClass(d.status)}`}
                                >
                                  {d.status}
                                </span>
                                {d.status === DeliveryStatus.FAILED && d.errorSummary && (
                                  <p className="mt-1 max-w-xs truncate text-[11px] text-red-700" title={d.errorSummary}>
                                    {d.errorSummary}
                                  </p>
                                )}
                              </td>
                              <td className="py-3 pr-4 text-xs">
                                {artifact ? (
                                  <div className="space-y-0.5">
                                    <p className="font-mono text-slate-900">{artifact.fileName}</p>
                                    <p className="text-[11px] text-slate-500">
                                      {artifact.recordCount.toLocaleString()} rows &bull;{' '}
                                      {formatFileSize(artifact.fileSizeBytes)}
                                    </p>
                                    <p
                                      title={artifact.fileChecksum}
                                      className="font-mono text-[11px] text-slate-500"
                                    >
                                      sha256: {artifact.fileChecksum.slice(0, 12)}&hellip;
                                    </p>
                                  </div>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-3 pr-4 text-xs text-slate-700">
                                {d.exportedByName ?? d.exportedBy}
                              </td>
                              <td className="py-3 pr-4 text-xs text-slate-500">
                                <p>Queued: {formatDateTime(d.exportedAt)}</p>
                                {d.completedAt && <p>Done: {formatDateTime(d.completedAt)}</p>}
                              </td>
                              <td className="py-3">
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    data-testid={`inspect-delivery-${d.id}`}
                                    onClick={() =>
                                      setSelectedDeliveryId((cur) => (cur === d.id ? null : d.id))
                                    }
                                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                                      isSelected
                                        ? 'border-indigo-400 bg-indigo-50 text-indigo-700'
                                        : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                                    }`}
                                  >
                                    Metadata
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`download-delivery-${d.id}`}
                                    disabled={!canDownload || downloadingId === d.id}
                                    onClick={() => {
                                      if (artifact) {
                                        void handleDownload(d.id, artifact.fileName);
                                      }
                                    }}
                                    className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
                                  >
                                    {downloadingId === d.id ? 'Downloading...' : 'Download'}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}

                        {!exportsQuery.isLoading && deliveries.length === 0 && (
                          <tr>
                            <td colSpan={8} className="py-8 text-center text-sm text-slate-500">
                              No export deliveries match the selected filters.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {meta && (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs text-slate-600">
                      <span>
                        Page {meta.page} of {Math.max(meta.totalPages, 1)} ({meta.total} total)
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={meta.page <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={meta.page >= meta.totalPages}
                          onClick={() => setPage((p) => p + 1)}
                          className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </section>

                {selectedDeliveryId && (
                  <section
                    data-testid="delivery-detail-panel"
                    className="rounded-xl border border-indigo-200 bg-white p-6 shadow-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h2 className="text-base font-semibold text-slate-900">
                        Delivery Metadata — #{selectedDeliveryId}
                      </h2>
                      <div className="flex items-center gap-3">
                        {detail && (
                          <Link
                            href={`/projects/${projectId}/datasets/${datasetId}/versions/${detail.datasetVersionId}`}
                            className="text-xs font-medium text-indigo-600 hover:underline"
                          >
                            Open Source Version v{detail.versionNumber ?? '?'}
                          </Link>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedDeliveryId(null)}
                          className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
                        >
                          Close
                        </button>
                      </div>
                    </div>

                    {deliveryDetailQuery.isLoading ? (
                      <p className="mt-4 text-sm text-slate-500">Loading delivery metadata...</p>
                    ) : detail ? (
                      <dl className="mt-4 grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
                        <div>
                          <dt className="text-slate-500">Delivery ID</dt>
                          <dd className="mt-0.5 font-mono font-semibold text-slate-900">
                            {detail.id}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Dataset ID</dt>
                          <dd className="mt-0.5 font-mono text-slate-900">{detail.datasetId}</dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Dataset Version ID</dt>
                          <dd className="mt-0.5 font-mono text-slate-900">
                            {detail.datasetVersionId}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Export Format</dt>
                          <dd className="mt-0.5 font-mono text-slate-900">{detail.exportFormat}</dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Exported By</dt>
                          <dd className="mt-0.5 text-slate-900">
                            {detail.exportedByName
                              ? `${detail.exportedByName} (#${detail.exportedBy})`
                              : detail.exportedBy}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Exported At</dt>
                          <dd className="mt-0.5 font-mono text-slate-900">{detail.exportedAt}</dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">File Name</dt>
                          <dd className="mt-0.5 break-all font-mono text-slate-900">
                            {detailArtifact?.fileName ?? '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Record Count</dt>
                          <dd className="mt-0.5 font-mono text-slate-900">
                            {detailArtifact ? detailArtifact.recordCount.toLocaleString() : '—'}
                          </dd>
                        </div>
                        <div className="sm:col-span-2 lg:col-span-3">
                          <dt className="text-slate-500">File Checksum (SHA-256)</dt>
                          <dd className="mt-0.5 break-all font-mono text-slate-900">
                            {detailArtifact?.fileChecksum ?? '—'}
                          </dd>
                        </div>
                      </dl>
                    ) : null}
                  </section>
                )}
              </>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function DatasetExportsPage() {
  return (
    <Suspense
      fallback={
        <AppShell
          title="Export & Delivery"
          subtitle="Generate audited XLSX/CSV deliveries from published dataset versions and verify checksums"
        >
          <p className="text-sm text-slate-500">Loading export workspace...</p>
        </AppShell>
      }
    >
      <DatasetExportsContent />
    </Suspense>
  );
}
