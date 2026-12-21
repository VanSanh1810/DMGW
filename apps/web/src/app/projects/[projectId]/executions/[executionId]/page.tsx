'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { pipelineApi } from '@/lib/pipeline-api';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function ExecutionDetailPage() {
  const { projectId, executionId } = useParams<{
    projectId: string;
    executionId: string;
  }>();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId } = useWorkspace();

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const executionQuery = useQuery({
    queryKey: ['execution-detail', executionId],
    queryFn: () => pipelineApi.getExecution(executionId),
    enabled: Boolean(me && executionId),
  });

  const exec = executionQuery.data;

  return (
    <AppShell
      title={exec ? `Execution #${exec.id}` : 'Execution Detail'}
      subtitle="Immutable published transformation provenance snapshot"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-4">
          <Link
            href={`/projects/${projectId}/executions`}
            className="text-xs font-medium text-indigo-600 hover:underline"
          >
            &larr; Back to Execution History
          </Link>
          {exec?.pipelineId && (
            <Link
              href={`/projects/${projectId}/pipelines/${exec.pipelineId}`}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
            >
              Open Pipeline DAG
            </Link>
          )}
        </div>

        <ErrorAlert error={executionQuery.error} />

        {executionQuery.isLoading && (
          <p className="text-sm text-slate-500">Loading execution snapshot...</p>
        )}

        {exec && (
          <>
            {/* Provenance Snapshot */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-base font-bold text-slate-900">
                  Execution #{exec.id}
                </span>
                <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-xs font-medium text-indigo-700">
                  Transform v{exec.transformationVersionNumber ?? exec.transformationVersionId}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                  {exec.runtimeImageTag}
                </span>
              </div>

              <dl className="grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="text-slate-500">Pipeline</dt>
                  <dd className="mt-0.5 text-slate-900">
                    {exec.pipelineName ?? exec.pipelineCode ?? `#${exec.pipelineId ?? '—'}`}
                    {exec.pipelineVersionNumber !== undefined && (
                      <span className="ml-1 font-mono text-slate-500">
                        (v{exec.pipelineVersionNumber})
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Transformer Node</dt>
                  <dd className="mt-0.5 text-slate-900">
                    {exec.transformerNodeName ??
                      exec.transformerNodeKey ??
                      `#${exec.transformerNodeId}`}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Published By</dt>
                  <dd className="mt-0.5 text-slate-900">
                    {exec.publishedByName ?? `#${exec.publishedBy}`}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Published At</dt>
                  <dd className="mt-0.5 text-slate-900">{formatDateTime(exec.publishedAt)}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-slate-500">Dependency Manifest</dt>
                  <dd className="mt-1 flex flex-wrap gap-1">
                    {Object.keys(exec.dependencyManifest).length > 0 ? (
                      Object.entries(exec.dependencyManifest).map(([pkg, ver]) => (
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
                <div className="sm:col-span-2">
                  <dt className="text-slate-500">Parameters</dt>
                  <dd className="mt-0.5 font-mono text-slate-800">
                    {exec.parameters && Object.keys(exec.parameters).length > 0
                      ? JSON.stringify(exec.parameters)
                      : 'None'}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Inputs Table */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-3">
              <h2 className="text-base font-semibold text-slate-900">
                Inputs ({exec.inputs.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm" data-testid="execution-inputs-table">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">Input Key</th>
                      <th className="py-2 pr-4">Dataset</th>
                      <th className="py-2 pr-4">Version</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 text-right">Links</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {exec.inputs.map((io) => (
                      <tr key={io.id}>
                        <td className="py-2.5 pr-4 font-mono font-semibold text-slate-900">
                          {io.inputName}
                        </td>
                        <td className="py-2.5 pr-4 text-slate-800">
                          {io.datasetCode ? `${io.datasetCode} — ` : ''}
                          {io.datasetName ?? `Dataset #${io.datasetId}`}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-slate-800">
                          v{io.datasetVersionNumber ?? io.datasetVersionId}
                          {io.isOutdated && (
                            <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                              OUTDATED
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-slate-600">
                          {io.datasetVersionStatus ?? '—'}
                        </td>
                        <td className="py-2.5 text-right space-x-3">
                          <Link
                            href={`/projects/${projectId}/datasets/${io.datasetId}/versions/${io.datasetVersionId}`}
                            className="font-medium text-indigo-600 hover:underline"
                          >
                            Version Detail
                          </Link>
                          <Link
                            href={`/projects/${projectId}/lineage/${io.datasetVersionId}`}
                            className="font-medium text-slate-700 hover:text-indigo-600 hover:underline"
                          >
                            Lineage
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Outputs Table */}
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-3">
              <h2 className="text-base font-semibold text-slate-900">
                Outputs ({exec.outputs.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm" data-testid="execution-outputs-table">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">Output Key</th>
                      <th className="py-2 pr-4">Dataset</th>
                      <th className="py-2 pr-4">Version</th>
                      <th className="py-2 pr-4">Records</th>
                      <th className="py-2 pr-4">Status</th>
                      <th className="py-2 text-right">Links</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {exec.outputs.map((io) => (
                      <tr key={io.id}>
                        <td className="py-2.5 pr-4 font-mono font-semibold text-slate-900">
                          {io.outputName}
                        </td>
                        <td className="py-2.5 pr-4 text-slate-800">
                          {io.datasetCode ? `${io.datasetCode} — ` : ''}
                          {io.datasetName ?? `Dataset #${io.datasetId}`}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-slate-800">
                          v{io.datasetVersionNumber ?? io.datasetVersionId}
                          {io.isOutdated && (
                            <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                              OUTDATED
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-slate-700">
                          {io.recordCount !== undefined ? io.recordCount.toLocaleString() : '—'}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-slate-600">
                          {io.datasetVersionStatus ?? '—'}
                        </td>
                        <td className="py-2.5 text-right space-x-3">
                          <Link
                            href={`/projects/${projectId}/datasets/${io.datasetId}/versions/${io.datasetVersionId}`}
                            className="font-medium text-indigo-600 hover:underline"
                          >
                            Version Detail
                          </Link>
                          <Link
                            href={`/projects/${projectId}/lineage/${io.datasetVersionId}`}
                            className="font-medium text-slate-700 hover:text-indigo-600 hover:underline"
                          >
                            Lineage
                          </Link>
                        </td>
                      </tr>
                    ))}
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
