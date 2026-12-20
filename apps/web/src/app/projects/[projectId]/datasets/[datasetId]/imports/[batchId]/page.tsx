'use client';

import {
  DataBatchStatus,
  Permission,
  ReconciliationStatus,
  type SourceScopeDto,
  ValidationRunStatus,
  ValidationSeverity,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { intakeApi } from '@/lib/intake-api';
import { hasProjectPermission } from '@/lib/rbac';
import { reconciliationApi } from '@/lib/reconciliation-api';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

const NON_TERMINAL_STATUSES = new Set<DataBatchStatus>([
  DataBatchStatus.UPLOADED,
  DataBatchStatus.PROFILING,
  DataBatchStatus.VALIDATING,
]);

const RECONCILIATION_IN_FLIGHT = new Set<ReconciliationStatus>([
  ReconciliationStatus.QUEUED,
  ReconciliationStatus.RUNNING,
]);

function formatBytes(raw: string | number): string {
  const bytes = typeof raw === 'string' ? Number(raw) : raw;
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSourceScope(scope: SourceScopeDto | null): string {
  if (!scope) return 'None';
  if (scope.mode === 'ENTIRE_DATASET') return 'Entire Dataset';
  return scope.conditions
    .map((c) => `${c.field} ${c.op} ${Array.isArray(c.value) ? c.value.join(', ') : String(c.value)}`)
    .join(' AND ');
}

function batchBadgeClass(status: DataBatchStatus): string {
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

function runBadgeClass(status: ValidationRunStatus): string {
  switch (status) {
    case ValidationRunStatus.PASSED:
      return 'bg-emerald-100 text-emerald-700';
    case ValidationRunStatus.FAILED:
    case ValidationRunStatus.SYSTEM_ERROR:
      return 'bg-red-100 text-red-700';
    default:
      return 'bg-indigo-100 text-indigo-700';
  }
}

function reconciliationBadgeClass(status: ReconciliationStatus): string {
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

export default function BatchDetailPage() {
  const { projectId, datasetId, batchId } = useParams<{
    projectId: string;
    datasetId: string;
    batchId: string;
  }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { projects, selectedProjectId, setSelectedProjectId } = useWorkspace();
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [reconciliationError, setReconciliationError] = useState<unknown>(null);

  const project = projects.find((p) => p.id === projectId);
  const canRunReconciliation = hasProjectPermission(
    me,
    projectId,
    Permission.RECONCILIATION_RUN,
    project?.organizationId,
  );
  const canReadReconciliation = hasProjectPermission(
    me,
    projectId,
    Permission.RECONCILIATION_READ,
    project?.organizationId,
  );

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const batchQuery = useQuery({
    queryKey: ['import-batch', batchId],
    queryFn: () => intakeApi.getImport(batchId),
    enabled: Boolean(me && batchId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && NON_TERMINAL_STATUSES.has(status) ? 2500 : false;
    },
  });

  const batch = batchQuery.data;
  const isTerminal = Boolean(batch && !NON_TERMINAL_STATUSES.has(batch.status));

  const profilingQuery = useQuery({
    queryKey: ['import-profiling', batchId],
    queryFn: () => intakeApi.getImportProfiling(batchId),
    enabled: Boolean(me && batchId),
    refetchInterval: () => (batch && NON_TERMINAL_STATUSES.has(batch.status) ? 2500 : false),
  });

  useEffect(() => {
    if (isTerminal) {
      void queryClient.invalidateQueries({ queryKey: ['import-profiling', batchId] });
    }
  }, [isTerminal, batchId, queryClient]);

  const downloadMutation = useMutation({
    mutationFn: () => intakeApi.downloadErrorReport(batchId),
    onSuccess: () => setDownloadError(null),
    onError: (err) => setDownloadError(err),
  });

  const reconciliationsQuery = useQuery({
    queryKey: ['batch-reconciliations', batchId],
    queryFn: () => reconciliationApi.listBatchReconciliations(batchId, { page: 1, limit: 20 }),
    enabled: Boolean(me && batchId && canReadReconciliation),
    refetchInterval: (query) => {
      const items = query.state.data?.data ?? [];
      return items.some((r) => RECONCILIATION_IN_FLIGHT.has(r.status)) ? 2500 : false;
    },
  });

  const triggerReconciliationMutation = useMutation({
    mutationFn: () => reconciliationApi.triggerReconciliation(batchId),
    onSuccess: async (res) => {
      setReconciliationError(null);
      await queryClient.invalidateQueries({ queryKey: ['batch-reconciliations', batchId] });
      router.push(
        `/projects/${projectId}/datasets/${datasetId}/reconciliations/${res.resourceId}`,
      );
    },
    onError: (err) => setReconciliationError(err),
  });

  const profile = profilingQuery.data;
  const run = batch?.latestValidationRun;
  const reconciliations = reconciliationsQuery.data?.data ?? [];

  return (
    <AppShell
      title={batch ? `Batch ${batch.originalFileName}` : 'Batch Inspection'}
      subtitle="Column profiling statistics and schema validation breakdown"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/projects/${projectId}/datasets/${datasetId}/imports`}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
          >
            &larr; Back to Imports
          </Link>
          {batch && !isTerminal && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">
              <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-600" />
              Processing ({batch.status})
            </span>
          )}
        </div>

        <ErrorAlert
          error={
            downloadError ??
            reconciliationError ??
            batchQuery.error ??
            profilingQuery.error ??
            reconciliationsQuery.error
          }
          testId="batch-detail-error"
        />

        {batch && (
          <>
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-slate-900">
                      {batch.originalFileName}
                    </h2>
                    <span
                      data-testid="batch-detail-status"
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${batchBadgeClass(batch.status)}`}
                    >
                      {batch.status}
                    </span>
                  </div>
                  <div className="grid gap-x-6 gap-y-1 text-xs text-slate-600 sm:grid-cols-2 lg:grid-cols-3">
                    <p>
                      Format: <span className="font-medium text-slate-900">{batch.fileFormat}</span>
                    </p>
                    <p>
                      Size:{' '}
                      <span className="font-medium text-slate-900">
                        {formatBytes(batch.fileSizeBytes)}
                      </span>
                    </p>
                    <p>
                      Import Mode:{' '}
                      <span className="font-mono font-medium text-slate-900">
                        {batch.importMode}
                      </span>
                    </p>
                    <p>
                      Source Scope:{' '}
                      <span className="font-medium text-slate-900">
                        {formatSourceScope(batch.sourceScope)}
                      </span>
                    </p>
                    <p className="sm:col-span-2">
                      SHA-256:{' '}
                      <span className="font-mono text-[11px] text-slate-800">
                        {batch.fileChecksum}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {batch.status === DataBatchStatus.VALID && canRunReconciliation && (
                    <button
                      type="button"
                      data-testid="run-reconciliation-button"
                      disabled={triggerReconciliationMutation.isPending}
                      onClick={() => triggerReconciliationMutation.mutate()}
                      className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {triggerReconciliationMutation.isPending
                        ? 'Starting Reconciliation...'
                        : 'Run Reconciliation'}
                    </button>
                  )}
                  {batch.status === DataBatchStatus.INVALID && run?.hasErrorReport && (
                    <button
                      type="button"
                      data-testid="detail-download-error-report"
                      disabled={downloadMutation.isPending}
                      onClick={() => downloadMutation.mutate()}
                      className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                    >
                      {downloadMutation.isPending ? 'Downloading...' : 'Download Error Report (CSV)'}
                    </button>
                  )}
                </div>
              </div>
            </section>

            <section
              data-testid="profiling-section"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
            >
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900">Data Profiling</h2>
                <span className="text-xs text-slate-500">
                  {profile
                    ? `Profiled at ${new Date(profile.profiledAt).toLocaleString()}`
                    : 'Profiling pending...'}
                </span>
              </div>

              <div className="mb-5 grid gap-4 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">Total Records</p>
                  <p
                    data-testid="profile-total-records"
                    className="mt-1 text-2xl font-bold text-slate-900"
                  >
                    {profile ? profile.totalRecords : '—'}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">Duplicate Business Keys</p>
                  <p
                    data-testid="profile-duplicate-bk"
                    className="mt-1 text-2xl font-bold text-slate-900"
                  >
                    {profile ? profile.duplicateBkCount : '—'}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table
                  data-testid="column-stats-table"
                  className="w-full border-collapse text-left text-xs"
                >
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Column Name</th>
                      <th className="py-2 pr-3 font-semibold">Declared Type</th>
                      <th className="py-2 pr-3 font-semibold">Inferred Type</th>
                      <th className="py-2 pr-3 font-semibold">File Header</th>
                      <th className="py-2 pr-3 font-semibold">Nulls</th>
                      <th className="py-2 pr-3 font-semibold">Distinct</th>
                      <th className="py-2 pr-3 font-semibold">Min / Max</th>
                      <th className="py-2 pr-3 font-semibold">Invalid Formats</th>
                      <th className="py-2 font-semibold">Sample Values</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {!profile || profile.columnStats.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-6 text-center text-slate-500">
                          {profile ? 'No column statistics recorded.' : 'Waiting for profiling...'}
                        </td>
                      </tr>
                    ) : (
                      profile.columnStats.map((col) => (
                        <tr key={col.columnName} className="hover:bg-slate-50">
                          <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">
                            {col.columnName}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-700">
                            {col.declaredDataType ?? '—'}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-700">
                            {col.inferredDataType}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                col.presentInFile
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-red-100 text-red-700'
                              }`}
                            >
                              {col.presentInFile ? 'Present' : 'Missing'}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-700">{col.nullCount}</td>
                          <td className="py-2.5 pr-3 text-slate-700">{col.distinctCount}</td>
                          <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-700">
                            {col.minValue ?? '—'} / {col.maxValue ?? '—'}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-700">{col.invalidFormatCount}</td>
                          <td className="py-2.5 font-mono text-[11px] text-slate-600">
                            {col.sampleValues.length > 0 ? col.sampleValues.join(', ') : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section
              data-testid="validation-section"
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
            >
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-slate-900">Validation Result</h2>
                <span
                  data-testid="validation-run-status"
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    run ? runBadgeClass(run.status) : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {run ? run.status : 'PENDING'}
                </span>
              </div>

              <div className="mb-5 grid gap-4 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">Total Errors</p>
                  <p
                    data-testid="validation-total-errors"
                    className="mt-1 text-2xl font-bold text-red-700"
                  >
                    {run ? (run.errorSummary?.totalErrors ?? run.errorCount) : 0}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-medium text-slate-500">Total Warnings</p>
                  <p
                    data-testid="validation-total-warnings"
                    className="mt-1 text-2xl font-bold text-amber-700"
                  >
                    {run ? (run.errorSummary?.totalWarnings ?? 0) : 0}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table
                  data-testid="validation-rules-breakdown"
                  className="w-full border-collapse text-left text-xs"
                >
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Rule Code &amp; Version</th>
                      <th className="py-2 pr-3 font-semibold">Rule Type</th>
                      <th className="py-2 pr-3 font-semibold">Field</th>
                      <th className="py-2 pr-3 font-semibold">Severity</th>
                      <th className="py-2 pr-3 font-semibold">Count</th>
                      <th className="py-2 font-semibold">Sample Messages</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {!run?.errorSummary || run.errorSummary.byRule.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-500">
                          {run ? 'No validation rule violations recorded.' : 'Waiting for validation...'}
                        </td>
                      </tr>
                    ) : (
                      run.errorSummary.byRule.map((r, idx) => (
                        <tr
                          key={`${r.ruleCode}-${r.fieldName ?? 'row'}-${idx}`}
                          className="hover:bg-slate-50"
                        >
                          <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">
                            {r.ruleCode}
                            {r.ruleVersion !== null ? ` v${r.ruleVersion}` : ''}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-700">{r.ruleType}</td>
                          <td className="py-2.5 pr-3 font-mono text-slate-700">
                            {r.fieldName ?? '—'}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                r.severity === ValidationSeverity.ERROR
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {r.severity}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-semibold text-slate-900">{r.count}</td>
                          <td className="py-2.5 text-slate-600">
                            {r.sampleMessages.length > 0 ? (
                              <ul className="list-disc space-y-0.5 pl-4">
                                {r.sampleMessages.map((msg, mIdx) => (
                                  <li key={mIdx}>{msg}</li>
                                ))}
                              </ul>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
            {canReadReconciliation && (
              <section
                data-testid="batch-reconciliations-section"
                className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
              >
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-slate-900">Reconciliation Runs</h2>
                  <span className="text-xs text-slate-500">
                    {reconciliationsQuery.isLoading
                      ? 'Loading...'
                      : `${reconciliations.length} run${reconciliations.length === 1 ? '' : 's'}`}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-3 font-semibold">Run ID</th>
                        <th className="py-2 pr-3 font-semibold">Status</th>
                        <th className="py-2 pr-3 font-semibold">
                          INS / UPD / DEL / UNCH / CONF
                        </th>
                        <th className="py-2 pr-3 font-semibold">Import CR</th>
                        <th className="py-2 pr-3 font-semibold">Created</th>
                        <th className="py-2 text-right font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {reconciliations.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-slate-500">
                            No reconciliation runs triggered for this batch yet.
                          </td>
                        </tr>
                      ) : (
                        reconciliations.map((r) => (
                          <tr key={r.id} className="hover:bg-slate-50">
                            <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">
                              #{r.id}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${reconciliationBadgeClass(r.status)}`}
                              >
                                {r.status}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-700">
                              {r.insertCount} / {r.updateCount} / {r.deleteCandidateCount} /{' '}
                              {r.unchangedCount} / {r.conflictCount}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-700">
                              {r.changeRequestId ? (
                                <span className="font-mono">
                                  #{r.changeRequestId}
                                  {r.changeRequest ? ` (${r.changeRequest.status})` : ''}
                                </span>
                              ) : r.noChange ? (
                                <span className="text-slate-500">No change</span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-600">
                              {new Date(r.createdAt).toLocaleString()}
                            </td>
                            <td className="py-2.5 text-right">
                              <Link
                                href={`/projects/${projectId}/datasets/${datasetId}/reconciliations/${r.id}`}
                                data-testid={`view-reconciliation-${r.id}`}
                                className="font-medium text-indigo-600 hover:text-indigo-800 hover:underline"
                              >
                                View Diff &rarr;
                              </Link>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
