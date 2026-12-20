'use client';

import {
  ChangeRequestStatus,
  ChangeSetStatus,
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

const CS_STATUS_OPTIONS: Array<'ALL' | ChangeSetStatus> = [
  'ALL',
  ChangeSetStatus.DRAFT,
  ChangeSetStatus.PENDING,
  ChangeSetStatus.VALIDATING,
  ChangeSetStatus.READY_FOR_APPROVAL,
  ChangeSetStatus.APPLYING,
  ChangeSetStatus.APPLIED,
  ChangeSetStatus.REJECTED,
  ChangeSetStatus.UNAVAILABLE,
];

function csStatusBadgeClass(status: ChangeSetStatus): string {
  switch (status) {
    case ChangeSetStatus.APPLIED:
    case ChangeSetStatus.READY_FOR_APPROVAL:
      return 'bg-emerald-100 text-emerald-700';
    case ChangeSetStatus.VALIDATING:
    case ChangeSetStatus.APPLYING:
    case ChangeSetStatus.PENDING:
      return 'bg-indigo-100 text-indigo-700';
    case ChangeSetStatus.REJECTED:
      return 'bg-red-100 text-red-700';
    case ChangeSetStatus.UNAVAILABLE:
      return 'bg-amber-100 text-amber-800';
    default:
      return 'bg-slate-100 text-slate-700';
  }
}

export default function ChangeSetsListPage() {
  const { projectId, datasetId } = useParams<{ projectId: string; datasetId: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId, projects } = useWorkspace();

  const project = projects.find((p) => p.id === projectId);
  const canManageCs = hasProjectPermission(
    me,
    projectId,
    Permission.CS_MANAGE,
    project?.organizationId,
  );
  const canReadCr = hasProjectPermission(
    me,
    projectId,
    Permission.CR_READ,
    project?.organizationId,
  );

  const [statusFilter, setStatusFilter] = useState<'ALL' | ChangeSetStatus>('ALL');
  const [page, setPage] = useState(1);
  const [selectedCrIds, setSelectedCrIds] = useState<string[]>([]);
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
    queryKey: ['change-sets', datasetId, statusFilter, page],
    queryFn: () =>
      changeManagementApi.listChangeSets({
        datasetId,
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        page,
        limit: 20,
      }),
    enabled: Boolean(me && datasetId),
  });

  const eligibleCrsQuery = useQuery({
    queryKey: ['change-requests-submitted-eligible', datasetId, currentBaseVersionId],
    queryFn: () =>
      changeManagementApi.listChangeRequests({
        datasetId,
        baseDatasetVersionId: currentBaseVersionId,
        status: ChangeRequestStatus.SUBMITTED,
        page: 1,
        limit: 100,
      }),
    enabled: Boolean(me && datasetId && canManageCs && datasetQuery.isSuccess),
  });

  const createCsMutation = useMutation({
    mutationFn: (bundleAllEligible: boolean) =>
      changeManagementApi.createChangeSet({
        datasetId,
        baseDatasetVersionId: currentBaseVersionId,
        ...(bundleAllEligible
          ? { bundleAllEligible: true }
          : { changeRequestIds: selectedCrIds }),
      }),
    onSuccess: async (cs) => {
      setActionError(null);
      setSelectedCrIds([]);
      await queryClient.invalidateQueries({ queryKey: ['change-sets', datasetId] });
      await queryClient.invalidateQueries({ queryKey: ['change-requests', datasetId] });
      router.push(`/projects/${projectId}/datasets/${datasetId}/change-sets/${cs.id}`);
    },
    onError: (err) => setActionError(err),
  });

  const changeSets = listQuery.data?.data ?? [];
  const meta = listQuery.data?.meta;
  const eligibleCrs = eligibleCrsQuery.data?.data ?? [];

  function toggleCr(crId: string) {
    setSelectedCrIds((prev) =>
      prev.includes(crId) ? prev.filter((id) => id !== crId) : [...prev, crId],
    );
  }

  return (
    <AppShell
      title="Change Sets"
      subtitle={
        datasetQuery.data
          ? `${datasetQuery.data.name} (${datasetQuery.data.code}) — Bundled Change Requests for Combined Validation & Approval`
          : 'Dataset Change Sets'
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
          {canReadCr && (
            <Link
              href={`/projects/${projectId}/datasets/${datasetId}/change-requests`}
              className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              View Change Requests
            </Link>
          )}
        </div>

        <ErrorAlert
          error={actionError ?? listQuery.error ?? datasetQuery.error}
          testId="cs-list-error"
        />

        {canManageCs && (
          <section
            data-testid="create-cs-section"
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Create Change Set</h2>
                <p className="text-xs text-slate-500">
                  Select SUBMITTED Change Requests on the current base version to bundle together.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="create-cs-btn"
                  disabled={createCsMutation.isPending || selectedCrIds.length === 0}
                  onClick={() => createCsMutation.mutate(false)}
                  className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  Create Change Set ({selectedCrIds.length})
                </button>
                <button
                  type="button"
                  data-testid="bundle-all-eligible-btn"
                  disabled={createCsMutation.isPending || eligibleCrs.length === 0}
                  onClick={() => createCsMutation.mutate(true)}
                  className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                >
                  Bundle All Eligible ({eligibleCrs.length})
                </button>
              </div>
            </div>

            {eligibleCrs.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                No eligible SUBMITTED Change Requests available on the current base version.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
                {eligibleCrs.map((cr) => (
                  <label
                    key={cr.id}
                    className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-slate-50"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        data-testid={`select-cr-checkbox-${cr.id}`}
                        checked={selectedCrIds.includes(cr.id)}
                        onChange={() => toggleCr(cr.id)}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                      />
                      <span className="font-mono font-semibold text-slate-900">#{cr.id}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                        {cr.sourceType}
                      </span>
                      <span className="text-slate-700">{cr.requestReason}</span>
                    </div>
                    <span className="text-slate-500">
                      {cr.requesterName ?? `#${cr.requesterId}`}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </section>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">Change Sets</h2>
            <select
              aria-label="Filter by status"
              data-testid="cs-filter-status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'ALL' | ChangeSetStatus);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              {CS_STATUS_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === 'ALL' ? 'All Statuses' : opt}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">CS</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Members (Active / Total)</th>
                  <th className="py-2 pr-3 font-semibold">Completeness</th>
                  <th className="py-2 pr-3 font-semibold">Validation</th>
                  <th className="py-2 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {listQuery.isLoading ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      Loading change sets...
                    </td>
                  </tr>
                ) : changeSets.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      No change sets found.
                    </td>
                  </tr>
                ) : (
                  changeSets.map((cs) => (
                    <tr key={cs.id} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900">
                        #{cs.id}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${csStatusBadgeClass(cs.status)}`}
                        >
                          {cs.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-700">
                        {cs.activeMemberCount} / {cs.totalMemberCount}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            cs.isComplete
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {cs.isComplete
                            ? 'Complete'
                            : `Missing ${cs.missingSubmittedCount} CR(s)`}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-700">
                        {cs.latestValidationRun
                          ? `${cs.latestValidationRun.status} (${cs.latestValidationRun.errorCount} err)`
                          : 'Not Run'}
                      </td>
                      <td className="py-2.5">
                        <Link
                          href={`/projects/${projectId}/datasets/${datasetId}/change-sets/${cs.id}`}
                          data-testid={`cs-row-link-${cs.id}`}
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
