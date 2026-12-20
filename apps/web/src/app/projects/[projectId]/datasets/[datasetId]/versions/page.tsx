'use client';

import { DatasetVersionOperationType, DatasetVersionStatus } from '@dmgw/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { datasetApi } from '@/lib/dataset-api';
import { versioningApi } from '@/lib/versioning-api';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function DatasetVersionsPage() {
  const { projectId, datasetId } = useParams<{ projectId: string; datasetId: string }>();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId } = useWorkspace();

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [operationFilter, setOperationFilter] = useState<string>('ALL');
  const [outdatedFilter, setOutdatedFilter] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const limit = 20;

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
    queryKey: ['dataset-versions', datasetId, statusFilter, operationFilter, outdatedFilter, page],
    queryFn: () =>
      versioningApi.listVersions(datasetId, {
        status: statusFilter === 'ALL' ? undefined : (statusFilter as DatasetVersionStatus),
        operationType:
          operationFilter === 'ALL'
            ? undefined
            : (operationFilter as DatasetVersionOperationType),
        isOutdated:
          outdatedFilter === 'ALL' ? undefined : outdatedFilter === 'true',
        page,
        limit,
      }),
    enabled: Boolean(me && datasetId),
  });

  async function handleCopyHash(id: string, hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      // ignore clipboard error in restricted environments
    }
  }

  const dataset = datasetQuery.data;
  const versions = versionsQuery.data?.data ?? [];
  const meta = versionsQuery.data?.meta;

  return (
    <AppShell
      title={dataset ? `Version History — ${dataset.name}` : 'Version History'}
      subtitle="Immutable published dataset versions, freshness state, content hashes, and provenance"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/projects/${projectId}/datasets/${datasetId}`}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
          >
            &larr; Back to Dataset
          </Link>
        </div>

        <ErrorAlert error={versionsQuery.error ?? datasetQuery.error} testId="versions-error" />

        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700">Status</label>
              <select
                data-testid="versions-filter-status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="ALL">All Statuses</option>
                <option value={DatasetVersionStatus.PUBLISHED}>PUBLISHED</option>
                <option value={DatasetVersionStatus.SUPERSEDED}>SUPERSEDED</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Operation Type</label>
              <select
                data-testid="versions-filter-operation"
                value={operationFilter}
                onChange={(e) => {
                  setOperationFilter(e.target.value);
                  setPage(1);
                }}
                className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="ALL">All Operations</option>
                <option value={DatasetVersionOperationType.CR_APPLY}>CR_APPLY</option>
                <option value={DatasetVersionOperationType.CS_APPLY}>CS_APPLY</option>
                <option value={DatasetVersionOperationType.TRANSFORMATION_PUBLISH}>
                  TRANSFORMATION_PUBLISH
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Freshness</label>
              <select
                data-testid="versions-filter-outdated"
                value={outdatedFilter}
                onChange={(e) => {
                  setOutdatedFilter(e.target.value);
                  setPage(1);
                }}
                className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="ALL">All</option>
                <option value="false">Fresh Only</option>
                <option value="true">Outdated Only</option>
              </select>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="versions-table">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Version</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Freshness</th>
                  <th className="py-2 pr-4">Operation</th>
                  <th className="py-2 pr-4">Records</th>
                  <th className="py-2 pr-4">Content Hash</th>
                  <th className="py-2 pr-4">Provenance</th>
                  <th className="py-2 pr-4">Created By</th>
                  <th className="py-2">Created At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {versions.map((v) => (
                  <tr key={v.id} data-testid={`version-row-${v.id}`}>
                    <td className="py-3 pr-4">
                      <Link
                        href={`/projects/${projectId}/datasets/${datasetId}/versions/${v.id}`}
                        data-testid={`version-link-${v.id}`}
                        className="font-mono font-semibold text-indigo-600 hover:underline"
                      >
                        v{v.versionNumber}
                      </Link>
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                          v.status === DatasetVersionStatus.PUBLISHED
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {v.status}
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      {v.isOutdated ? (
                        <div>
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                            OUTDATED
                          </span>
                          {v.outdatedAt && (
                            <p className="mt-0.5 text-[11px] text-amber-700">
                              {formatDateTime(v.outdatedAt)}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                          Fresh
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-700">
                      {v.operationType}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-900">
                      {v.recordCount.toLocaleString()}
                    </td>
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-1.5">
                        <span
                          title={v.contentHash}
                          className="font-mono text-xs text-slate-600"
                        >
                          {v.contentHash.slice(0, 12)}&hellip;
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyHash(v.id, v.contentHash)}
                          className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-600 hover:bg-slate-50"
                        >
                          {copiedId === v.id ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-xs">
                      {v.sourceChangeRequestId ? (
                        <Link
                          href={`/projects/${projectId}/datasets/${datasetId}/change-requests/${v.sourceChangeRequestId}`}
                          className="font-mono text-indigo-600 hover:underline"
                        >
                          CR #{v.sourceChangeRequestId}
                        </Link>
                      ) : v.sourceChangeSetId ? (
                        <Link
                          href={`/projects/${projectId}/datasets/${datasetId}/change-sets/${v.sourceChangeSetId}`}
                          className="font-mono text-indigo-600 hover:underline"
                        >
                          CS #{v.sourceChangeSetId}
                        </Link>
                      ) : v.sourceExecutionId ? (
                        <span className="font-mono text-slate-700">
                          Exec #{v.sourceExecutionId}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-700">
                      {v.createdByName ?? `#${v.createdBy}`}
                    </td>
                    <td className="py-3 text-xs text-slate-500">
                      {formatDateTime(v.createdAt)}
                    </td>
                  </tr>
                ))}

                {!versionsQuery.isLoading && versions.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-sm text-slate-500">
                      No dataset versions match the selected filters.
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
      </div>
    </AppShell>
  );
}
