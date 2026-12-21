'use client';

import { EntityStatus, Permission, type PipelineDto } from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { pipelineApi } from '@/lib/pipeline-api';
import { hasProjectPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

export default function ProjectPipelinesPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId } = useWorkspace();

  const [selectedPipelineId, setSelectedPipelineId] = useState<string | null>(null);
  const [pipelineCode, setPipelineCode] = useState('');
  const [pipelineName, setPipelineName] = useState('');
  const [pipelineDescription, setPipelineDescription] = useState('');

  const [nodeKey, setNodeKey] = useState('');
  const [nodeName, setNodeName] = useState('');
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const canManagePipelines = hasProjectPermission(me, projectId, Permission.PIPELINE_MANAGE);

  const pipelinesQuery = useQuery({
    queryKey: ['pipelines', projectId],
    queryFn: () => pipelineApi.listPipelines(projectId, { limit: 100 }),
    enabled: Boolean(me && projectId),
  });

  const pipelines = pipelinesQuery.data?.data ?? [];

  useEffect(() => {
    if (pipelines.length === 0) return;
    if (selectedPipelineId && pipelines.some((p) => p.id === selectedPipelineId)) return;
    const firstActive = pipelines.find((p) => p.status === EntityStatus.ACTIVE);
    setSelectedPipelineId((firstActive ?? pipelines[0])!.id);
  }, [pipelines, selectedPipelineId]);

  const selectedPipeline: PipelineDto | null =
    pipelines.find((p) => p.id === selectedPipelineId) ?? null;

  const transformersQuery = useQuery({
    queryKey: ['pipeline-transformers', selectedPipelineId],
    queryFn: () => pipelineApi.listTransformers(selectedPipelineId!),
    enabled: Boolean(me && selectedPipelineId),
  });

  const createPipelineMutation = useMutation({
    mutationFn: () =>
      pipelineApi.createPipeline({
        projectId,
        code: pipelineCode.trim(),
        name: pipelineName.trim(),
        description: pipelineDescription.trim() || null,
      }),
    onSuccess: async (created) => {
      setError(null);
      setPipelineCode('');
      setPipelineName('');
      setPipelineDescription('');
      setSelectedPipelineId(created.id);
      await queryClient.invalidateQueries({ queryKey: ['pipelines', projectId] });
      await queryClient.invalidateQueries({ queryKey: ['project', projectId] });
    },
    onError: (err) => setError(err),
  });

  const toggleStatusMutation = useMutation({
    mutationFn: (pipeline: PipelineDto) =>
      pipelineApi.updatePipeline(pipeline.id, {
        status:
          pipeline.status === EntityStatus.ACTIVE ? EntityStatus.ARCHIVED : EntityStatus.ACTIVE,
      }),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['pipelines', projectId] });
    },
    onError: (err) => setError(err),
  });

  const createTransformerMutation = useMutation({
    mutationFn: () =>
      pipelineApi.createTransformer(selectedPipelineId!, {
        nodeKey: nodeKey.trim(),
        name: nodeName.trim(),
      }),
    onSuccess: async () => {
      setError(null);
      setNodeKey('');
      setNodeName('');
      await queryClient.invalidateQueries({
        queryKey: ['pipeline-transformers', selectedPipelineId],
      });
      await queryClient.invalidateQueries({ queryKey: ['pipelines', projectId] });
    },
    onError: (err) => setError(err),
  });

  const transformers = transformersQuery.data ?? [];

  return (
    <AppShell
      title="Pipelines & Transformers"
      subtitle="Manage transformation pipelines and open transformer nodes in the sandbox workbench"
    >
      <div className="space-y-6">
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <Link href={`/projects/${projectId}`} className="hover:text-indigo-600 hover:underline">
            Project Detail
          </Link>
          <span>/</span>
          <span className="font-medium text-slate-700">Pipelines</span>
        </div>

        <ErrorAlert
          error={error ?? pipelinesQuery.error ?? transformersQuery.error}
          testId="pipelines-error"
        />

        {canManagePipelines && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-semibold text-slate-900">Create Pipeline</h2>
            <form
              data-testid="create-pipeline-form"
              onSubmit={(e) => {
                e.preventDefault();
                createPipelineMutation.mutate();
              }}
              className="mt-3 grid gap-3 sm:grid-cols-4"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700">Code</label>
                <input
                  required
                  data-testid="pipeline-code-input"
                  value={pipelineCode}
                  onChange={(e) => setPipelineCode(e.target.value)}
                  placeholder="etl-customer-clean"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Name</label>
                <input
                  required
                  data-testid="pipeline-name-input"
                  value={pipelineName}
                  onChange={(e) => setPipelineName(e.target.value)}
                  placeholder="Customer Cleansing Pipeline"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Description</label>
                <input
                  data-testid="pipeline-description-input"
                  value={pipelineDescription}
                  onChange={(e) => setPipelineDescription(e.target.value)}
                  placeholder="Optional description"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={createPipelineMutation.isPending}
                  data-testid="create-pipeline-btn"
                  className="w-full rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {createPipelineMutation.isPending ? 'Creating...' : 'Create Pipeline'}
                </button>
              </div>
            </form>
          </section>
        )}

        <div className="grid gap-6 lg:grid-cols-12">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5">
            <h2 className="text-sm font-semibold text-slate-900">
              Pipelines ({pipelines.length})
            </h2>
            <div className="mt-3 space-y-2" data-testid="pipelines-list">
              {pipelines.map((p) => {
                const isSelected = p.id === selectedPipeline?.id;
                return (
                  <div
                    key={p.id}
                    data-testid={`select-pipeline-${p.code}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedPipelineId(p.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedPipelineId(p.id);
                      }
                    }}
                    className={`cursor-pointer rounded-lg border p-3 transition ${
                      isSelected
                        ? 'border-indigo-400 bg-indigo-50/50'
                        : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">{p.name}</p>
                        <p className="font-mono text-xs text-slate-500">{p.code}</p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          p.status === EntityStatus.ACTIVE
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        v{p.activeVersionNumber ?? 1} · {p.transformerCount ?? 0} transformers
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Link
                          href={`/projects/${projectId}/pipelines/${p.id}`}
                          data-testid={`open-graph-${p.code}`}
                          onClick={(e) => e.stopPropagation()}
                          className="rounded border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                        >
                          DAG Graph
                        </Link>
                        {canManagePipelines && (
                          <button
                            type="button"
                            disabled={toggleStatusMutation.isPending}
                            data-testid={`toggle-pipeline-status-${p.code}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleStatusMutation.mutate(p);
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            {p.status === EntityStatus.ACTIVE ? 'Archive' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {!pipelinesQuery.isLoading && pipelines.length === 0 && (
                <p className="py-6 text-center text-sm text-slate-500">
                  No pipelines in this project yet.
                </p>
              )}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7">
            {selectedPipeline ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Transformer Nodes — {selectedPipeline.name}
                    </h2>
                    <p className="font-mono text-xs text-slate-500">
                      {selectedPipeline.code} · Active Version v
                      {selectedPipeline.activeVersionNumber ?? 1}
                    </p>
                  </div>
                </div>

                {canManagePipelines && selectedPipeline.status === EntityStatus.ACTIVE && (
                  <form
                    data-testid="create-transformer-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      createTransformerMutation.mutate();
                    }}
                    className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3"
                  >
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Node Key</label>
                      <input
                        required
                        data-testid="transformer-key-input"
                        value={nodeKey}
                        onChange={(e) => setNodeKey(e.target.value)}
                        placeholder="normalize_customers"
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Node Name</label>
                      <input
                        required
                        data-testid="transformer-name-input"
                        value={nodeName}
                        onChange={(e) => setNodeName(e.target.value)}
                        placeholder="Normalize Customers"
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        type="submit"
                        disabled={createTransformerMutation.isPending}
                        data-testid="create-transformer-btn"
                        className="w-full rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                      >
                        {createTransformerMutation.isPending ? 'Adding...' : 'Add Transformer'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="space-y-2.5" data-testid="transformers-list">
                  {transformers.map((node) => (
                    <div
                      key={node.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3.5"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-slate-900">{node.name}</p>
                          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                            {node.latestVersionNumber ? `v${node.latestVersionNumber}` : 'No versions'}
                          </span>
                        </div>
                        <p className="mt-0.5 font-mono text-xs text-slate-500">{node.nodeKey}</p>
                      </div>
                      <Link
                        href={`/projects/${projectId}/pipelines/${selectedPipeline.id}/transformers/${node.id}`}
                        data-testid={`open-workbench-${node.nodeKey}`}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        Open Workbench
                      </Link>
                    </div>
                  ))}
                  {!transformersQuery.isLoading && transformers.length === 0 && (
                    <p className="py-6 text-center text-sm text-slate-500">
                      No transformer nodes in this pipeline yet.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <p className="py-8 text-center text-sm text-slate-500">
                Select a pipeline to view its transformer nodes.
              </p>
            )}
          </section>
        </div>
      </div>
    </AppShell>
  );
}
