'use client';

import {
  ChangeRequestSourceType,
  ChangeRequestStatus,
  Permission,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { changeManagementApi } from '@/lib/change-management-api';
import { datasetApi } from '@/lib/dataset-api';
import { hasProjectPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

const CR_STATUS_OPTIONS: Array<'ALL' | ChangeRequestStatus> = [
  'ALL',
  ChangeRequestStatus.DRAFT,
  ChangeRequestStatus.SUBMITTED,
  ChangeRequestStatus.IN_CHANGE_SET,
  ChangeRequestStatus.APPLYING,
  ChangeRequestStatus.APPLIED,
  ChangeRequestStatus.REJECTED,
  ChangeRequestStatus.UNAVAILABLE,
  ChangeRequestStatus.CANCELLED,
];

const SOURCE_TYPE_OPTIONS: Array<'ALL' | ChangeRequestSourceType> = [
  'ALL',
  ChangeRequestSourceType.IMPORT,
  ChangeRequestSourceType.MANUAL,
];

function crStatusBadgeClass(status: ChangeRequestStatus): string {
  switch (status) {
    case ChangeRequestStatus.APPLIED:
      return 'bg-emerald-100 text-emerald-700';
    case ChangeRequestStatus.SUBMITTED:
    case ChangeRequestStatus.IN_CHANGE_SET:
    case ChangeRequestStatus.APPLYING:
      return 'bg-indigo-100 text-indigo-700';
    case ChangeRequestStatus.REJECTED:
      return 'bg-red-100 text-red-700';
    case ChangeRequestStatus.UNAVAILABLE:
      return 'bg-amber-100 text-amber-800';
    case ChangeRequestStatus.CANCELLED:
      return 'bg-slate-200 text-slate-600';
    default:
      return 'bg-slate-100 text-slate-700';
  }
}

export default function ChangeRequestsListPage() {
  const { projectId, datasetId } = useParams<{ projectId: string; datasetId: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId, projects } = useWorkspace();

  const project = projects.find((p) => p.id === projectId);
  const canCreateCr = hasProjectPermission(
    me,
    projectId,
    Permission.CR_CREATE,
    project?.organizationId,
  );
  const canManageCs = hasProjectPermission(
    me,
    projectId,
    Permission.CS_MANAGE,
    project?.organizationId,
  );
  const canReadCs = hasProjectPermission(
    me,
    projectId,
    Permission.CS_READ,
    project?.organizationId,
  );

  const [statusFilter, setStatusFilter] = useState<'ALL' | ChangeRequestStatus>('ALL');
  const [sourceTypeFilter, setSourceTypeFilter] = useState<'ALL' | ChangeRequestSourceType>('ALL');
  const [page, setPage] = useState(1);
  const [requestReason, setRequestReason] = useState('');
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

  const currentBaseVersionId = datasetQuery.data?.currentVersion?.id ?? null;

  const listQuery = useQuery({
    queryKey: ['change-requests', datasetId, statusFilter, sourceTypeFilter, page],
    queryFn: () =>
      changeManagementApi.listChangeRequests({
        datasetId,
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        sourceType: sourceTypeFilter === 'ALL' ? undefined : sourceTypeFilter,
        page,
        limit: 20,
      }),
    enabled: Boolean(me && datasetId),
  });

  const submittedEligibleQuery = useQuery({
    queryKey: ['change-requests-submitted-eligible', datasetId, currentBaseVersionId],
    queryFn: () =>
      changeManagementApi.listChangeRequests({
        datasetId,
        baseDatasetVersionId: currentBaseVersionId,
        status: ChangeRequestStatus.SUBMITTED,
        page: 1,
        limit: 100,
      }),
    enabled: Boolean(me && datasetId && datasetQuery.isSuccess),
  });

  const createManualCrMutation = useMutation({
    mutationFn: () =>
      changeManagementApi.createChangeRequest({
        datasetId,
        requestReason: requestReason.trim(),
      }),
    onSuccess: async (created) => {
      setActionError(null);
      setRequestReason('');
      await queryClient.invalidateQueries({ queryKey: ['change-requests', datasetId] });
      router.push(`/projects/${projectId}/datasets/${datasetId}/change-requests/${created.id}`);
    },
    onError: (err) => setActionError(err),
  });

  const quickBundleMutation = useMutation({
    mutationFn: () =>
      changeManagementApi.createChangeSet({
        datasetId,
        baseDatasetVersionId: currentBaseVersionId,
        bundleAllEligible: true,
      }),
    onSuccess: async (cs) => {
      setActionError(null);
      await queryClient.invalidateQueries({ queryKey: ['change-requests', datasetId] });
      await queryClient.invalidateQueries({ queryKey: ['change-sets', datasetId] });
      router.push(`/projects/${projectId}/datasets/${datasetId}/change-sets/${cs.id}`);
    },
    onError: (err) => setActionError(err),
  });

  const items = listQuery.data?.data ?? [];
  const meta = listQuery.data?.meta;
  const submittedEligibleCount = submittedEligibleQuery.data?.meta.total ?? 0;

  return (
    <AppShell
      title="Change Requests"
      subtitle={
        datasetQuery.data
          ? `${datasetQuery.data.name} (${datasetQuery.data.code}) — Import and Manual Change Requests`
          : 'Dataset Change Requests'
      }
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/projects/${projectId}/datasets/${datasetId}`}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
          >
            &larr; Back to Dataset
          </Link>
          {canReadCs && (
            <Link
              href={`/projects/${projectId}/datasets/${datasetId}/change-sets`}
              className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              View Change Sets
            </Link>
          )}
        </div>

        <ErrorAlert
          error={actionError ?? listQuery.error ?? datasetQuery.error}
          testId="cr-list-error"
        />

        {submittedEligibleCount >= 2 && (
          <div
            role="alert"
            data-testid="cr-grouping-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <div>
              <p className="font-semibold">
                {submittedEligibleCount} SUBMITTED Change Requests exist on the current base version.
              </p>
              <p className="text-xs text-amber-800">
                Multiple SUBMITTED CRs must be bundled into a Change Set for combined validation and
                atomic approval.
              </p>
            </div>
            {canManageCs && (
              <button
                type="button"
                data-testid="quick-bundle-cs-button"
                disabled={quickBundleMutation.isPending}
                onClick={() => quickBundleMutation.mutate()}
                className="rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {quickBundleMutation.isPending
                  ? 'Bundling...'
                  : 'Bundle All Eligible into Change Set'}
              </button>
            )}
          </div>
        )}

        {canCreateCr && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-semibold text-slate-900">New Manual Change Request</h2>
            <form
              data-testid="create-manual-cr-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!requestReason.trim()) return;
                createManualCrMutation.mutate();
              }}
              className="mt-3 flex flex-wrap items-end gap-3"
            >
              <div className="min-w-64 flex-1">
                <label className="block text-xs font-medium text-slate-700">Request Reason</label>
                <input
                  required
                  data-testid="manual-cr-reason-input"
                  value={requestReason}
                  onChange={(e) => setRequestReason(e.target.value)}
                  placeholder="Describe the manual correction or business reason..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                data-testid="create-manual-cr-submit"
                disabled={createManualCrMutation.isPending || !requestReason.trim()}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {createManualCrMutation.isPending ? 'Creating...' : 'Create Manual CR'}
              </button>
            </form>
          </section>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">Change Requests</h2>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by status"
                data-testid="cr-filter-status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as 'ALL' | ChangeRequestStatus);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                {CR_STATUS_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt === 'ALL' ? 'All Statuses' : opt}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by source type"
                data-testid="cr-filter-source-type"
                value={sourceTypeFilter}
                onChange={(e) => {
                  setSourceTypeFilter(e.target.value as 'ALL' | ChangeRequestSourceType);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
              >
                {SOURCE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt === 'ALL' ? 'All Source Types' : opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">CR</th>
                  <th className="py-2 pr-3 font-semibold">Source</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Requester</th>
                  <th className="py-2 pr-3 font-semibold">Base Version</th>
                  <th className="py-2 pr-3 font-semibold">Reason</th>
                  <th className="py-2 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {listQuery.isLoading ? (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-slate-500">
                      Loading change requests...
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-slate-500">
                      No change requests found.
                    </td>
                  </tr>
                ) : (
                  items.map((cr) => (
                    <tr key={cr.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900">
                        #{cr.id}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700">
                          {cr.sourceType}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${crStatusBadgeClass(cr.status)}`}
                          >
                            {cr.status}
                          </span>
                          {cr.status === ChangeRequestStatus.UNAVAILABLE && cr.unavailableReason && (
                            <span
                              title={cr.unavailableReason}
                              className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                            >
                              {cr.unavailableReason}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700">
                        {cr.requesterName ?? `#${cr.requesterId}`}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-700">
                        {cr.baseDatasetVersionNumber != null
                          ? `v${cr.baseDatasetVersionNumber}`
                          : 'Initial'}
                      </td>
                      <td className="max-w-xs truncate py-2.5 pr-3 text-slate-700">
                        {cr.requestReason}
                      </td>
                      <td className="py-2.5">
                        <Link
                          href={`/projects/${projectId}/datasets/${datasetId}/change-requests/${cr.id}`}
                          data-testid={`cr-row-link-${cr.id}`}
                          className="font-medium text-indigo-600 hover:underline"
                        >
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))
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
      </div>
    </AppShell>
  );
}
