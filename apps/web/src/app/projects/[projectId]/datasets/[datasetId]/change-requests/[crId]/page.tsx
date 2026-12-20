'use client';

import {
  ChangeItemType,
  ChangeRequestSourceType,
  ChangeRequestStatus,
  DeleteCandidateDecision,
  Permission,
  ReconciliationClassification,
  ReconciliationConflictStatus,
  SchemaFieldDataType,
  type SubmitChangeRequestMetaDto,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { changeManagementApi } from '@/lib/change-management-api';
import { datasetApi } from '@/lib/dataset-api';
import { hasProjectPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

const CHANGE_TYPE_FILTERS: Array<'ALL' | ChangeItemType | ReconciliationClassification> = [
  'ALL',
  ChangeItemType.INSERT,
  ChangeItemType.UPDATE,
  ChangeItemType.DELETE,
  ReconciliationClassification.DELETE_CANDIDATE,
  ReconciliationClassification.CONFLICT,
];

function formatValue(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function coerceFieldValue(raw: string, dataType?: SchemaFieldDataType): unknown {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (dataType === SchemaFieldDataType.INTEGER) {
    const n = Number(trimmed);
    return Number.isInteger(n) ? n : trimmed;
  }
  if (dataType === SchemaFieldDataType.DECIMAL) {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : trimmed;
  }
  if (dataType === SchemaFieldDataType.BOOLEAN) {
    if (trimmed.toLowerCase() === 'true') return true;
    if (trimmed.toLowerCase() === 'false') return false;
    return trimmed;
  }
  if (dataType === SchemaFieldDataType.JSON) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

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

export default function ChangeRequestDetailPage() {
  const { projectId, datasetId, crId } = useParams<{
    projectId: string;
    datasetId: string;
    crId: string;
  }>();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId, projects } = useWorkspace();

  const project = projects.find((p) => p.id === projectId);
  const canUpdate = hasProjectPermission(
    me,
    projectId,
    Permission.CR_UPDATE,
    project?.organizationId,
  );
  const canSubmit = hasProjectPermission(
    me,
    projectId,
    Permission.CR_SUBMIT,
    project?.organizationId,
  );
  const canCancel = hasProjectPermission(
    me,
    projectId,
    Permission.CR_CANCEL,
    project?.organizationId,
  );
  const canApprove = hasProjectPermission(
    me,
    projectId,
    Permission.CR_APPROVE,
    project?.organizationId,
  );
  const canReject = hasProjectPermission(
    me,
    projectId,
    Permission.CR_REJECT,
    project?.organizationId,
  );

  // Reason editor state
  const [editingReason, setEditingReason] = useState(false);
  const [reasonDraft, setReasonDraft] = useState('');

  // Manual item editor state
  const [itemChangeType, setItemChangeType] = useState<ChangeItemType>(ChangeItemType.UPDATE);
  const [bkInputs, setBkInputs] = useState<Record<string, string>>({});
  const [selectedFieldName, setSelectedFieldName] = useState('');
  const [proposedValueInput, setProposedValueInput] = useState('');
  const [insertFieldInputs, setInsertFieldInputs] = useState<Record<string, string>>({});
  const [itemReason, setItemReason] = useState('');

  // Items table query state
  const [changeTypeFilter, setChangeTypeFilter] = useState<
    'ALL' | ChangeItemType | ReconciliationClassification
  >('ALL');
  const [searchBk, setSearchBk] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);

  // Lifecycle action state
  const [rejectReason, setRejectReason] = useState('');
  const [groupingWarning, setGroupingWarning] = useState<
    SubmitChangeRequestMetaDto['groupingWarning']
  >(null);
  const [actionError, setActionError] = useState<unknown>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const crQuery = useQuery({
    queryKey: ['change-request', crId],
    queryFn: () => changeManagementApi.getChangeRequest(crId),
    enabled: Boolean(me && crId),
    refetchInterval: (query) =>
      query.state.data?.status === ChangeRequestStatus.APPLYING ? 2500 : false,
  });

  const cr = crQuery.data;
  const isDraft = cr?.status === ChangeRequestStatus.DRAFT;
  const isSubmitted = cr?.status === ChangeRequestStatus.SUBMITTED;
  const isApplying = cr?.status === ChangeRequestStatus.APPLYING;

  const schemaQuery = useQuery({
    queryKey: ['dataset-schema', datasetId, cr?.schemaVersionId],
    queryFn: () => datasetApi.getSchema(datasetId, cr!.schemaVersionId),
    enabled: Boolean(me && datasetId && cr?.schemaVersionId),
  });

  const schema = schemaQuery.data;
  const bkColumns = schema?.businessKeyColumns ?? [];
  const bkSet = new Set(bkColumns);
  const nonBkFields = (schema?.fieldsDefinition ?? []).filter((f) => !bkSet.has(f.name));

  useEffect(() => {
    const firstField = nonBkFields[0];
    if (!selectedFieldName && firstField) {
      setSelectedFieldName(firstField.name);
    }
  }, [nonBkFields, selectedFieldName]);

  const itemsQuery = useQuery({
    queryKey: ['change-request-items', crId, page, limit, changeTypeFilter, searchBk],
    queryFn: () =>
      changeManagementApi.queryChangeRequestItems(crId, {
        page,
        limit,
        changeTypes: changeTypeFilter === 'ALL' ? undefined : [changeTypeFilter],
        searchBusinessKey: searchBk.trim() || undefined,
      }),
    enabled: Boolean(me && cr),
  });

  async function invalidateCr() {
    await queryClient.invalidateQueries({ queryKey: ['change-request', crId] });
    await queryClient.invalidateQueries({ queryKey: ['change-request-items', crId] });
    await queryClient.invalidateQueries({ queryKey: ['change-requests', datasetId] });
  }

  const updateReasonMutation = useMutation({
    mutationFn: () =>
      changeManagementApi.updateChangeRequest(crId, { requestReason: reasonDraft.trim() }),
    onSuccess: async () => {
      setActionError(null);
      setEditingReason(false);
      await invalidateCr();
    },
    onError: (err) => setActionError(err),
  });

  const addItemMutation = useMutation({
    mutationFn: () => {
      const fieldMap = new Map((schema?.fieldsDefinition ?? []).map((f) => [f.name, f.dataType]));
      const businessKeyValues: Record<string, unknown> = {};
      for (const col of bkColumns) {
        businessKeyValues[col] = coerceFieldValue(bkInputs[col] ?? '', fieldMap.get(col));
      }

      if (itemChangeType === ChangeItemType.UPDATE) {
        return changeManagementApi.addChangeRequestItems(crId, {
          items: [
            {
              businessKeyValues,
              changeType: ChangeItemType.UPDATE,
              fieldName: selectedFieldName,
              proposedValue: coerceFieldValue(
                proposedValueInput,
                fieldMap.get(selectedFieldName),
              ),
              reason: itemReason.trim() || null,
            },
          ],
        });
      }

      if (itemChangeType === ChangeItemType.INSERT) {
        const record: Record<string, unknown> = { ...businessKeyValues };
        for (const f of nonBkFields) {
          record[f.name] = coerceFieldValue(insertFieldInputs[f.name] ?? '', f.dataType);
        }
        return changeManagementApi.addChangeRequestItems(crId, {
          items: [
            {
              businessKeyValues,
              changeType: ChangeItemType.INSERT,
              proposedValue: record,
              reason: itemReason.trim() || null,
            },
          ],
        });
      }

      return changeManagementApi.addChangeRequestItems(crId, {
        items: [
          {
            businessKeyValues,
            changeType: ChangeItemType.DELETE,
            reason: itemReason.trim() || null,
          },
        ],
      });
    },
    onSuccess: async () => {
      setActionError(null);
      setProposedValueInput('');
      setInsertFieldInputs({});
      setItemReason('');
      await invalidateCr();
    },
    onError: (err) => setActionError(err),
  });

  const deleteItemMutation = useMutation({
    mutationFn: (itemId: string) => changeManagementApi.deleteChangeRequestItem(crId, itemId),
    onSuccess: async () => {
      setActionError(null);
      await invalidateCr();
    },
    onError: (err) => setActionError(err),
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: (decision: DeleteCandidateDecision) =>
      changeManagementApi.decideDeleteCandidates(crId, { mode: 'BULK', decision }),
    onSuccess: async () => {
      setActionError(null);
      await invalidateCr();
    },
    onError: (err) => setActionError(err),
  });

  const individualDeleteMutation = useMutation({
    mutationFn: (payload: {
      businessKeyValues: Record<string, unknown>;
      decision: DeleteCandidateDecision;
    }) =>
      changeManagementApi.decideDeleteCandidates(crId, {
        mode: 'INDIVIDUAL',
        decisions: [payload],
      }),
    onSuccess: async () => {
      setActionError(null);
      await invalidateCr();
    },
    onError: (err) => setActionError(err),
  });

  const submitMutation = useMutation({
    mutationFn: () => changeManagementApi.submitChangeRequest(crId),
    onSuccess: async (res) => {
      setActionError(null);
      setGroupingWarning(res.meta?.groupingWarning ?? null);
      await invalidateCr();
    },
    onError: (err) => setActionError(err),
  });

  const cancelMutation = useMutation({
    mutationFn: () => changeManagementApi.cancelChangeRequest(crId),
    onSuccess: async () => {
      setActionError(null);
      await invalidateCr();
    },
    onError: (err) => setActionError(err),
  });

  const approveMutation = useMutation({
    mutationFn: () => changeManagementApi.approveChangeRequest(crId),
    onSuccess: async () => {
      setActionError(null);
      await invalidateCr();
      await queryClient.invalidateQueries({ queryKey: ['dataset', datasetId] });
    },
    onError: (err) => setActionError(err),
  });

  const rejectMutation = useMutation({
    mutationFn: () =>
      changeManagementApi.rejectChangeRequest(crId, { reason: rejectReason.trim() }),
    onSuccess: async () => {
      setActionError(null);
      setRejectReason('');
      await invalidateCr();
    },
    onError: (err) => setActionError(err),
  });

  const items = itemsQuery.data?.data.items ?? [];
  const meta = itemsQuery.data?.meta;

  return (
    <AppShell
      title={`Change Request #${crId}`}
      subtitle="Review items, resolve delete candidates, and manage Change Request approval lifecycle"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href={`/projects/${projectId}/datasets/${datasetId}/change-requests`}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
            >
              &larr; Back to Change Requests
            </Link>
            {cr?.reconciliationId && (
              <Link
                href={`/projects/${projectId}/datasets/${datasetId}/reconciliations/${cr.reconciliationId}`}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
              >
                View Reconciliation #{cr.reconciliationId}
              </Link>
            )}
          </div>
          {isApplying && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">
              <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-600" />
              Applying changes...
            </span>
          )}
        </div>

        <ErrorAlert
          error={actionError ?? crQuery.error ?? itemsQuery.error}
          testId="cr-detail-error"
        />

        {groupingWarning && (
          <div
            role="alert"
            data-testid="cr-submit-grouping-warning"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <p>{groupingWarning.message}</p>
            <Link
              href={`/projects/${projectId}/datasets/${datasetId}/change-sets`}
              className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
            >
              Go to Change Sets
            </Link>
          </div>
        )}

        {cr && (
          <>
            {cr.status === ChangeRequestStatus.UNAVAILABLE && (
              <div
                role="alert"
                data-testid="cr-unavailable-banner"
                className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900"
              >
                <p className="text-sm font-semibold">Change Request is UNAVAILABLE</p>
                <dl className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="text-amber-700">Reason</dt>
                    <dd className="font-medium">{cr.unavailableReason ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-amber-700">Unavailable At</dt>
                    <dd className="font-mono">{cr.unavailableAt ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-amber-700">Superseded By Version</dt>
                    <dd className="font-mono">{cr.unavailableByVersionId ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-amber-700">Superseded By Schema</dt>
                    <dd className="font-mono">{cr.unavailableBySchemaVersionId ?? '—'}</dd>
                  </div>
                </dl>
              </div>
            )}

            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      data-testid="cr-detail-status"
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${crStatusBadgeClass(cr.status)}`}
                    >
                      {cr.status}
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-medium text-slate-700">
                      {cr.sourceType}
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                      Base:{' '}
                      {cr.baseDatasetVersionNumber != null
                        ? `v${cr.baseDatasetVersionNumber}`
                        : 'Initial'}
                    </span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                      Schema:{' '}
                      {cr.schemaVersionNumber != null
                        ? `v${cr.schemaVersionNumber}`
                        : `#${cr.schemaVersionId}`}
                    </span>
                    {cr.status === ChangeRequestStatus.APPLIED && cr.appliedDatasetVersionId && (
                      <Link
                        href={`/projects/${projectId}/datasets/${datasetId}/versions/${cr.appliedDatasetVersionId}`}
                        data-testid="cr-applied-version"
                        className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-700 hover:bg-emerald-200"
                      >
                        Applied:{' '}
                        {cr.appliedDatasetVersionNumber != null
                          ? `v${cr.appliedDatasetVersionNumber}`
                          : `#${cr.appliedDatasetVersionId}`}
                      </Link>
                    )}
                    {cr.activeChangeSetId && (
                      <Link
                        href={`/projects/${projectId}/datasets/${datasetId}/change-sets/${cr.activeChangeSetId}`}
                        className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 hover:underline"
                      >
                        In Change Set #{cr.activeChangeSetId}
                      </Link>
                    )}
                  </div>

                  {!editingReason ? (
                    <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
                      <p>{cr.requestReason}</p>
                      {isDraft && canUpdate && (
                        <button
                          type="button"
                          onClick={() => {
                            setReasonDraft(cr.requestReason);
                            setEditingReason(true);
                          }}
                          className="text-xs font-medium text-indigo-600 hover:underline"
                        >
                          Edit Reason
                        </button>
                      )}
                    </div>
                  ) : (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!reasonDraft.trim()) return;
                        updateReasonMutation.mutate();
                      }}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <input
                        required
                        value={reasonDraft}
                        onChange={(e) => setReasonDraft(e.target.value)}
                        className="min-w-72 rounded-lg border border-slate-300 px-2.5 py-1 text-sm"
                      />
                      <button
                        type="submit"
                        disabled={updateReasonMutation.isPending}
                        className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingReason(false)}
                        className="rounded-lg border border-slate-300 px-3 py-1 text-xs text-slate-600"
                      >
                        Cancel
                      </button>
                    </form>
                  )}

                  <p className="text-xs text-slate-500">
                    Requester: {cr.requesterName ?? `#${cr.requesterId}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isDraft && canSubmit && (
                    <button
                      type="button"
                      data-testid="submit-cr-btn"
                      disabled={submitMutation.isPending}
                      onClick={() => submitMutation.mutate()}
                      className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {submitMutation.isPending ? 'Submitting...' : 'Submit CR'}
                    </button>
                  )}
                  {(isDraft || isSubmitted) && canCancel && (
                    <button
                      type="button"
                      data-testid="cancel-cr-btn"
                      disabled={cancelMutation.isPending}
                      onClick={() => cancelMutation.mutate()}
                      className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Cancel CR
                    </button>
                  )}
                  {isSubmitted && canApprove && (
                    <button
                      type="button"
                      data-testid="approve-cr-btn"
                      disabled={approveMutation.isPending}
                      onClick={() => approveMutation.mutate()}
                      className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {approveMutation.isPending ? 'Approving...' : 'Approve CR (Standalone)'}
                    </button>
                  )}
                </div>
              </div>

              {isSubmitted && canReject && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!rejectReason.trim()) return;
                    rejectMutation.mutate();
                  }}
                  className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4"
                >
                  <input
                    required
                    data-testid="reject-cr-reason"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Rejection reason (required)..."
                    className="min-w-64 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    data-testid="reject-cr-btn"
                    disabled={rejectMutation.isPending || !rejectReason.trim()}
                    className="rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {rejectMutation.isPending ? 'Rejecting...' : 'Reject CR'}
                  </button>
                </form>
              )}
            </section>

            {cr.reconciliationId && (cr.openConflictCount ?? 0) > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
                <p className="font-medium">
                  {cr.openConflictCount} open conflict(s) must be resolved before submitting this
                  Import CR.
                </p>
                <Link
                  href={`/projects/${projectId}/datasets/${datasetId}/reconciliations/${cr.reconciliationId}/conflicts`}
                  className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700"
                >
                  Resolve Conflicts
                </Link>
              </div>
            )}

            {cr.sourceType === ChangeRequestSourceType.IMPORT &&
              isDraft &&
              (cr.deleteCandidateCount ?? 0) > 0 &&
              canUpdate && (
                <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                  <div>
                    <p className="font-semibold">
                      Delete Candidates: {cr.decidedDeleteCandidateCount ?? 0} /{' '}
                      {cr.deleteCandidateCount} decided
                    </p>
                    <p className="text-amber-800">
                      Bulk Action: {cr.bulkDeleteCandidateAction ?? 'None'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="bulk-confirm-delete-btn"
                      disabled={bulkDeleteMutation.isPending}
                      onClick={() =>
                        bulkDeleteMutation.mutate(DeleteCandidateDecision.CONFIRM_DELETE)
                      }
                      className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      Bulk Confirm Delete
                    </button>
                    <button
                      type="button"
                      data-testid="bulk-keep-all-btn"
                      disabled={bulkDeleteMutation.isPending}
                      onClick={() => bulkDeleteMutation.mutate(DeleteCandidateDecision.KEEP)}
                      className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                    >
                      Bulk Keep All
                    </button>
                  </div>
                </section>
              )}

            {cr.sourceType === ChangeRequestSourceType.MANUAL && isDraft && canUpdate && schema && (
              <section
                data-testid="manual-item-editor"
                className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
              >
                <h2 className="text-sm font-semibold text-slate-900">Add Manual Change Item</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    addItemMutation.mutate();
                  }}
                  className="mt-4 space-y-4"
                >
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Change Type
                      </label>
                      <select
                        data-testid="manual-item-type"
                        value={itemChangeType}
                        onChange={(e) => setItemChangeType(e.target.value as ChangeItemType)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value={ChangeItemType.UPDATE}>UPDATE</option>
                        <option value={ChangeItemType.INSERT}>INSERT</option>
                        <option value={ChangeItemType.DELETE}>DELETE</option>
                      </select>
                    </div>

                    {bkColumns.map((col) => (
                      <div key={col}>
                        <label className="block text-xs font-medium text-slate-700">
                          BK: {col}
                        </label>
                        <input
                          required
                          data-testid={`manual-item-bk-${col}`}
                          value={bkInputs[col] ?? ''}
                          onChange={(e) =>
                            setBkInputs((prev) => ({ ...prev, [col]: e.target.value }))
                          }
                          className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    ))}
                  </div>

                  {itemChangeType === ChangeItemType.UPDATE && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Field</label>
                        <select
                          data-testid="manual-item-field"
                          value={selectedFieldName}
                          onChange={(e) => setSelectedFieldName(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          {nonBkFields.map((f) => (
                            <option key={f.name} value={f.name}>
                              {f.name} ({f.dataType})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Proposed Value
                        </label>
                        <input
                          data-testid="manual-item-proposed-value"
                          value={proposedValueInput}
                          onChange={(e) => setProposedValueInput(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  )}

                  {itemChangeType === ChangeItemType.INSERT && (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {nonBkFields.map((f) => (
                        <div key={f.name}>
                          <label className="block text-xs font-medium text-slate-700">
                            {f.name} ({f.dataType})
                          </label>
                          <input
                            data-testid={`manual-item-insert-${f.name}`}
                            value={insertFieldInputs[f.name] ?? ''}
                            onChange={(e) =>
                              setInsertFieldInputs((prev) => ({
                                ...prev,
                                [f.name]: e.target.value,
                              }))
                            }
                            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-64 flex-1">
                      <label className="block text-xs font-medium text-slate-700">
                        Item Reason (optional)
                      </label>
                      <input
                        data-testid="manual-item-reason"
                        value={itemReason}
                        onChange={(e) => setItemReason(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <button
                      type="submit"
                      data-testid="manual-item-add-btn"
                      disabled={addItemMutation.isPending}
                      className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {addItemMutation.isPending ? 'Adding...' : 'Add Item'}
                    </button>
                  </div>
                </form>
              </section>
            )}

            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">
                  Change Items / Field-Level Diff
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter by change type"
                    value={changeTypeFilter}
                    onChange={(e) => {
                      setChangeTypeFilter(
                        e.target.value as 'ALL' | ChangeItemType | ReconciliationClassification,
                      );
                      setPage(1);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    {CHANGE_TYPE_FILTERS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt === 'ALL' ? 'All Change Types' : opt}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={searchBk}
                    onChange={(e) => {
                      setSearchBk(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search Business Key..."
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-800"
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
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Business Key</th>
                      <th className="py-2 pr-3 font-semibold">Type</th>
                      <th className="py-2 pr-3 font-semibold">Diff / Values</th>
                      <th className="py-2 pr-3 font-semibold">Decision / Source</th>
                      <th className="py-2 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {itemsQuery.isLoading ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          Loading items...
                        </td>
                      </tr>
                    ) : items.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          No items found.
                        </td>
                      </tr>
                    ) : (
                      items.map((item, idx) => (
                        <tr
                          key={item.itemId ?? `${item.businessKeyHash}-${idx}`}
                          className="align-top hover:bg-slate-50"
                        >
                          <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">
                            {item.businessKeyDisplay}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                              {item.changeType}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3">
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
                            ) : item.fieldName ? (
                              <div className="font-mono text-[11px]">
                                <span className="font-semibold text-slate-800">
                                  {item.fieldName}:
                                </span>{' '}
                                <span className="text-slate-600">
                                  {formatValue(item.oldValue)}
                                </span>{' '}
                                &rarr;{' '}
                                <span className="font-medium text-slate-900">
                                  {formatValue(item.proposedValue)}
                                </span>
                              </div>
                            ) : (
                              <div className="font-mono text-[11px] text-slate-700">
                                {formatValue(
                                  item.proposedValue ?? item.newValues ?? item.oldValues,
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-[11px] text-slate-600">
                            <div className="font-mono">{item.source}</div>
                            {item.deleteDecision && (
                              <span
                                className={`mt-1 inline-block rounded-full px-2 py-0.5 font-semibold ${
                                  item.deleteDecision === DeleteCandidateDecision.CONFIRM_DELETE
                                    ? 'bg-red-100 text-red-700'
                                    : 'bg-emerald-100 text-emerald-700'
                                }`}
                              >
                                {item.deleteDecision} ({item.deleteDecisionSource})
                              </span>
                            )}
                          </td>
                          <td className="py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {cr.sourceType === ChangeRequestSourceType.MANUAL &&
                                isDraft &&
                                canUpdate &&
                                item.itemId && (
                                  <button
                                    type="button"
                                    data-testid={`delete-cr-item-${item.itemId}`}
                                    disabled={deleteItemMutation.isPending}
                                    onClick={() => deleteItemMutation.mutate(item.itemId!)}
                                    className="rounded border border-red-200 px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50"
                                  >
                                    Delete
                                  </button>
                                )}
                              {cr.sourceType === ChangeRequestSourceType.IMPORT &&
                                isDraft &&
                                canUpdate &&
                                item.changeType ===
                                  ReconciliationClassification.DELETE_CANDIDATE && (
                                  <>
                                    <button
                                      type="button"
                                      data-testid={`decide-delete-confirm-${idx}`}
                                      disabled={individualDeleteMutation.isPending}
                                      onClick={() =>
                                        individualDeleteMutation.mutate({
                                          businessKeyValues: item.businessKeyValues,
                                          decision: DeleteCandidateDecision.CONFIRM_DELETE,
                                        })
                                      }
                                      className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700"
                                    >
                                      Confirm Delete
                                    </button>
                                    <button
                                      type="button"
                                      data-testid={`decide-delete-keep-${idx}`}
                                      disabled={individualDeleteMutation.isPending}
                                      onClick={() =>
                                        individualDeleteMutation.mutate({
                                          businessKeyValues: item.businessKeyValues,
                                          decision: DeleteCandidateDecision.KEEP,
                                        })
                                      }
                                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                    >
                                      Keep
                                    </button>
                                  </>
                                )}
                            </div>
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

            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <h2 className="mb-3 text-base font-semibold text-slate-900">Approvals History</h2>
              <div className="overflow-x-auto">
                <table
                  data-testid="cr-approvals-table"
                  className="w-full border-collapse text-left text-xs"
                >
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Decision</th>
                      <th className="py-2 pr-3 font-semibold">Actor</th>
                      <th className="py-2 pr-3 font-semibold">Reason</th>
                      <th className="py-2 font-semibold">Decided At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(cr.approvals ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-4 text-center text-slate-500">
                          No approval decisions yet.
                        </td>
                      </tr>
                    ) : (
                      (cr.approvals ?? []).map((a) => (
                        <tr key={a.id}>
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
