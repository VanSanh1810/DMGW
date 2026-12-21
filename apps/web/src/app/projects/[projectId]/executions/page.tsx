'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import React, { Suspense, useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { pipelineApi } from '@/lib/pipeline-api';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function ExecutionsListContent() {
  const { projectId } = useParams<{ projectId: string }>();
  const searchParams = useSearchParams();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId } = useWorkspace();

  const initialPipelineId = searchParams.get('pipelineId') ?? '';
  const initialTransformerNodeId = searchParams.get('transformerNodeId') ?? '';
  const initialDatasetId = searchParams.get('datasetId') ?? '';

  const [pipelineId, setPipelineId] = useState(initialPipelineId);
  const [transformerNodeId, setTransformerNodeId] = useState(initialTransformerNodeId);
  const [datasetId, setDatasetId] = useState(initialDatasetId);
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPipelineId(initialPipelineId);
    setTransformerNodeId(initialTransformerNodeId);
    setDatasetId(initialDatasetId);
    setPage(1);
  }, [initialPipelineId, initialTransformerNodeId, initialDatasetId]);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const executionsQuery = useQuery({
    queryKey: ['project-executions', projectId, pipelineId, transformerNodeId, datasetId, page],
    queryFn: () =>
      pipelineApi.listExecutions(projectId, {
        pipelineId: pipelineId.trim() || undefined,
        transformerNodeId: transformerNodeId.trim() || undefined,
        datasetId: datasetId.trim() || undefined,
        page,
        limit: 20,
      }),
    enabled: Boolean(me && projectId),
  });

  const rows = executionsQuery.data?.data ?? [];
  const meta = executionsQuery.data?.meta;

  return (
    <AppShell
      title="Execution History"
      subtitle="Immutable published transformation executions across this project"
    >
      <div className="space-y-6">
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-medium text-slate-600">Pipeline ID</label>
              <input
                value={pipelineId}
                onChange={(e) => {
                  setPipelineId(e.target.value);
                  setPage(1);
                }}
                placeholder="Filter by pipelineId"
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">
                Transformer Node ID
              </label>
              <input
                value={transformerNodeId}
                onChange={(e) => {
                  setTransformerNodeId(e.target.value);
                  setPage(1);
                }}
                placeholder="Filter by transformerNodeId"
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Dataset ID</label>
              <input
                value={datasetId}
                onChange={(e) => {
                  setDatasetId(e.target.value);
                  setPage(1);
                }}
                placeholder="Filter by datasetId"
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => {
                  setPipelineId('');
                  setTransformerNodeId('');
                  setDatasetId('');
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Clear Filters
              </button>
            </div>
          </div>
        </section>

        <ErrorAlert error={executionsQuery.error} />

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          {executionsQuery.isLoading ? (
            <p className="text-sm text-slate-500">Loading executions...</p>
          ) : rows.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-sm text-slate-500">
              No published executions found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm" data-testid="executions-table">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">ID</th>
                    <th className="py-2 pr-4">Pipeline</th>
                    <th className="py-2 pr-4">Transformer</th>
                    <th className="py-2 pr-4">Version</th>
                    <th className="py-2 pr-4">Runtime Image</th>
                    <th className="py-2 pr-4">Published</th>
                    <th className="py-2 pr-4">I/O</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {rows.map((exec) => (
                    <tr key={exec.id}>
                      <td className="py-2.5 pr-4 font-mono font-semibold text-slate-900">
                        #{exec.id}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-800">
                        <div>{exec.pipelineName ?? exec.pipelineCode ?? `#${exec.pipelineId ?? '—'}`}</div>
                        {exec.pipelineVersionNumber !== undefined && (
                          <div className="font-mono text-[11px] text-slate-500">
                            v{exec.pipelineVersionNumber}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-800">
                        {exec.transformerNodeName ??
                          exec.transformerNodeKey ??
                          `#${exec.transformerNodeId}`}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-slate-700">
                        v{exec.transformationVersionNumber ?? exec.transformationVersionId}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-slate-700">
                        {exec.runtimeImageTag}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-700">
                        <div>{exec.publishedByName ?? `#${exec.publishedBy}`}</div>
                        <div className="text-[11px] text-slate-500">
                          {formatDateTime(exec.publishedAt)}
                        </div>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-slate-700">
                        {exec.inputs.length} in / {exec.outputs.length} out
                      </td>
                      <td className="py-2.5 text-right">
                        <Link
                          href={`/projects/${projectId}/executions/${exec.id}`}
                          data-testid={`view-execution-${exec.id}`}
                          className="font-medium text-indigo-600 hover:underline"
                        >
                          View Detail
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {meta && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-xs text-slate-600">
              <span>
                Page {meta.page} of {Math.max(meta.totalPages, 1)} ({meta.total} total)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={meta.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={meta.page >= meta.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="rounded-lg border border-slate-300 px-3 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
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

export default function ProjectExecutionsPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-slate-50">
          <p className="text-sm text-slate-500">Loading executions...</p>
        </main>
      }
    >
      <ExecutionsListContent />
    </Suspense>
  );
}
