'use client';

import { AuditActorType, type AuditEventDto, type AuditEventListQueryDto } from '@dmgw/shared';
import { useQuery } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import React, { Suspense, useEffect, useState } from 'react';
import { ErrorAlert } from '@/components/app-shell';
import { auditApi } from '@/lib/audit-api';
import { useAuth } from '@/providers/app-providers';

interface AuditHistoryViewProps {
  mode: 'SYSTEM' | 'PROJECT';
  projectId?: string;
}

interface FilterState {
  action: string;
  resourceType: string;
  resourceId: string;
  actorType: string;
  systemActorName: string;
  correlationId: string;
  from: string;
  to: string;
  organizationId: string;
  projectId: string;
  page: number;
}

function readFiltersFromParams(sp: URLSearchParams): FilterState {
  const rawPage = Number(sp.get('page') ?? '1');
  return {
    action: sp.get('action') ?? '',
    resourceType: sp.get('resourceType') ?? '',
    resourceId: sp.get('resourceId') ?? '',
    actorType: sp.get('actorType') ?? 'ALL',
    systemActorName: sp.get('systemActorName') ?? '',
    correlationId: sp.get('correlationId') ?? '',
    from: sp.get('from') ?? '',
    to: sp.get('to') ?? '',
    organizationId: sp.get('organizationId') ?? '',
    projectId: sp.get('projectId') ?? '',
    page: Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1,
  };
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function formatJson(val: Record<string, unknown> | null | undefined): string {
  if (!val) return 'null';
  return JSON.stringify(val, null, 2);
}

function AuditHistoryInner({ mode, projectId }: AuditHistoryViewProps) {
  const { me } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const limit = 20;

  const active = readFiltersFromParams(searchParams);
  const [draft, setDraft] = useState<FilterState>(active);
  const [selectedEvent, setSelectedEvent] = useState<AuditEventDto | null>(null);

  const searchKey = searchParams.toString();
  useEffect(() => {
    setDraft(readFiltersFromParams(new URLSearchParams(searchKey)));
  }, [searchKey]);

  const queryParams: AuditEventListQueryDto = {
    page: active.page,
    limit,
    projectId: mode === 'PROJECT' ? projectId : active.projectId.trim() || undefined,
    organizationId: mode === 'SYSTEM' ? active.organizationId.trim() || undefined : undefined,
    action: active.action.trim() || undefined,
    resourceType: active.resourceType.trim() || undefined,
    resourceId: active.resourceId.trim() || undefined,
    actorType:
      active.actorType === 'ALL' ? undefined : (active.actorType as AuditActorType),
    systemActorName: active.systemActorName.trim() || undefined,
    correlationId: active.correlationId.trim() || undefined,
    from: active.from.trim() || undefined,
    to: active.to.trim() || undefined,
  };

  const listQuery = useQuery({
    queryKey: ['audit-events', mode, projectId ?? null, queryParams],
    queryFn: () => auditApi.listAuditEvents(queryParams),
    enabled: Boolean(me && (mode === 'SYSTEM' || projectId)),
  });

  const detailQuery = useQuery({
    queryKey: ['audit-event-detail', selectedEvent?.id],
    queryFn: () => auditApi.getAuditEvent(selectedEvent!.id),
    enabled: Boolean(me && selectedEvent?.id),
  });

  function pushFilters(next: FilterState) {
    const sp = new URLSearchParams();
    if (next.action.trim()) sp.set('action', next.action.trim());
    if (next.resourceType.trim()) sp.set('resourceType', next.resourceType.trim());
    if (next.resourceId.trim()) sp.set('resourceId', next.resourceId.trim());
    if (next.actorType && next.actorType !== 'ALL') sp.set('actorType', next.actorType);
    if (next.systemActorName.trim()) sp.set('systemActorName', next.systemActorName.trim());
    if (next.correlationId.trim()) sp.set('correlationId', next.correlationId.trim());
    if (next.from.trim()) sp.set('from', next.from.trim());
    if (next.to.trim()) sp.set('to', next.to.trim());
    if (mode === 'SYSTEM') {
      if (next.organizationId.trim()) sp.set('organizationId', next.organizationId.trim());
      if (next.projectId.trim()) sp.set('projectId', next.projectId.trim());
    }
    if (next.page > 1) sp.set('page', String(next.page));
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  }

  function handleApply(e: React.FormEvent) {
    e.preventDefault();
    pushFilters({ ...draft, page: 1 });
  }

  function handleReset() {
    const empty: FilterState = {
      action: '',
      resourceType: '',
      resourceId: '',
      actorType: 'ALL',
      systemActorName: '',
      correlationId: '',
      from: '',
      to: '',
      organizationId: '',
      projectId: '',
      page: 1,
    };
    setDraft(empty);
    router.replace(pathname);
  }

  const events = listQuery.data?.data ?? [];
  const meta = listQuery.data?.meta;
  const detailEvent = detailQuery.data ?? selectedEvent;

  return (
    <div className="space-y-6">
      <ErrorAlert error={listQuery.error} testId="audit-error" />

      <form
        onSubmit={handleApply}
        className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-medium text-slate-700">Action</label>
            <input
              data-testid="audit-filter-action"
              value={draft.action}
              onChange={(e) => setDraft((d) => ({ ...d, action: e.target.value }))}
              placeholder="e.g. DATASET_VERSION_PUBLISHED"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Resource Type</label>
            <input
              data-testid="audit-filter-resource-type"
              value={draft.resourceType}
              onChange={(e) => setDraft((d) => ({ ...d, resourceType: e.target.value }))}
              placeholder="e.g. dataset_version"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Resource ID</label>
            <input
              data-testid="audit-filter-resource-id"
              value={draft.resourceId}
              onChange={(e) => setDraft((d) => ({ ...d, resourceId: e.target.value }))}
              placeholder="Numeric ID"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Actor Type</label>
            <select
              data-testid="audit-filter-actor-type"
              value={draft.actorType}
              onChange={(e) => setDraft((d) => ({ ...d, actorType: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="ALL">All Actors</option>
              <option value={AuditActorType.USER}>USER</option>
              <option value={AuditActorType.SYSTEM}>SYSTEM</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">System Actor Name</label>
            <input
              data-testid="audit-filter-system-actor"
              value={draft.systemActorName}
              onChange={(e) => setDraft((d) => ({ ...d, systemActorName: e.target.value }))}
              placeholder="e.g. worker"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Correlation ID</label>
            <input
              data-testid="audit-filter-correlation-id"
              value={draft.correlationId}
              onChange={(e) => setDraft((d) => ({ ...d, correlationId: e.target.value }))}
              placeholder="UUID"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">From Date</label>
            <input
              type="date"
              data-testid="audit-filter-from"
              value={draft.from}
              onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">To Date</label>
            <input
              type="date"
              data-testid="audit-filter-to"
              value={draft.to}
              onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          {mode === 'SYSTEM' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700">Organization ID</label>
                <input
                  data-testid="audit-filter-org-id"
                  value={draft.organizationId}
                  onChange={(e) => setDraft((d) => ({ ...d, organizationId: e.target.value }))}
                  placeholder="Optional Org ID"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Project ID</label>
                <input
                  data-testid="audit-filter-project-id"
                  value={draft.projectId}
                  onChange={(e) => setDraft((d) => ({ ...d, projectId: e.target.value }))}
                  placeholder="Optional Project ID"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="submit"
            data-testid="audit-filter-apply"
            className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Apply Filters
          </button>
          <button
            type="button"
            data-testid="audit-filter-reset"
            onClick={handleReset}
            className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Reset
          </button>
        </div>
      </form>

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="audit-table">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="py-2 pr-4">Timestamp</th>
                <th className="py-2 pr-4">Actor</th>
                <th className="py-2 pr-4">Action</th>
                <th className="py-2 pr-4">Resource</th>
                <th className="py-2 pr-4">Reason</th>
                <th className="py-2 pr-4">Correlation ID</th>
                <th className="py-2 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {events.map((ev) => (
                <tr key={ev.id} data-testid={`audit-row-${ev.id}`}>
                  <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-slate-600">
                    {formatDateTime(ev.createdAt)}
                  </td>
                  <td className="py-2.5 pr-4 text-xs">
                    {ev.actorType === AuditActorType.SYSTEM ? (
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800">
                          SYSTEM
                        </span>
                        <span className="font-mono text-slate-700">
                          {ev.systemActorName ?? 'system'}
                        </span>
                      </div>
                    ) : (
                      <div>
                        <p className="font-medium text-slate-900">
                          {ev.actorName ?? (ev.actorId ? `User #${ev.actorId}` : 'Unknown')}
                        </p>
                        {ev.actorEmail && (
                          <p className="text-[11px] text-slate-500">{ev.actorEmail}</p>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-xs font-medium text-slate-900">
                    {ev.action}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">
                    {ev.resourceType}
                    {ev.resourceId ? ` #${ev.resourceId}` : ''}
                  </td>
                  <td className="max-w-xs truncate py-2.5 pr-4 text-xs text-slate-600">
                    {ev.reason ?? '—'}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-xs text-slate-500">
                    {ev.correlationId ? `${ev.correlationId.slice(0, 8)}…` : '—'}
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      type="button"
                      data-testid={`audit-detail-btn-${ev.id}`}
                      onClick={() => setSelectedEvent(ev)}
                      className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Details
                    </button>
                  </td>
                </tr>
              ))}

              {!listQuery.isLoading && events.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-sm text-slate-500">
                    No audit events match the selected filters.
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
                onClick={() => pushFilters({ ...active, page: Math.max(1, meta.page - 1) })}
                className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={meta.page >= meta.totalPages}
                onClick={() => pushFilters({ ...active, page: meta.page + 1 })}
                className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {selectedEvent && detailEvent && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="audit-detail-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Audit Event #{detailEvent.id}
                </h2>
                <p className="mt-0.5 font-mono text-xs text-slate-500">{detailEvent.action}</p>
              </div>
              <button
                type="button"
                data-testid="audit-detail-close"
                onClick={() => setSelectedEvent(null)}
                className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>

            {detailQuery.error && (
              <ErrorAlert error={detailQuery.error} testId="audit-detail-error" />
            )}

            <dl className="grid gap-3 rounded-lg border border-slate-100 bg-slate-50 p-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-slate-500">Timestamp</dt>
                <dd className="mt-0.5 text-slate-900">{formatDateTime(detailEvent.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Actor</dt>
                <dd className="mt-0.5 text-slate-900">
                  {detailEvent.actorType === AuditActorType.SYSTEM
                    ? `SYSTEM (${detailEvent.systemActorName ?? 'system'})`
                    : `${detailEvent.actorName ?? `#${detailEvent.actorId}`}${
                        detailEvent.actorEmail ? ` (${detailEvent.actorEmail})` : ''
                      }`}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Resource</dt>
                <dd className="mt-0.5 font-mono text-slate-900">
                  {detailEvent.resourceType}
                  {detailEvent.resourceId ? ` #${detailEvent.resourceId}` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Organization / Project</dt>
                <dd className="mt-0.5 font-mono text-slate-900">
                  Org: {detailEvent.organizationId ?? '—'} / Proj: {detailEvent.projectId ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Correlation ID</dt>
                <dd className="mt-0.5 break-all font-mono text-slate-900">
                  {detailEvent.correlationId ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Reason</dt>
                <dd className="mt-0.5 text-slate-900">{detailEvent.reason ?? '—'}</dd>
              </div>
            </dl>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Before Value
                </h3>
                <pre
                  data-testid="audit-detail-before"
                  className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800"
                >
                  {formatJson(detailEvent.beforeValue)}
                </pre>
              </div>
              <div>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  After Value
                </h3>
                <pre
                  data-testid="audit-detail-after"
                  className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800"
                >
                  {formatJson(detailEvent.afterValue)}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AuditHistoryView(props: AuditHistoryViewProps) {
  return (
    <Suspense
      fallback={
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          Loading audit history...
        </div>
      }
    >
      <AuditHistoryInner {...props} />
    </Suspense>
  );
}
