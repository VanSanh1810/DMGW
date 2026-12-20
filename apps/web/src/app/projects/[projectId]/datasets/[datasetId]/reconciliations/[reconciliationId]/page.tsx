'use client';

import {
  ReconciliationClassification,
  ReconciliationConflictStatus,
  ReconciliationStatus,
  type SourceScopeDto,
} from '@dmgw/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { reconciliationApi } from '@/lib/reconciliation-api';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

const IN_FLIGHT_STATUSES = new Set<ReconciliationStatus>([
  ReconciliationStatus.QUEUED,
  ReconciliationStatus.RUNNING,
]);

const CLASSIFICATION_OPTIONS: Array<'ALL' | ReconciliationClassification> = [
  'ALL',
  ReconciliationClassification.INSERT,
  ReconciliationClassification.UPDATE,
  ReconciliationClassification.DELETE_CANDIDATE,
  ReconciliationClassification.UNCHANGED,
  ReconciliationClassification.CONFLICT,
];

function formatSourceScope(scope: SourceScopeDto | null | undefined): string {
  if (!scope) return 'None';
  if (scope.mode === 'ENTIRE_DATASET') return 'Entire Dataset';
  return scope.conditions
    .map((c) => `${c.field} ${c.op} ${Array.isArray(c.value) ? c.value.join(', ') : String(c.value)}`)
    .join(' AND ');
}

function formatValue(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function statusBadgeClass(status: ReconciliationStatus): string {
  switch (status) {
    case ReconciliationStatus.COMPLETED:
      return 'bg-emerald-100 text-emerald-700';
    case ReconciliationStatus.FAILED:
    case ReconciliationStatus.SYSTEM_ERROR:
      return 'bg-red-100 text-red-700';
    default:
      return 'bg-indigo-100 text-indigo-700';
  }
}

function classificationBadgeClass(c: ReconciliationClassification): string {
  switch (c) {
    case ReconciliationClassification.INSERT:
      return 'bg-emerald-100 text-emerald-700';
    case ReconciliationClassification.UPDATE:
      return 'bg-sky-100 text-sky-700';
    case ReconciliationClassification.DELETE_CANDIDATE:
      return 'bg-amber-100 text-amber-800';
    case ReconciliationClassification.CONFLICT:
      return 'bg-red-100 text-red-700';
    default:
      return 'bg-slate-100 text-slate-700';
  }
}

export default function ReconciliationResultPage() {
  const { projectId, datasetId, reconciliationId } = useParams<{
    projectId: string;
    datasetId: string;
    reconciliationId: string;
  }>();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId } = useWorkspace();

  const [classificationFilter, setClassificationFilter] = useState<
    'ALL' | ReconciliationClassification
  >('ALL');
  const [searchBk, setSearchBk] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const recQuery = useQuery({
    queryKey: ['reconciliation', reconciliationId],
    queryFn: () => reconciliationApi.getReconciliation(reconciliationId),
    enabled: Boolean(me && reconciliationId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && IN_FLIGHT_STATUSES.has(status) ? 2500 : false;
    },
  });

  const rec = recQuery.data;
  const isInFlight = Boolean(rec && IN_FLIGHT_STATUSES.has(rec.status));
  const hasConflicts = Boolean(rec && (rec.totalConflictFieldCount > 0 || rec.conflictCount > 0));
  const conflictsHref = `/projects/${projectId}/datasets/${datasetId}/reconciliations/${reconciliationId}/conflicts`;

  const itemsQuery = useQuery({
    queryKey: [
      'reconciliation-items',
      reconciliationId,
      page,
      limit,
      classificationFilter,
      searchBk,
    ],
    queryFn: () =>
      reconciliationApi.queryItems(reconciliationId, {
        page,
        limit,
        classifications:
          classificationFilter === 'ALL' ? undefined : [classificationFilter],
        searchBusinessKey: searchBk.trim() || undefined,
      }),
    enabled: Boolean(
      me && rec && rec.status === ReconciliationStatus.COMPLETED && rec.hasDiffParquet,
    ),
  });

  const diffItems = itemsQuery.data?.data.items ?? [];
  const meta = itemsQuery.data?.meta;

  return (
    <AppShell
      title={`Reconciliation #${reconciliationId}`}
      subtitle="3-way reconciliation summary, auto-created Import Change Request, and field-level diff"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            {rec && (
              <Link
                href={`/projects/${projectId}/datasets/${datasetId}/imports/${rec.dataBatchId}`}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
              >
                &larr; Back to Batch #{rec.dataBatchId}
              </Link>
            )}
            <Link
              href={`/projects/${projectId}/datasets/${datasetId}/imports`}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
            >
              Dataset Imports
            </Link>
          </div>
          {isInFlight && rec && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">
              <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-600" />
              Reconciling ({rec.status})
            </span>
          )}
        </div>

        <ErrorAlert
          error={recQuery.error ?? itemsQuery.error}
          testId="reconciliation-detail-error"
        />

        {rec && (
          <>
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-900">
                    Reconciliation #{rec.id}
                  </h2>
                  <span
                    data-testid="reconciliation-status"
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(rec.status)}`}
                  >
                    {rec.status}
                  </span>
                </div>
                {hasConflicts && !rec.changeRequest && (
                  <Link
                    href={conflictsHref}
                    data-testid="open-conflicts-link"
                    className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700"
                  >
                    Resolve Conflicts ({rec.openConflictCount} open)
                  </Link>
                )}
              </div>

              <div className="mt-3 grid gap-x-6 gap-y-1 text-xs text-slate-600 sm:grid-cols-2 lg:grid-cols-4">
                <p>
                  Base Dataset Version:{' '}
                  <span className="font-medium text-slate-900">
                    {rec.baseDatasetVersionNumber != null
                      ? `v${rec.baseDatasetVersionNumber}`
                      : 'Initial Import (No Base Version)'}
                  </span>
                </p>
                <p>
                  Schema Version:{' '}
                  <span className="font-medium text-slate-900">
                    {rec.schemaVersionNumber != null
                      ? `v${rec.schemaVersionNumber}`
                      : `#${rec.schemaVersionId}`}
                  </span>
                </p>
                <p>
                  Import Mode:{' '}
                  <span className="font-mono font-medium text-slate-900">
                    {rec.importMode ?? '—'}
                  </span>
                </p>
                <p>
                  Source Scope:{' '}
                  <span className="font-medium text-slate-900">
                    {formatSourceScope(rec.sourceScope)}
                  </span>
                </p>
              </div>
            </section>

            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <p className="text-xs font-medium text-slate-500">Insert</p>
                <p
                  data-testid="summary-insert"
                  className="mt-1 text-2xl font-bold text-emerald-700"
                >
                  {rec.insertCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <p className="text-xs font-medium text-slate-500">Update</p>
                <p data-testid="summary-update" className="mt-1 text-2xl font-bold text-sky-700">
                  {rec.updateCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <p className="text-xs font-medium text-slate-500">Delete Candidate</p>
                <p
                  data-testid="summary-delete-candidate"
                  className="mt-1 text-2xl font-bold text-amber-700"
                >
                  {rec.deleteCandidateCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <p className="text-xs font-medium text-slate-500">Unchanged</p>
                <p
                  data-testid="summary-unchanged"
                  className="mt-1 text-2xl font-bold text-slate-700"
                >
                  {rec.unchangedCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
                <p className="text-xs font-medium text-slate-500">Conflict Records</p>
                <p data-testid="summary-conflict" className="mt-1 text-2xl font-bold text-red-700">
                  {rec.conflictCount}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {rec.openConflictCount} open / {rec.totalConflictFieldCount} total fields
                </p>
              </div>
            </section>

            {rec.status === ReconciliationStatus.COMPLETED && (
              <section
                data-testid="import-cr-card"
                className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
              >
                {rec.changeRequest ? (
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900">
                          Import Change Request #{rec.changeRequest.id}
                        </h3>
                        <span
                          data-testid="import-cr-status"
                          className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-700"
                        >
                          {rec.changeRequest.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">{rec.changeRequest.requestReason}</p>
                      {rec.openConflictCount > 0 && (
                        <p className="text-xs font-medium text-red-700">
                          {rec.openConflictCount} open conflict field
                          {rec.openConflictCount === 1 ? '' : 's'} must be resolved before this
                          Change Request can be submitted.
                        </p>
                      )}
                      {rec.deleteCandidateCount > 0 && (
                        <p className="text-xs text-amber-800">
                          Includes {rec.deleteCandidateCount} delete candidate
                          {rec.deleteCandidateCount === 1 ? '' : 's'} requiring review.
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/projects/${projectId}/datasets/${datasetId}/change-requests/${rec.changeRequest.id}`}
                        data-testid="open-import-cr-link"
                        className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        Open Change Request #{rec.changeRequest.id}
                      </Link>
                      {hasConflicts && (
                        <Link
                          href={conflictsHref}
                          data-testid="open-conflicts-link"
                          className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700"
                        >
                          Resolve Conflicts ({rec.openConflictCount} open)
                        </Link>
                      )}
                    </div>
                  </div>
                ) : rec.noChange ? (
                  <p
                    data-testid="reconciliation-no-change"
                    className="text-sm font-medium text-slate-700"
                  >
                    No business changes detected (100% UNCHANGED) — no Change Request was created.
                  </p>
                ) : (
                  <p className="text-xs text-slate-500">No linked Change Request.</p>
                )}
              </section>
            )}

            <section
              data-testid="diff-items-section"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
            >
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">Field-Level Diff</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter by classification"
                    data-testid="diff-filter-classification"
                    value={classificationFilter}
                    onChange={(e) => {
                      setClassificationFilter(
                        e.target.value as 'ALL' | ReconciliationClassification,
                      );
                      setPage(1);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    {CLASSIFICATION_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt === 'ALL' ? 'All Classifications' : opt}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    data-testid="diff-search-bk"
                    value={searchBk}
                    onChange={(e) => {
                      setSearchBk(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search Business Key..."
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400"
                  />
                  <select
                    aria-label="Page size"
                    value={limit}
                    onChange={(e) => {
                      setLimit(Number(e.target.value));
                      setPage(1);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    {[20, 50, 100, 200].map((size) => (
                      <option key={size} value={size}>
                        {size} / page
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table
                  data-testid="diff-items-table"
                  className="w-full border-collapse text-left text-xs"
                >
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Business Key</th>
                      <th className="py-2 pr-3 font-semibold">Classification</th>
                      <th className="py-2 pr-3 font-semibold">Change Source</th>
                      <th className="py-2 font-semibold">Field-Level Diff</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rec.status !== ReconciliationStatus.COMPLETED ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-500">
                          {isInFlight
                            ? 'Waiting for reconciliation to complete...'
                            : `Diff unavailable (status: ${rec.status}).`}
                        </td>
                      </tr>
                    ) : !rec.hasDiffParquet ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-500">
                          No Diff Parquet artifact generated for this reconciliation.
                        </td>
                      </tr>
                    ) : itemsQuery.isLoading ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-500">
                          Loading diff items...
                        </td>
                      </tr>
                    ) : diffItems.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-500">
                          No matching records found.
                        </td>
                      </tr>
                    ) : (
                      diffItems.map((item) => {
                        const fallbackRecord = item.newValues ?? item.oldValues;
                        return (
                          <tr key={item.businessKeyHash} className="align-top hover:bg-slate-50">
                            <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">
                              {item.businessKeyDisplay}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${classificationBadgeClass(item.classification)}`}
                              >
                                {item.classification}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-700">
                              {item.changeSource}
                            </td>
                            <td className="py-2.5">
                              {item.fieldDiffs.length > 0 ? (
                                <ul className="space-y-1">
                                  {item.fieldDiffs.map((fd) => (
                                    <li
                                      key={fd.fieldName}
                                      className="flex flex-wrap items-center gap-1.5 text-[11px]"
                                    >
                                      <span className="font-mono font-semibold text-slate-800">
                                        {fd.fieldName}:
                                      </span>
                                      <span className="font-mono text-slate-600">
                                        {formatValue(fd.currentValue)}
                                      </span>
                                      <span className="text-slate-400">&rarr;</span>
                                      <span className="font-mono font-medium text-slate-900">
                                        {formatValue(fd.incomingValue)}
                                      </span>
                                      {fd.existingProposedValue !== undefined &&
                                        fd.existingProposedValue !== null && (
                                          <span className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-amber-800">
                                            Existing Proposed:{' '}
                                            {formatValue(fd.existingProposedValue)}
                                          </span>
                                        )}
                                      {fd.conflictStatus === ReconciliationConflictStatus.OPEN && (
                                        <span className="rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-700">
                                          OPEN
                                        </span>
                                      )}
                                      {fd.conflictStatus ===
                                        ReconciliationConflictStatus.RESOLVED && (
                                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-700">
                                          RESOLVED: {formatValue(fd.resolutionValue)}
                                        </span>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              ) : fallbackRecord ? (
                                <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-slate-600">
                                  {Object.entries(fallbackRecord).map(([k, v]) => (
                                    <span key={k}>
                                      <span className="font-semibold text-slate-800">{k}:</span>{' '}
                                      {formatValue(v)}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {meta && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
                  <span>
                    Page {meta.page} of {Math.max(meta.totalPages, 1)} ({meta.total} total)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={page >= meta.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                      className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
