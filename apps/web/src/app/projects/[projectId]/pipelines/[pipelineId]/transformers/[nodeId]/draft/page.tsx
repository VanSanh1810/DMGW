'use client';

import {
  ErrorCode,
  Permission,
  type PublishDraftResponseDto,
  type RejectDraftResponseDto,
  type StaleTargetDatasetDto,
  type TransformationDraftOutputValidationSummaryDto,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useMemo, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { ApiClientError } from '@/lib/api-client';
import { pipelineApi } from '@/lib/pipeline-api';
import { hasProjectPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function formatCellValue(val: unknown): React.ReactNode {
  if (val === null || val === undefined) {
    return (
      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-400">
        NULL
      </span>
    );
  }
  if (typeof val === 'object') {
    return <span className="font-mono text-xs text-slate-700">{JSON.stringify(val)}</span>;
  }
  if (typeof val === 'boolean') {
    return <span className="font-mono text-xs text-slate-800">{val ? 'true' : 'false'}</span>;
  }
  return <span className="text-slate-900">{String(val)}</span>;
}

function parseValidationSummary(
  summary: TransformationDraftOutputValidationSummaryDto | Record<string, unknown> | null,
): { passed: boolean; errorCount: number; warningCount: number } | null {
  if (!summary || typeof summary !== 'object') return null;
  const s = summary as Record<string, unknown>;
  const errorCount = typeof s.errorCount === 'number' ? s.errorCount : 0;
  const warningCount = typeof s.warningCount === 'number' ? s.warningCount : 0;
  const passed = typeof s.passed === 'boolean' ? s.passed : errorCount === 0;
  return { passed, errorCount, warningCount };
}

function parseChangedTargetsFromError(err: unknown): StaleTargetDatasetDto[] | null {
  if (!(err instanceof ApiClientError) || err.code !== ErrorCode.TARGET_VERSION_CHANGED) {
    return null;
  }
  const raw = err.details?.changedTargets;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      outputName: typeof item.outputName === 'string' ? item.outputName : String(item.targetDatasetId ?? ''),
      targetDatasetId: String(item.targetDatasetId ?? ''),
      targetDatasetCode: typeof item.targetDatasetCode === 'string' ? item.targetDatasetCode : undefined,
      targetDatasetName: typeof item.targetDatasetName === 'string' ? item.targetDatasetName : undefined,
      expectedBaseVersionId:
        item.expectedBaseVersionId === null || item.expectedBaseVersionId === undefined
          ? null
          : String(item.expectedBaseVersionId),
      currentVersionId:
        item.currentVersionId === null || item.currentVersionId === undefined
          ? null
          : String(item.currentVersionId),
    }));
}

export default function TransformationDraftReviewPage() {
  const { projectId, pipelineId, nodeId } = useParams<{
    projectId: string;
    pipelineId: string;
    nodeId: string;
  }>();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId } = useWorkspace();

  const [selectedOutputName, setSelectedOutputName] = useState<string | null>(null);
  const [previewPage, setPreviewPage] = useState(1);
  const [rejectReason, setRejectReason] = useState('');
  const [publishResult, setPublishResult] = useState<PublishDraftResponseDto | null>(null);
  const [rejectResult, setRejectResult] = useState<RejectDraftResponseDto | null>(null);
  const [staleTargetsOverride, setStaleTargetsOverride] = useState<StaleTargetDatasetDto[] | null>(
    null,
  );
  const [actionError, setActionError] = useState<unknown>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const canPublish = hasProjectPermission(me, projectId, Permission.TRANSFORM_PUBLISH);
  const canReject = hasProjectPermission(me, projectId, Permission.TRANSFORM_REJECT_DRAFT);

  const draftQuery = useQuery({
    queryKey: ['transformer-draft', nodeId],
    queryFn: () => pipelineApi.getCurrentDraft(nodeId),
    enabled: Boolean(me && nodeId),
  });

  const draft = draftQuery.data ?? null;

  useEffect(() => {
    if (!draft || draft.outputs.length === 0) {
      setSelectedOutputName(null);
      return;
    }
    setSelectedOutputName((prev) =>
      prev && draft.outputs.some((o) => o.outputName === prev)
        ? prev
        : (draft.outputs[0]?.outputName ?? null),
    );
  }, [draft]);

  const previewQuery = useQuery({
    queryKey: ['draft-output-preview', nodeId, draft?.id, selectedOutputName, previewPage],
    queryFn: () =>
      pipelineApi.queryDraftOutputRows(nodeId, selectedOutputName!, {
        page: previewPage,
        limit: 20,
      }),
    enabled: Boolean(me && draft && selectedOutputName),
  });

  const publishMutation = useMutation({
    mutationFn: (acknowledgedTargetVersions?: Record<string, string | null>) =>
      pipelineApi.publishDraft(nodeId, {
        expectedDraftId: draft?.id,
        ...(acknowledgedTargetVersions ? { acknowledgedTargetVersions } : {}),
      }),
    onSuccess: (res) => {
      setPublishResult(res);
      setRejectResult(null);
      setStaleTargetsOverride(null);
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ['transformer-draft', nodeId] });
      queryClient.invalidateQueries({ queryKey: ['pipeline-graph', pipelineId] });
      queryClient.invalidateQueries({ queryKey: ['dataset-versions'] });
    },
    onError: (err) => {
      const changed = parseChangedTargetsFromError(err);
      if (changed) {
        setStaleTargetsOverride(changed);
        queryClient.invalidateQueries({ queryKey: ['transformer-draft', nodeId] });
      }
      setActionError(err);
    },
  });

  const rejectMutation = useMutation({
    mutationFn: () =>
      pipelineApi.rejectDraft(nodeId, {
        reason: rejectReason.trim() || undefined,
        expectedDraftId: draft?.id,
      }),
    onSuccess: (res) => {
      setRejectResult(res);
      setPublishResult(null);
      setRejectReason('');
      setStaleTargetsOverride(null);
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ['transformer-draft', nodeId] });
      queryClient.invalidateQueries({ queryKey: ['pipeline-graph', pipelineId] });
    },
    onError: (err) => {
      setActionError(err);
    },
  });

  const effectiveStaleTargets = useMemo(
    () => staleTargetsOverride ?? draft?.staleTargetDatasets ?? [],
    [staleTargetsOverride, draft?.staleTargetDatasets],
  );

  const hasSchemaMismatch = (draft?.schemaMismatchTargets.length ?? 0) > 0;
  const previewData = previewQuery.data?.data;
  const previewMeta = previewQuery.data?.meta;

  function handleConfirmPublishStale() {
    const acknowledged: Record<string, string | null> = {};
    for (const target of effectiveStaleTargets) {
      acknowledged[target.targetDatasetId] = target.currentVersionId;
    }
    publishMutation.mutate(acknowledged);
  }

  return (
    <AppShell
      title="Transformation Draft Review & Publish"
      subtitle="Review validated multi-output draft artifacts before atomically publishing dataset versions"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-4">
          <Link
            href={`/projects/${projectId}/pipelines/${pipelineId}/transformers/${nodeId}`}
            className="text-xs font-medium text-indigo-600 hover:underline"
          >
            &larr; Back to Workbench
          </Link>
          <Link
            href={`/projects/${projectId}/pipelines/${pipelineId}`}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
          >
            Pipeline DAG
          </Link>
        </div>

        <ErrorAlert error={draftQuery.error ?? previewQuery.error ?? actionError} />

        {publishResult && (
          <div
            data-testid="publish-success-banner"
            className="space-y-3 rounded-xl border border-emerald-300 bg-emerald-50 p-5 text-sm text-emerald-900"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">
                Draft published atomically as Execution #{publishResult.execution.id}.
              </p>
              <Link
                href={`/projects/${projectId}/executions/${publishResult.execution.id}`}
                data-testid="published-execution-link"
                className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                View Execution Detail &rarr;
              </Link>
            </div>
            <div className="space-y-1">
              <p className="text-xs font-medium text-emerald-800">Published Dataset Versions:</p>
              <div className="flex flex-wrap gap-2">
                {publishResult.publishedOutputs.map((out) => (
                  <Link
                    key={out.outputName}
                    href={`/projects/${projectId}/datasets/${out.datasetId}/versions/${out.datasetVersionId}`}
                    data-testid={`published-version-link-${out.outputName}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    <span className="font-mono">{out.outputName}</span>
                    <span>&rarr; v{out.versionNumber}</span>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        )}

        {rejectResult && (
          <div
            data-testid="reject-success-banner"
            className="rounded-xl border border-slate-300 bg-slate-100 px-4 py-3 text-sm text-slate-800"
          >
            Draft <span className="font-mono font-semibold">#{rejectResult.deletedDraftId}</span>{' '}
            was rejected and deleted ({rejectResult.queuedCleanupCount} artifact
            {rejectResult.queuedCleanupCount === 1 ? '' : 's'} queued for cleanup).
          </div>
        )}

        {draftQuery.isLoading && <p className="text-sm text-slate-500">Loading active draft...</p>}

        {!draftQuery.isLoading && !draft && (
          <section
            data-testid="no-draft-state"
            className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center"
          >
            <h2 className="text-base font-semibold text-slate-900">No Active Draft</h2>
            <p className="mt-1 text-sm text-slate-600">
              There is currently no active Transformation Draft for this transformer node. Run
              Execute in the Workbench to generate a validated Draft for review.
            </p>
            <Link
              href={`/projects/${projectId}/pipelines/${pipelineId}/transformers/${nodeId}`}
              className="mt-4 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Open Transformation Workbench
            </Link>
          </section>
        )}

        {draft && (
          <>
            {/* Header Metadata */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-mono text-base font-bold text-slate-900">
                    Draft #{draft.id}
                  </h2>
                  <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-xs font-medium text-indigo-700">
                    v{draft.transformationVersionNumber ?? draft.transformationVersionId}
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                    {draft.runtimeImageTag}
                  </span>
                </div>
                <span className="text-xs text-slate-500">
                  Source Run <span className="font-mono">#{draft.sourceRunId}</span>
                </span>
              </div>

              <dl className="grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-slate-500">Created By</dt>
                  <dd className="mt-0.5 text-slate-900">
                    {draft.createdByName ?? `#${draft.createdBy}`}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Created At</dt>
                  <dd className="mt-0.5 text-slate-900">{formatDateTime(draft.createdAt)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Dependencies</dt>
                  <dd className="mt-1 flex flex-wrap gap-1">
                    {Object.keys(draft.dependencyManifest).length > 0 ? (
                      Object.entries(draft.dependencyManifest).map(([pkg, ver]) => (
                        <span
                          key={pkg}
                          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700"
                        >
                          {pkg}=={ver}
                        </span>
                      ))
                    ) : (
                      <span className="text-slate-400">None</span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Parameters</dt>
                  <dd className="mt-0.5 font-mono text-slate-800">
                    {draft.parameters && Object.keys(draft.parameters).length > 0
                      ? JSON.stringify(draft.parameters)
                      : 'None'}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Schema Mismatch Blocking Alert */}
            {hasSchemaMismatch && (
              <div
                role="alert"
                data-testid="draft-schema-mismatch-alert"
                className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900"
              >
                <p className="font-semibold">
                  Publish Blocked: Target Dataset Active Schema Mismatch
                </p>
                <p className="mt-1 text-xs text-red-800">
                  One or more target datasets changed their Active Schema since this Draft was
                  created. Re-run Execute against the current schema before publishing.
                </p>
                <ul className="mt-2 list-disc pl-5 font-mono text-xs text-red-800">
                  {draft.schemaMismatchTargets.map((m) => (
                    <li key={`${m.outputName}-${m.targetDatasetId}`}>
                      {m.outputName} (Dataset #{m.targetDatasetId}): validated schema #
                      {m.validatedSchemaVersionId} &rarr; active schema #
                      {m.currentActiveSchemaVersionId ?? 'None'}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* SM-3B Stale Target Confirmation Panel */}
            {effectiveStaleTargets.length > 0 && (
              <div
                data-testid="stale-target-confirm-panel"
                className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950"
              >
                <div>
                  <p className="font-semibold">
                    Target Dataset Version Changed Since Draft Creation (SM-3B Confirmation Required)
                  </p>
                  <p className="mt-0.5 text-xs text-amber-800">
                    Publishing will supersede the newer version on the listed target dataset(s).
                    Review carefully before confirming.
                  </p>
                </div>
                <ul className="space-y-1 font-mono text-xs text-amber-900">
                  {effectiveStaleTargets.map((t) => (
                    <li key={`${t.outputName}-${t.targetDatasetId}`}>
                      {t.outputName} ({t.targetDatasetCode ?? t.targetDatasetName ?? `#${t.targetDatasetId}`}
                      ): base {t.expectedBaseVersionId ? `#${t.expectedBaseVersionId}` : 'None'}{' '}
                      &rarr; current {t.currentVersionId ? `#${t.currentVersionId}` : 'None'}
                    </li>
                  ))}
                </ul>
                {canPublish && (
                  <button
                    type="button"
                    data-testid="confirm-publish-stale-btn"
                    disabled={hasSchemaMismatch || publishMutation.isPending}
                    onClick={handleConfirmPublishStale}
                    className="rounded-lg bg-amber-700 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                  >
                    {publishMutation.isPending ? 'Publishing...' : 'Confirm & Publish Anyway'}
                  </button>
                )}
              </div>
            )}

            {/* Inputs Section */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-3">
              <h2 className="text-base font-semibold text-slate-900">Pinned Inputs</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm" data-testid="draft-inputs-table">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">Input Key</th>
                      <th className="py-2 pr-4">Dataset</th>
                      <th className="py-2 pr-4">Version</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {draft.inputs.map((inp) => (
                      <tr key={inp.id}>
                        <td className="py-2 pr-4 font-mono font-semibold text-slate-900">
                          {inp.inputName}
                        </td>
                        <td className="py-2 pr-4 text-slate-700">
                          {inp.datasetCode ? `${inp.datasetCode} — ` : ''}
                          {inp.datasetName ?? `Dataset #${inp.datasetId}`}
                        </td>
                        <td className="py-2 pr-4 font-mono">
                          <Link
                            href={`/projects/${projectId}/datasets/${inp.datasetId}/versions/${inp.datasetVersionId}`}
                            className="text-indigo-600 hover:underline"
                          >
                            v{inp.datasetVersionNumber ?? inp.datasetVersionId}
                          </Link>
                        </td>
                        <td className="py-2">
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                            {inp.datasetVersionStatus ?? '—'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Outputs Section */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
              <h2 className="text-base font-semibold text-slate-900">
                Draft Outputs ({draft.outputs.length})
              </h2>
              <div className="grid gap-3 md:grid-cols-2" data-testid="draft-outputs-list">
                {draft.outputs.map((out) => {
                  const selected = out.outputName === selectedOutputName;
                  const valSum = parseValidationSummary(out.validationSummary);
                  return (
                    <button
                      key={out.id}
                      type="button"
                      onClick={() => {
                        setSelectedOutputName(out.outputName);
                        setPreviewPage(1);
                      }}
                      className={`rounded-xl border p-4 text-left transition ${
                        selected
                          ? 'border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-500'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900">
                          {out.outputName}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {valSum && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                valSum.passed
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-red-100 text-red-700'
                              }`}
                            >
                              {valSum.passed
                                ? `Valid${valSum.warningCount > 0 ? ` (${valSum.warningCount} warn)` : ''}`
                                : `${valSum.errorCount} errors`}
                            </span>
                          )}
                          {out.isTargetVersionChanged && (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                              TARGET CHANGED
                            </span>
                          )}
                          {out.isSchemaMismatched && (
                            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                              SCHEMA MISMATCH
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        Target:{' '}
                        <span className="font-medium text-slate-800">
                          {out.targetDatasetCode ? `${out.targetDatasetCode} — ` : ''}
                          {out.targetDatasetName ?? `Dataset #${out.targetDatasetId}`}
                        </span>
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                        <span className="font-mono">{out.recordCount.toLocaleString()} rows</span>
                        <span className="font-mono" title={out.contentHash}>
                          sha256:{out.contentHash.slice(0, 12)}&hellip;
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Output Data Preview */}
              {selectedOutputName && (
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Output Data Preview:{' '}
                      <span className="font-mono text-indigo-700">{selectedOutputName}</span>
                    </h3>
                    {previewQuery.isFetching && (
                      <span className="text-xs text-indigo-600">Loading rows...</span>
                    )}
                  </div>

                  {!previewQuery.isLoading && (previewData?.rows.length ?? 0) === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-300 py-8 text-center text-xs text-slate-500">
                      No rows in this draft output.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table
                        className="w-full text-left text-sm"
                        data-testid="draft-output-preview-table"
                      >
                        <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                          <tr>
                            {(previewData?.columns ?? []).map((col) => (
                              <th key={col} className="whitespace-nowrap py-2 pr-4 font-mono">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {(previewData?.rows ?? []).map((row, idx) => (
                            <tr key={idx}>
                              {(previewData?.columns ?? []).map((col) => (
                                <td key={col} className="max-w-xs truncate py-2 pr-4 text-xs">
                                  {formatCellValue(row[col])}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {previewMeta && (
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                      <span>
                        Page {previewMeta.page} of {Math.max(previewMeta.totalPages, 1)} (
                        {previewMeta.total} total rows)
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={previewMeta.page <= 1}
                          onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                          className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={previewMeta.page >= previewMeta.totalPages}
                          onClick={() => setPreviewPage((p) => p + 1)}
                          className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Governance Actions: Publish & Reject */}
            {(canPublish || canReject) && (
              <section className="grid gap-6 rounded-xl border border-slate-200 bg-white p-6 shadow-xs md:grid-cols-2">
                {canPublish && (
                  <div className="space-y-3">
                    <h2 className="text-base font-semibold text-slate-900">Publish Draft</h2>
                    <p className="text-xs text-slate-600">
                      Atomically publishes all outputs as new immutable Dataset Versions and records
                      an immutable Execution snapshot.
                    </p>
                    <button
                      type="button"
                      data-testid="publish-draft-btn"
                      disabled={hasSchemaMismatch || publishMutation.isPending}
                      onClick={() => publishMutation.mutate(undefined)}
                      className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {publishMutation.isPending ? 'Publishing...' : 'Publish Draft'}
                    </button>
                  </div>
                )}

                {canReject && (
                  <div className="space-y-3">
                    <h2 className="text-base font-semibold text-slate-900">Reject Draft</h2>
                    <p className="text-xs text-slate-600">
                      Deletes this Draft and queues its staging Parquet artifacts for cleanup.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <input
                        data-testid="reject-draft-reason-input"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Optional rejection reason..."
                        className="min-w-48 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                      />
                      <button
                        type="button"
                        data-testid="reject-draft-btn"
                        disabled={rejectMutation.isPending}
                        onClick={() => rejectMutation.mutate()}
                        className="rounded-lg border border-red-300 bg-red-50 px-4 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                      >
                        {rejectMutation.isPending ? 'Rejecting...' : 'Reject Draft'}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
