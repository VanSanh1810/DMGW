'use client';

import {
  ChangeRequestStatus,
  Permission,
  type ReconciliationConflictDto,
  ReconciliationConflictStatus,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { hasProjectPermission } from '@/lib/rbac';
import { reconciliationApi } from '@/lib/reconciliation-api';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

function formatDisplayValue(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function formatInputValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function formatBusinessKey(bk: Record<string, unknown>): string {
  return Object.entries(bk)
    .map(([k, v]) => `${k}=${formatDisplayValue(v)}`)
    .join(' | ');
}

interface ConflictCardProps {
  conflict: ReconciliationConflictDto;
  canEdit: boolean;
  isSubmitting: boolean;
  onResolve: (payload: {
    conflictId: string;
    resolutionValue: unknown;
    resolutionReason: string;
  }) => void;
}

function ConflictCard({ conflict, canEdit, isSubmitting, onResolve }: ConflictCardProps) {
  const isResolved = conflict.status === ReconciliationConflictStatus.RESOLVED;
  const [valueText, setValueText] = useState<string>(() =>
    isResolved ? formatInputValue(conflict.resolutionValue) : '',
  );
  const [pickedRaw, setPickedRaw] = useState<{ active: boolean; value: unknown }>(() =>
    isResolved ? { active: true, value: conflict.resolutionValue } : { active: false, value: null },
  );
  const [reason, setReason] = useState<string>(() => conflict.resolutionReason ?? '');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (conflict.status === ReconciliationConflictStatus.RESOLVED) {
      setValueText(formatInputValue(conflict.resolutionValue));
      setPickedRaw({ active: true, value: conflict.resolutionValue });
      setReason(conflict.resolutionReason ?? '');
    }
  }, [conflict.status, conflict.resolutionValue, conflict.resolutionReason, conflict.resolvedAt]);

  const applyQuickPick = (val: unknown) => {
    setPickedRaw({ active: true, value: val });
    setValueText(formatInputValue(val));
    setValidationError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setValidationError('Resolution reason is required.');
      return;
    }
    setValidationError(null);
    const resolutionValue = pickedRaw.active ? pickedRaw.value : valueText;
    onResolve({
      conflictId: conflict.id,
      resolutionValue,
      resolutionReason: trimmedReason,
    });
  };

  const hasExistingProposed =
    conflict.existingProposedValue !== null && conflict.existingProposedValue !== undefined;

  return (
    <article
      data-testid={`conflict-card-${conflict.id}`}
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-mono font-semibold text-slate-900">
            {formatBusinessKey(conflict.businessKeyValues)}
          </span>
          <span className="text-slate-400">/</span>
          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono font-semibold text-slate-800">
            {conflict.fieldName}
          </span>
        </div>
        <span
          data-testid={`conflict-status-${conflict.id}`}
          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            isResolved ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'
          }`}
        >
          {conflict.status}
        </span>
      </div>

      <div className="mt-3 grid gap-3 text-xs sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <p className="font-medium text-slate-500">Current Value</p>
          <p className="mt-1 break-all font-mono text-slate-900">
            {formatDisplayValue(conflict.currentValue)}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <p className="font-medium text-slate-500">Incoming Value</p>
          <p className="mt-1 break-all font-mono text-slate-900">
            {formatDisplayValue(conflict.incomingValue)}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <p className="font-medium text-slate-500">Existing Proposed Value</p>
          <p className="mt-1 break-all font-mono text-slate-900">
            {formatDisplayValue(conflict.existingProposedValue)}
          </p>
        </div>
      </div>

      {isResolved && (
        <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-slate-700">
          <div className="grid gap-2 sm:grid-cols-3">
            <p>
              Resolution Value:{' '}
              <span className="font-mono font-semibold text-slate-900">
                {formatDisplayValue(conflict.resolutionValue)}
              </span>
            </p>
            <p>
              Resolution Reason:{' '}
              <span className="font-medium text-slate-900">{conflict.resolutionReason ?? '—'}</span>
            </p>
            <p>
              Resolved At:{' '}
              <span className="font-medium text-slate-900">
                {conflict.resolvedAt ? new Date(conflict.resolvedAt).toLocaleString() : '—'}
              </span>
            </p>
          </div>
          {conflict.previousState && (
            <p className="mt-2 border-t border-emerald-200 pt-2 text-[11px] text-slate-600">
              Previous State: <span className="font-semibold">{conflict.previousState.status}</span>{' '}
              | value:{' '}
              <span className="font-mono">
                {formatDisplayValue(conflict.previousState.resolutionValue)}
              </span>{' '}
              | reason: <span>{conflict.previousState.resolutionReason ?? '—'}</span>
            </p>
          )}
        </div>
      )}

      {canEdit && (
        <form onSubmit={handleSubmit} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-slate-500">Quick pick:</span>
            <button
              type="button"
              onClick={() => applyQuickPick(conflict.currentValue)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
            >
              Use Current
            </button>
            <button
              type="button"
              onClick={() => applyQuickPick(conflict.incomingValue)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
            >
              Use Incoming
            </button>
            {hasExistingProposed && (
              <button
                type="button"
                onClick={() => applyQuickPick(conflict.existingProposedValue)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                Use Existing Proposed
              </button>
            )}
            <button
              type="button"
              onClick={() => applyQuickPick(null)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
            >
              Set Null
            </button>
            {pickedRaw.active && pickedRaw.value === null && (
              <span className="rounded bg-amber-100 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-800">
                Value set to null
              </span>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Resolution Value
              </label>
              <input
                type="text"
                data-testid={`conflict-value-input-${conflict.id}`}
                value={valueText}
                onChange={(e) => {
                  setValueText(e.target.value);
                  setPickedRaw({ active: false, value: null });
                }}
                placeholder={
                  pickedRaw.active && pickedRaw.value === null
                    ? 'null (explicit)'
                    : 'Enter resolved value...'
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Resolution Reason *
              </label>
              <input
                type="text"
                data-testid={`conflict-reason-input-${conflict.id}`}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setValidationError(null);
                }}
                placeholder="Explain why this value was chosen..."
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>

          {validationError && <p className="text-xs font-medium text-red-600">{validationError}</p>}

          <div className="flex justify-end">
            <button
              type="submit"
              data-testid={`resolve-conflict-submit-${conflict.id}`}
              disabled={isSubmitting}
              className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {isSubmitting
                ? 'Saving...'
                : isResolved
                  ? 'Update Resolution'
                  : 'Resolve Conflict'}
            </button>
          </div>
        </form>
      )}
    </article>
  );
}

export default function ReconciliationConflictsPage() {
  const { projectId, datasetId, reconciliationId } = useParams<{
    projectId: string;
    datasetId: string;
    reconciliationId: string;
  }>();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { projects, selectedProjectId, setSelectedProjectId } = useWorkspace();

  const [statusFilter, setStatusFilter] = useState<'ALL' | ReconciliationConflictStatus>('ALL');
  const [page, setPage] = useState(1);
  const [resolveError, setResolveError] = useState<unknown>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const project = projects.find((p) => p.id === projectId);
  const canResolve = hasProjectPermission(
    me,
    projectId,
    Permission.CONFLICT_RESOLVE,
    project?.organizationId,
  );

  const recQuery = useQuery({
    queryKey: ['reconciliation', reconciliationId],
    queryFn: () => reconciliationApi.getReconciliation(reconciliationId),
    enabled: Boolean(me && reconciliationId),
  });

  const conflictsQuery = useQuery({
    queryKey: ['reconciliation-conflicts', reconciliationId, statusFilter, page],
    queryFn: () =>
      reconciliationApi.listConflicts(reconciliationId, {
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        page,
        limit: 50,
      }),
    enabled: Boolean(me && reconciliationId),
  });

  const resolveMutation = useMutation({
    mutationFn: (item: {
      conflictId: string;
      resolutionValue: unknown;
      resolutionReason: string;
    }) => reconciliationApi.resolveConflicts(reconciliationId, { resolutions: [item] }),
    onSuccess: async () => {
      setResolveError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['reconciliation-conflicts', reconciliationId] }),
        queryClient.invalidateQueries({ queryKey: ['reconciliation', reconciliationId] }),
        queryClient.invalidateQueries({ queryKey: ['reconciliation-items', reconciliationId] }),
      ]);
    },
    onError: (err) => setResolveError(err),
  });

  const rec = recQuery.data;
  const isDraftCr = rec?.changeRequest?.status === ChangeRequestStatus.DRAFT;
  const canEditConflicts = Boolean(canResolve && isDraftCr);
  const conflicts = conflictsQuery.data?.data ?? [];
  const meta = conflictsQuery.data?.meta;

  return (
    <AppShell
      title={`Conflict Resolution — Reconciliation #${reconciliationId}`}
      subtitle="Review and resolve field-level competing changes before submitting the Import Change Request"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/projects/${projectId}/datasets/${datasetId}/reconciliations/${reconciliationId}`}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
          >
            &larr; Back to Reconciliation #{reconciliationId}
          </Link>

          <div className="flex items-center gap-2">
            <label htmlFor="conflict-status-filter" className="text-xs font-medium text-slate-600">
              Status:
            </label>
            <select
              id="conflict-status-filter"
              data-testid="conflict-status-filter"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'ALL' | ReconciliationConflictStatus);
                setPage(1);
              }}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="ALL">All</option>
              <option value={ReconciliationConflictStatus.OPEN}>OPEN</option>
              <option value={ReconciliationConflictStatus.RESOLVED}>RESOLVED</option>
            </select>
          </div>
        </div>

        <ErrorAlert
          error={resolveError ?? recQuery.error ?? conflictsQuery.error}
          testId="conflicts-error"
        />

        {!canResolve ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
            Read-only view — you do not have <code>conflict:resolve</code> permission.
          </div>
        ) : (
          rec &&
          !isDraftCr && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
              Conflicts are locked because the linked Change Request is no longer DRAFT.
            </div>
          )
        )}

        <div data-testid="conflicts-list" className="space-y-4">
          {conflictsQuery.isLoading ? (
            <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
              Loading conflicts...
            </p>
          ) : conflicts.length === 0 ? (
            <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
              No conflicts found for the selected filter.
            </p>
          ) : (
            conflicts.map((c) => (
              <ConflictCard
                key={c.id}
                conflict={c}
                canEdit={canEditConflicts}
                isSubmitting={
                  resolveMutation.isPending && resolveMutation.variables?.conflictId === c.id
                }
                onResolve={(payload) => resolveMutation.mutate(payload)}
              />
            ))
          )}
        </div>

        {meta && meta.totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              Page {meta.page} of {meta.totalPages} ({meta.total} total)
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
      </div>
    </AppShell>
  );
}
