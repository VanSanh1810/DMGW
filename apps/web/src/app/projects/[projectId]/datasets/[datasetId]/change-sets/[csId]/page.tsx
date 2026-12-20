'use client';

import {
  ChangeRequestStatus,
  ChangeSetMemberStatus,
  ChangeSetStatus,
  Permission,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { changeManagementApi } from '@/lib/change-management-api';
import { hasProjectPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

const IN_FLIGHT_CS_STATUSES = new Set<ChangeSetStatus>([
  ChangeSetStatus.VALIDATING,
  ChangeSetStatus.APPLYING,
]);

const EDITABLE_CS_STATUSES = new Set<ChangeSetStatus>([
  ChangeSetStatus.DRAFT,
  ChangeSetStatus.PENDING,
  ChangeSetStatus.READY_FOR_APPROVAL,
]);

const REJECTABLE_CS_STATUSES = new Set<ChangeSetStatus>([
  ChangeSetStatus.DRAFT,
  ChangeSetStatus.PENDING,
  ChangeSetStatus.VALIDATING,
  ChangeSetStatus.READY_FOR_APPROVAL,
]);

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

export default function ChangeSetDetailPage() {
  const { projectId, datasetId, csId } = useParams<{
    projectId: string;
    datasetId: string;
    csId: string;
  }>();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId, projects } = useWorkspace();

  const project = projects.find((p) => p.id === projectId);
  const canManage = hasProjectPermission(
    me,
    projectId,
    Permission.CS_MANAGE,
    project?.organizationId,
  );
  const canValidate = hasProjectPermission(
    me,
    projectId,
    Permission.CS_VALIDATE,
    project?.organizationId,
  );
  const canApprove = hasProjectPermission(
    me,
    projectId,
    Permission.CS_APPROVE,
    project?.organizationId,
  );
  const canReject = hasProjectPermission(
    me,
    projectId,
    Permission.CS_REJECT,
    project?.organizationId,
  );
  const canRejectMember = hasProjectPermission(
    me,
    projectId,
    Permission.CS_REJECT_MEMBER,
    project?.organizationId,
  );

  const [addCrId, setAddCrId] = useState('');
  const [memberRejectReasons, setMemberRejectReasons] = useState<Record<string, string>>({});
  const [approveReason, setApproveReason] = useState('');
  const [rejectCsReason, setRejectCsReason] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const csQuery = useQuery({
    queryKey: ['change-set', csId],
    queryFn: () => changeManagementApi.getChangeSet(csId),
    enabled: Boolean(me && csId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && IN_FLIGHT_CS_STATUSES.has(status) ? 2500 : false;
    },
  });

  const cs = csQuery.data;
  const isInFlight = Boolean(cs && IN_FLIGHT_CS_STATUSES.has(cs.status));
  const isEditable = Boolean(cs && EDITABLE_CS_STATUSES.has(cs.status));
  const isRejectable = Boolean(cs && REJECTABLE_CS_STATUSES.has(cs.status));

  const membersQuery = useQuery({
    queryKey: ['change-set-members', csId],
    queryFn: () => changeManagementApi.listChangeSetMembers(csId),
    enabled: Boolean(me && csId),
  });

  const eligibleCrsQuery = useQuery({
    queryKey: ['change-requests-submitted-eligible', datasetId, cs?.baseDatasetVersionId ?? null],
    queryFn: () =>
      changeManagementApi.listChangeRequests({
        datasetId,
        baseDatasetVersionId: cs?.baseDatasetVersionId ?? null,
        status: ChangeRequestStatus.SUBMITTED,
        page: 1,
        limit: 100,
      }),
    enabled: Boolean(me && cs && isEditable && canManage),
  });

  async function invalidateCs() {
    await queryClient.invalidateQueries({ queryKey: ['change-set', csId] });
    await queryClient.invalidateQueries({ queryKey: ['change-set-members', csId] });
    await queryClient.invalidateQueries({ queryKey: ['change-sets', datasetId] });
    await queryClient.invalidateQueries({
      queryKey: ['change-requests-submitted-eligible', datasetId],
    });
  }

  const addMembersMutation = useMutation({
    mutationFn: (changeRequestIds: string[]) =>
      changeManagementApi.addChangeSetMembers(csId, { changeRequestIds }),
    onSuccess: async () => {
      setActionError(null);
      setAddCrId('');
      await invalidateCs();
    },
    onError: (err) => setActionError(err),
  });

  const removeMemberMutation = useMutation({
    mutationFn: (crId: string) => changeManagementApi.removeChangeSetMember(csId, crId),
    onSuccess: async () => {
      setActionError(null);
      await invalidateCs();
    },
    onError: (err) => setActionError(err),
  });

  const rejectMemberMutation = useMutation({
    mutationFn: (payload: { changeRequestId: string; reason: string }) =>
      changeManagementApi.rejectChangeSetMember(csId, payload),
    onSuccess: async (_data, vars) => {
      setActionError(null);
      setMemberRejectReasons((prev) => ({ ...prev, [vars.changeRequestId]: '' }));
      await invalidateCs();
    },
    onError: (err) => setActionError(err),
  });

  const validateMutation = useMutation({
    mutationFn: () => changeManagementApi.validateChangeSet(csId),
    onSuccess: async () => {
      setActionError(null);
      await invalidateCs();
    },
    onError: (err) => setActionError(err),
  });

  const downloadReportMutation = useMutation({
    mutationFn: () => changeManagementApi.downloadValidationErrorReport(csId),
    onError: (err) => setActionError(err),
  });

  const approveMutation = useMutation({
    mutationFn: () =>
      changeManagementApi.approveChangeSet(csId, {
        reason: approveReason.trim() || null,
      }),
    onSuccess: async () => {
      setActionError(null);
      setApproveReason('');
      await invalidateCs();
      await queryClient.invalidateQueries({ queryKey: ['dataset', datasetId] });
    },
    onError: (err) => setActionError(err),
  });

  const rejectCsMutation = useMutation({
    mutationFn: () =>
      changeManagementApi.rejectChangeSet(csId, { reason: rejectCsReason.trim() }),
    onSuccess: async () => {
      setActionError(null);
      setRejectCsReason('');
      await invalidateCs();
    },
    onError: (err) => setActionError(err),
  });

  const members = membersQuery.data ?? cs?.members ?? [];
  const eligibleToAdd = eligibleCrsQuery.data?.data ?? [];
  const missingCrs = cs?.missingSubmittedChangeRequests ?? [];
  const validationRun = cs?.latestValidationRun;

  return (
    <AppShell
      title={`Change Set #${csId}`}
      subtitle="Completeness check, member management, combined DuckDB validation, and atomic approval"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/projects/${projectId}/datasets/${datasetId}/change-sets`}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
          >
            &larr; Back to Change Sets
          </Link>
          {isInFlight && cs && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">
              <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-600" />
              {cs.status === ChangeSetStatus.VALIDATING
                ? 'Validating Change Set...'
                : 'Applying Change Set...'}
            </span>
          )}
        </div>

        <ErrorAlert
          error={actionError ?? csQuery.error ?? membersQuery.error}
          testId="cs-detail-error"
        />

        {cs && (
          <>
            {cs.status === ChangeSetStatus.UNAVAILABLE && (
              <div
                role="alert"
                data-testid="cs-unavailable-banner"
                className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900"
              >
                <p className="text-sm font-semibold">Change Set is UNAVAILABLE</p>
                <dl className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="text-amber-700">Reason</dt>
                    <dd className="font-medium">{cs.unavailableReason ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-amber-700">Unavailable At</dt>
                    <dd className="font-mono">{cs.unavailableAt ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-amber-700">Superseded By Version</dt>
                    <dd className="font-mono">{cs.unavailableByVersionId ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-amber-700">Superseded By Schema</dt>
                    <dd className="font-mono">{cs.unavailableBySchemaVersionId ?? '—'}</dd>
                  </div>
                </dl>
              </div>
            )}

            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  data-testid="cs-detail-status"
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${csStatusBadgeClass(cs.status)}`}
                >
                  {cs.status}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                  Base:{' '}
                  {cs.baseDatasetVersionNumber != null
                    ? `v${cs.baseDatasetVersionNumber}`
                    : 'Initial'}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                  Schema:{' '}
                  {cs.schemaVersionNumber != null
                    ? `v${cs.schemaVersionNumber}`
                    : `#${cs.schemaVersionId}`}
                </span>
                {cs.status === ChangeSetStatus.APPLIED && cs.appliedDatasetVersionId && (
                  <Link
                    href={`/projects/${projectId}/datasets/${datasetId}/versions/${cs.appliedDatasetVersionId}`}
                    data-testid="cs-applied-version"
                    className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-700 hover:bg-emerald-200"
                  >
                    Applied:{' '}
                    {cs.appliedDatasetVersionNumber != null
                      ? `v${cs.appliedDatasetVersionNumber}`
                      : `#${cs.appliedDatasetVersionId}`}
                  </Link>
                )}
              </div>
              <p className="mt-2 text-xs text-slate-500">
                Created by {cs.createdByName ?? `#${cs.createdBy}`} &bull; Active Members:{' '}
                {cs.activeMemberCount} / {cs.totalMemberCount}
              </p>
            </section>

            <section
              data-testid="cs-completeness-banner"
              className={`rounded-xl border p-4 text-xs ${
                cs.isComplete
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-300 bg-amber-50 text-amber-900'
              }`}
            >
              {cs.isComplete ? (
                <p className="font-semibold">Completeness Check: 100% Complete</p>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">
                      Completeness Check Failed: {cs.missingSubmittedCount} SUBMITTED CR(s) missing
                      from this Change Set
                    </p>
                    {canManage && isEditable && missingCrs.length > 0 && (
                      <button
                        type="button"
                        data-testid="add-missing-crs-btn"
                        disabled={addMembersMutation.isPending}
                        onClick={() =>
                          addMembersMutation.mutate(missingCrs.map((m) => m.id))
                        }
                        className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                      >
                        Add All Missing CRs
                      </button>
                    )}
                  </div>
                  {missingCrs.length > 0 && (
                    <ul className="space-y-1">
                      {missingCrs.map((m) => (
                        <li key={m.id} className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/projects/${projectId}/datasets/${datasetId}/change-requests/${m.id}`}
                            className="font-mono font-semibold text-amber-950 hover:underline"
                          >
                            #{m.id}
                          </Link>
                          <span>({m.requesterName ?? `#${m.requesterId}`})</span>
                          <span>&mdash; {m.requestReason}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">
                  Members &amp; Membership History
                </h2>
                {isEditable && canManage && eligibleToAdd.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Select eligible CR to add"
                      value={addCrId}
                      onChange={(e) => setAddCrId(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Select SUBMITTED CR...</option>
                      {eligibleToAdd.map((cr) => (
                        <option key={cr.id} value={cr.id}>
                          #{cr.id} ({cr.sourceType}) — {cr.requestReason}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!addCrId || addMembersMutation.isPending}
                      onClick={() => addMembersMutation.mutate([addCrId])}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      Add Member
                    </button>
                  </div>
                )}
              </div>

              <div className="overflow-x-auto">
                <table
                  data-testid="cs-members-table"
                  className="w-full border-collapse text-left text-xs"
                >
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-semibold">CR</th>
                      <th className="py-2 pr-3 font-semibold">Source</th>
                      <th className="py-2 pr-3 font-semibold">Requester</th>
                      <th className="py-2 pr-3 font-semibold">CR Status</th>
                      <th className="py-2 pr-3 font-semibold">Membership</th>
                      <th className="py-2 pr-3 font-semibold">Rejection Reason</th>
                      <th className="py-2 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {members.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-500">
                          No member history.
                        </td>
                      </tr>
                    ) : (
                      members.map((m) => (
                        <tr key={m.id} className="align-top hover:bg-slate-50">
                          <td className="py-2.5 pr-3">
                            <Link
                              href={`/projects/${projectId}/datasets/${datasetId}/change-requests/${m.changeRequestId}`}
                              className="font-mono font-semibold text-indigo-600 hover:underline"
                            >
                              #{m.changeRequestId}
                            </Link>
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-700">
                            {m.changeRequest?.sourceType ?? '—'}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-700">
                            {m.changeRequest?.requesterName ??
                              (m.changeRequest ? `#${m.changeRequest.requesterId}` : '—')}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-700">
                            {m.changeRequest?.status ?? '—'}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                m.membershipStatus === ChangeSetMemberStatus.ACTIVE
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : m.membershipStatus === ChangeSetMemberStatus.REJECTED
                                    ? 'bg-red-100 text-red-700'
                                    : 'bg-slate-200 text-slate-600'
                              }`}
                            >
                              {m.membershipStatus}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-600">
                            {m.rejectionReason ?? '—'}
                          </td>
                          <td className="py-2.5">
                            {m.membershipStatus === ChangeSetMemberStatus.ACTIVE && isEditable && (
                              <div className="flex flex-wrap items-center gap-2">
                                {canManage && (
                                  <button
                                    type="button"
                                    data-testid={`remove-cs-member-${m.changeRequestId}`}
                                    disabled={removeMemberMutation.isPending}
                                    onClick={() => removeMemberMutation.mutate(m.changeRequestId)}
                                    className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                  >
                                    Remove
                                  </button>
                                )}
                                {canRejectMember && (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="text"
                                      data-testid={`reject-member-reason-${m.changeRequestId}`}
                                      value={memberRejectReasons[m.changeRequestId] ?? ''}
                                      onChange={(e) =>
                                        setMemberRejectReasons((prev) => ({
                                          ...prev,
                                          [m.changeRequestId]: e.target.value,
                                        }))
                                      }
                                      placeholder="Reject reason..."
                                      className="w-36 rounded border border-slate-300 px-2 py-1 text-[11px]"
                                    />
                                    <button
                                      type="button"
                                      data-testid={`reject-member-btn-${m.changeRequestId}`}
                                      disabled={
                                        rejectMemberMutation.isPending ||
                                        !(memberRejectReasons[m.changeRequestId] ?? '').trim()
                                      }
                                      onClick={() =>
                                        rejectMemberMutation.mutate({
                                          changeRequestId: m.changeRequestId,
                                          reason: (
                                            memberRejectReasons[m.changeRequestId] ?? ''
                                          ).trim(),
                                        })
                                      }
                                      className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                                    >
                                      Reject Member
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section
              data-testid="cs-validation-panel"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">Combined Validation</h2>
                <div className="flex flex-wrap items-center gap-2">
                  {validationRun?.hasErrorReport && (
                    <button
                      type="button"
                      data-testid="download-cs-error-report-btn"
                      disabled={downloadReportMutation.isPending}
                      onClick={() => downloadReportMutation.mutate()}
                      className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                    >
                      Download Error Report CSV
                    </button>
                  )}
                  {canValidate && isEditable && (
                    <button
                      type="button"
                      data-testid="validate-cs-btn"
                      disabled={validateMutation.isPending || cs.activeMemberCount === 0}
                      onClick={() => validateMutation.mutate()}
                      className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {validateMutation.isPending ? 'Starting...' : 'Run Validation'}
                    </button>
                  )}
                </div>
              </div>

              {validationRun ? (
                <div className="mt-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>
                      Status:{' '}
                      <strong className="font-mono text-slate-900">{validationRun.status}</strong>
                    </span>
                    <span>
                      Error Count:{' '}
                      <strong className="font-mono text-slate-900">
                        {validationRun.errorCount}
                      </strong>
                    </span>
                  </div>
                  {(validationRun.errorSummary?.byRule ?? []).length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-1.5 pr-3 font-semibold">Rule</th>
                            <th className="py-1.5 pr-3 font-semibold">Type</th>
                            <th className="py-1.5 pr-3 font-semibold">Field</th>
                            <th className="py-1.5 pr-3 font-semibold">Severity</th>
                            <th className="py-1.5 pr-3 font-semibold">Count</th>
                            <th className="py-1.5 font-semibold">Sample</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {validationRun.errorSummary!.byRule.map((r, i) => (
                            <tr key={`${r.ruleCode}-${r.fieldName ?? ''}-${i}`}>
                              <td className="py-1.5 pr-3 font-mono text-slate-900">{r.ruleCode}</td>
                              <td className="py-1.5 pr-3 font-mono text-slate-700">{r.ruleType}</td>
                              <td className="py-1.5 pr-3 font-mono text-slate-700">
                                {r.fieldName ?? '—'}
                              </td>
                              <td className="py-1.5 pr-3 font-semibold text-red-700">
                                {r.severity}
                              </td>
                              <td className="py-1.5 pr-3 font-mono">{r.count}</td>
                              <td className="py-1.5 text-slate-600">
                                {r.sampleMessages[0] ?? '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-3 text-xs text-slate-500">
                  No validation run executed yet. Run combined validation before approval.
                </p>
              )}
            </section>

            <section
              data-testid="cs-approval-panel"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
            >
              <h2 className="text-base font-semibold text-slate-900">Approval Decision</h2>
              <div className="mt-4 space-y-4">
                {canApprove && cs.status === ChangeSetStatus.READY_FOR_APPROVAL && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={approveReason}
                      onChange={(e) => setApproveReason(e.target.value)}
                      placeholder="Approval note (optional)..."
                      className="min-w-64 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      data-testid="approve-cs-btn"
                      disabled={approveMutation.isPending || !cs.isComplete}
                      onClick={() => approveMutation.mutate()}
                      className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {approveMutation.isPending ? 'Approving...' : 'Approve Change Set'}
                    </button>
                  </div>
                )}

                {canReject && isRejectable && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!rejectCsReason.trim()) return;
                      rejectCsMutation.mutate();
                    }}
                    className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4"
                  >
                    <input
                      required
                      data-testid="reject-cs-reason"
                      value={rejectCsReason}
                      onChange={(e) => setRejectCsReason(e.target.value)}
                      placeholder="Rejection reason (required)..."
                      className="min-w-64 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      data-testid="reject-cs-btn"
                      disabled={rejectCsMutation.isPending || !rejectCsReason.trim()}
                      className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {rejectCsMutation.isPending ? 'Rejecting...' : 'Reject Change Set'}
                    </button>
                  </form>
                )}

                {!(canApprove && cs.status === ChangeSetStatus.READY_FOR_APPROVAL) &&
                  !(canReject && isRejectable) && (
                    <p className="text-xs text-slate-500">
                      No approval actions available for status {cs.status}.
                    </p>
                  )}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <h2 className="mb-3 text-base font-semibold text-slate-900">Approvals History</h2>
              <div className="overflow-x-auto">
                <table
                  data-testid="cs-approvals-table"
                  className="w-full border-collapse text-left text-xs"
                >
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Target</th>
                      <th className="py-2 pr-3 font-semibold">Decision</th>
                      <th className="py-2 pr-3 font-semibold">Actor</th>
                      <th className="py-2 pr-3 font-semibold">Reason</th>
                      <th className="py-2 font-semibold">Decided At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(cs.approvals ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-4 text-center text-slate-500">
                          No approval decisions yet.
                        </td>
                      </tr>
                    ) : (
                      (cs.approvals ?? []).map((a) => (
                        <tr key={a.id}>
                          <td className="py-2 pr-3 font-mono text-slate-700">{a.targetType}</td>
                          <td className="py-2 pr-3 font-semibold text-slate-900">{a.decision}</td>
                          <td className="py-2 pr-3 text-slate-700">
                            {a.actorName ?? `#${a.actorId}`}
                          </td>
                          <td className="py-2 pr-3 text-slate-700">{a.reason ?? '—'}</td>
                          <td className="py-2 font-mono text-slate-600">{a.decidedAt}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
