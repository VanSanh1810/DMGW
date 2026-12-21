'use client';

import {
  EntityStatus,
  Permission,
  PipelineEdgeRole,
  type PipelineGraphNodeDto,
  PipelineNodeType,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { datasetApi } from '@/lib/dataset-api';
import { pipelineApi } from '@/lib/pipeline-api';
import { hasProjectPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

const NODE_WIDTH = 224;
const NODE_HEIGHT = 128;

interface EditableNode {
  id?: string;
  nodeKey: string;
  nodeType: PipelineNodeType;
  name: string;
  posX: number;
  posY: number;
  datasetId: string | null;
  datasetCode?: string | null;
  datasetName?: string | null;
  datasetCurrentVersionId?: string | null;
  datasetCurrentVersionNumber?: number | null;
  isOutdated?: boolean;
  transformationVersionId?: string | null;
  latestVersionNumber?: number | null;
  hasDraft?: boolean;
}

interface EditableEdge {
  sourceNodeKey: string;
  targetNodeKey: string;
  edgeRole: PipelineEdgeRole;
  contractKey: string | null;
}

function toEditableNode(n: PipelineGraphNodeDto): EditableNode {
  return {
    id: n.id,
    nodeKey: n.nodeKey,
    nodeType: n.nodeType,
    name: n.name,
    posX: Math.round(n.posX),
    posY: Math.round(n.posY),
    datasetId: n.datasetId ?? null,
    datasetCode: n.datasetCode,
    datasetName: n.datasetName,
    datasetCurrentVersionId: n.datasetCurrentVersionId,
    datasetCurrentVersionNumber: n.datasetCurrentVersionNumber,
    isOutdated: n.isOutdated,
    transformationVersionId: n.transformationVersionId,
    latestVersionNumber: n.latestVersionNumber,
    hasDraft: n.hasDraft,
  };
}

export default function PipelineGraphPage() {
  const { projectId, pipelineId } = useParams<{ projectId: string; pipelineId: string }>();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId } = useWorkspace();

  const [previewVersionId, setPreviewVersionId] = useState<string | null>(null);
  const [nodes, setNodes] = useState<EditableNode[]>([]);
  const [edges, setEdges] = useState<EditableEdge[]>([]);
  const [changeNote, setChangeNote] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  // Add Data Node form state
  const [dataNodeDatasetId, setDataNodeDatasetId] = useState('');
  const [dataNodeKey, setDataNodeKey] = useState('');
  const [dataNodeName, setDataNodeName] = useState('');

  // Add Transformer Node form state
  const [txNodeKey, setTxNodeKey] = useState('');
  const [txNodeName, setTxNodeName] = useState('');

  // Add Edge form state
  const [edgeSourceKey, setEdgeSourceKey] = useState('');
  const [edgeTargetKey, setEdgeTargetKey] = useState('');
  const [edgeContractKey, setEdgeContractKey] = useState('');

  const dragRef = useRef<{
    nodeKey: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const canManagePipelines = hasProjectPermission(me, projectId, Permission.PIPELINE_MANAGE);
  const isPreviewing = previewVersionId !== null;
  const canEdit = canManagePipelines && !isPreviewing;

  const pipelineQuery = useQuery({
    queryKey: ['pipeline', pipelineId],
    queryFn: () => pipelineApi.getPipeline(pipelineId),
    enabled: Boolean(me && pipelineId),
  });

  const graphQuery = useQuery({
    queryKey: ['pipeline-graph', pipelineId, previewVersionId ?? 'active'],
    queryFn: () => pipelineApi.getPipelineGraph(pipelineId, previewVersionId ?? undefined),
    enabled: Boolean(me && pipelineId),
  });

  const versionsQuery = useQuery({
    queryKey: ['pipeline-versions', pipelineId],
    queryFn: () => pipelineApi.listPipelineVersions(pipelineId, { limit: 50 }),
    enabled: Boolean(me && pipelineId),
  });

  const datasetsQuery = useQuery({
    queryKey: ['project-datasets-all', projectId],
    queryFn: () => datasetApi.listDatasets({ projectId, status: EntityStatus.ACTIVE, limit: 100 }),
    enabled: Boolean(me && projectId),
  });

  const datasets = useMemo(() => datasetsQuery.data?.data ?? [], [datasetsQuery.data]);
  const versions = useMemo(() => versionsQuery.data?.data ?? [], [versionsQuery.data]);

  useEffect(() => {
    if (!graphQuery.data) return;
    setNodes(graphQuery.data.nodes.map(toEditableNode));
    setEdges(
      graphQuery.data.edges.map((e) => ({
        sourceNodeKey: e.sourceNodeKey,
        targetNodeKey: e.targetNodeKey,
        edgeRole: e.edgeRole,
        contractKey: e.contractKey ?? null,
      })),
    );
  }, [graphQuery.data]);

  // Global pointer listeners for node card drag
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const nextX = Math.max(0, Math.round(drag.origX + (e.clientX - drag.startClientX)));
      const nextY = Math.max(0, Math.round(drag.origY + (e.clientY - drag.startClientY)));
      setNodes((prev) =>
        prev.map((n) => (n.nodeKey === drag.nodeKey ? { ...n, posX: nextX, posY: nextY } : n)),
      );
    };
    const onPointerUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const saveLayoutMutation = useMutation({
    mutationFn: () =>
      pipelineApi.updatePipelineLayout(pipelineId, {
        positions: nodes.map((n) => ({
          ...(n.id ? { nodeId: n.id } : {}),
          nodeKey: n.nodeKey,
          posX: n.posX,
          posY: n.posY,
        })),
      }),
    onSuccess: async (res) => {
      setError(null);
      setStatusMessage(`Layout saved (${res.updatedCount} node positions updated; version unchanged).`);
      await queryClient.invalidateQueries({ queryKey: ['pipeline-graph', pipelineId] });
    },
    onError: (err) => {
      setStatusMessage(null);
      setError(err);
    },
  });

  const saveGraphMutation = useMutation({
    mutationFn: () =>
      pipelineApi.savePipelineGraph(pipelineId, {
        nodes: nodes.map((n) => ({
          nodeKey: n.nodeKey,
          nodeType: n.nodeType,
          name: n.name,
          datasetId: n.nodeType === PipelineNodeType.DATA_NODE ? n.datasetId : null,
          transformationVersionId: n.transformationVersionId ?? null,
          posX: n.posX,
          posY: n.posY,
        })),
        edges: edges.map((e) => ({
          sourceNodeKey: e.sourceNodeKey,
          targetNodeKey: e.targetNodeKey,
          edgeRole: e.edgeRole,
          contractKey: e.contractKey,
        })),
        changeNote: changeNote.trim() || null,
      }),
    onSuccess: async (saved) => {
      setError(null);
      setChangeNote('');
      setPreviewVersionId(null);
      setStatusMessage(`Saved Pipeline Version v${saved.version.versionNumber}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['pipeline-graph', pipelineId] }),
        queryClient.invalidateQueries({ queryKey: ['pipeline-versions', pipelineId] }),
        queryClient.invalidateQueries({ queryKey: ['pipeline', pipelineId] }),
        queryClient.invalidateQueries({ queryKey: ['pipelines', projectId] }),
      ]);
    },
    onError: (err) => {
      setStatusMessage(null);
      setError(err);
    },
  });

  const restoreVersionMutation = useMutation({
    mutationFn: (versionId: string) => pipelineApi.restorePipelineVersion(pipelineId, versionId),
    onSuccess: async (restored) => {
      setError(null);
      setPreviewVersionId(null);
      setStatusMessage(`Restored graph as Pipeline Version v${restored.version.versionNumber}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['pipeline-graph', pipelineId] }),
        queryClient.invalidateQueries({ queryKey: ['pipeline-versions', pipelineId] }),
        queryClient.invalidateQueries({ queryKey: ['pipeline', pipelineId] }),
        queryClient.invalidateQueries({ queryKey: ['pipelines', projectId] }),
      ]);
    },
    onError: (err) => {
      setStatusMessage(null);
      setError(err);
    },
  });

  const handleAddDataNode = (e: React.FormEvent) => {
    e.preventDefault();
    const key = dataNodeKey.trim();
    const name = dataNodeName.trim();
    if (!key || !name || !dataNodeDatasetId) return;
    if (nodes.some((n) => n.nodeKey === key)) {
      setError(new Error(`Node key "${key}" already exists in the canvas.`));
      return;
    }
    const ds = datasets.find((d) => d.id === dataNodeDatasetId);
    const offset = nodes.length;
    setNodes((prev) => [
      ...prev,
      {
        nodeKey: key,
        nodeType: PipelineNodeType.DATA_NODE,
        name,
        posX: 40 + (offset % 3) * 280,
        posY: 40 + Math.floor(offset / 3) * 180,
        datasetId: dataNodeDatasetId,
        datasetCode: ds?.code ?? null,
        datasetName: ds?.name ?? null,
        datasetCurrentVersionId: ds?.currentVersionId ?? null,
      },
    ]);
    setDataNodeKey('');
    setDataNodeName('');
    setError(null);
    setStatusMessage(null);
  };

  const handleAddTransformerNode = (e: React.FormEvent) => {
    e.preventDefault();
    const key = txNodeKey.trim();
    const name = txNodeName.trim();
    if (!key || !name) return;
    if (nodes.some((n) => n.nodeKey === key)) {
      setError(new Error(`Node key "${key}" already exists in the canvas.`));
      return;
    }
    const offset = nodes.length;
    setNodes((prev) => [
      ...prev,
      {
        nodeKey: key,
        nodeType: PipelineNodeType.TRANSFORMER_NODE,
        name,
        posX: 40 + (offset % 3) * 280,
        posY: 40 + Math.floor(offset / 3) * 180,
        datasetId: null,
      },
    ]);
    setTxNodeKey('');
    setTxNodeName('');
    setError(null);
    setStatusMessage(null);
  };

  const handleAddEdge = (e: React.FormEvent) => {
    e.preventDefault();
    if (!edgeSourceKey || !edgeTargetKey) return;
    const sourceNode = nodes.find((n) => n.nodeKey === edgeSourceKey);
    const role =
      sourceNode?.nodeType === PipelineNodeType.TRANSFORMER_NODE
        ? PipelineEdgeRole.OUTPUT
        : PipelineEdgeRole.INPUT;
    const cKey = edgeContractKey.trim() || null;
    setEdges((prev) => [
      ...prev,
      {
        sourceNodeKey: edgeSourceKey,
        targetNodeKey: edgeTargetKey,
        edgeRole: role,
        contractKey: cKey,
      },
    ]);
    setEdgeContractKey('');
    setError(null);
    setStatusMessage(null);
  };

  const handleRemoveNode = (nodeKey: string) => {
    setNodes((prev) => prev.filter((n) => n.nodeKey !== nodeKey));
    setEdges((prev) =>
      prev.filter((e) => e.sourceNodeKey !== nodeKey && e.targetNodeKey !== nodeKey),
    );
  };

  const nodeByKey = useMemo(() => new Map(nodes.map((n) => [n.nodeKey, n])), [nodes]);

  const canvasDimensions = useMemo(() => {
    let maxX = 820;
    let maxY = 440;
    for (const n of nodes) {
      maxX = Math.max(maxX, n.posX + NODE_WIDTH + 60);
      maxY = Math.max(maxY, n.posY + NODE_HEIGHT + 60);
    }
    return { width: maxX, height: maxY };
  }, [nodes]);

  const activeGraph = graphQuery.data;
  const maxDagNodes = activeGraph?.maxDagNodes ?? 100;

  return (
    <AppShell
      title={pipelineQuery.data ? `DAG Graph: ${pipelineQuery.data.name}` : 'Pipeline DAG Graph'}
      subtitle={
        pipelineQuery.data
          ? `Pipeline ${pipelineQuery.data.code} · Visual DAG editor, layout persistence & version history`
          : 'Configure Data Nodes, Transformer Nodes, directed edges, and pipeline versions'
      }
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href={`/projects/${projectId}`} className="hover:text-indigo-600 hover:underline">
              Project Detail
            </Link>
            <span>/</span>
            <Link
              href={`/projects/${projectId}/pipelines`}
              className="hover:text-indigo-600 hover:underline"
            >
              Pipelines
            </Link>
            <span>/</span>
            <span className="font-medium text-slate-700">
              {pipelineQuery.data?.code ?? pipelineId}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeGraph && (
              <>
                <span
                  data-testid="active-version-badge"
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    isPreviewing
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-indigo-100 text-indigo-800'
                  }`}
                >
                  v{activeGraph.version.versionNumber}
                  {isPreviewing ? ' (Preview)' : ''}
                </span>
                <span
                  data-testid="dag-node-count"
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    nodes.length > maxDagNodes
                      ? 'bg-red-100 text-red-700'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {nodes.length} / {maxDagNodes} nodes
                </span>
              </>
            )}
            {isPreviewing && (
              <button
                type="button"
                onClick={() => setPreviewVersionId(null)}
                className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                Back to Active Version
              </button>
            )}
          </div>
        </div>

        <ErrorAlert
          error={error ?? pipelineQuery.error ?? graphQuery.error ?? versionsQuery.error}
          testId="graph-error-banner"
        />

        {statusMessage && (
          <div
            data-testid="graph-status-banner"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800"
          >
            {statusMessage}
          </div>
        )}

        {/* Interactive DAG Canvas */}
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">DAG Canvas</h2>
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  data-testid="graph-change-note"
                  value={changeNote}
                  onChange={(e) => setChangeNote(e.target.value)}
                  placeholder="Optional change note for new version..."
                  className="w-60 rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                />
                <button
                  type="button"
                  disabled={saveLayoutMutation.isPending}
                  data-testid="save-layout-btn"
                  onClick={() => saveLayoutMutation.mutate()}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  {saveLayoutMutation.isPending ? 'Saving...' : 'Save Layout'}
                </button>
                <button
                  type="button"
                  disabled={saveGraphMutation.isPending}
                  data-testid="save-graph-btn"
                  onClick={() => saveGraphMutation.mutate()}
                  className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {saveGraphMutation.isPending ? 'Saving...' : 'Save Graph Version'}
                </button>
              </div>
            )}
          </div>

          <div
            data-testid="dag-canvas"
            className="relative overflow-auto rounded-xl border border-slate-200 bg-slate-50"
            style={{ maxHeight: 560 }}
          >
            <div
              className="relative"
              style={{ width: canvasDimensions.width, height: canvasDimensions.height }}
            >
              <svg
                className="pointer-events-none absolute inset-0"
                width={canvasDimensions.width}
                height={canvasDimensions.height}
              >
                <defs>
                  <marker
                    id="dag-arrow"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#4f46e5" />
                  </marker>
                </defs>
                {edges.map((edge, idx) => {
                  const src = nodeByKey.get(edge.sourceNodeKey);
                  const tgt = nodeByKey.get(edge.targetNodeKey);
                  if (!src || !tgt) return null;
                  const x1 = src.posX + NODE_WIDTH;
                  const y1 = src.posY + NODE_HEIGHT / 2;
                  const x2 = tgt.posX;
                  const y2 = tgt.posY + NODE_HEIGHT / 2;
                  const midX = (x1 + x2) / 2;
                  const midY = (y1 + y2) / 2;
                  return (
                    <g key={`${edge.sourceNodeKey}-${edge.targetNodeKey}-${idx}`}>
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke="#4f46e5"
                        strokeWidth={2}
                        markerEnd="url(#dag-arrow)"
                      />
                      {edge.contractKey && (
                        <text
                          x={midX}
                          y={midY - 6}
                          textAnchor="middle"
                          className="fill-slate-600 font-mono text-[10px]"
                        >
                          {edge.contractKey}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>

              {nodes.map((node) => {
                const isData = node.nodeType === PipelineNodeType.DATA_NODE;
                return (
                  <div
                    key={node.nodeKey}
                    data-testid={`dag-node-${node.nodeKey}`}
                    style={{ left: node.posX, top: node.posY, width: NODE_WIDTH }}
                    className={`absolute rounded-xl border bg-white p-3 shadow-xs ${
                      isData ? 'border-sky-300' : 'border-indigo-300'
                    }`}
                  >
                    <div
                      onPointerDown={(e) => {
                        if (!canEdit) return;
                        dragRef.current = {
                          nodeKey: node.nodeKey,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origX: node.posX,
                          origY: node.posY,
                        };
                      }}
                      className={`flex items-start justify-between gap-1 ${
                        canEdit ? 'cursor-grab active:cursor-grabbing' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            isData
                              ? 'bg-sky-100 text-sky-800'
                              : 'bg-indigo-100 text-indigo-800'
                          }`}
                        >
                          {isData ? 'DATA' : 'TRANSFORMER'}
                        </span>
                        <p className="mt-1 truncate text-xs font-semibold text-slate-900">
                          {node.name}
                        </p>
                        <p className="truncate font-mono text-[10px] text-slate-500">
                          {node.nodeKey}
                          {isData && node.datasetCode ? ` · ${node.datasetCode}` : ''}
                        </p>
                      </div>
                      {canEdit && (
                        <button
                          type="button"
                          data-testid={`remove-node-${node.nodeKey}`}
                          onClick={() => handleRemoveNode(node.nodeKey)}
                          className="rounded px-1 text-[11px] text-slate-400 hover:bg-red-50 hover:text-red-600"
                          title="Remove node"
                        >
                          ✕
                        </button>
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      {isData ? (
                        <>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700">
                            {node.datasetCurrentVersionNumber
                              ? `v${node.datasetCurrentVersionNumber}`
                              : 'No ver'}
                          </span>
                          {node.isOutdated && (
                            <span
                              data-testid={`node-outdated-${node.nodeKey}`}
                              className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800"
                            >
                              OUTDATED
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700">
                            {node.latestVersionNumber ? `v${node.latestVersionNumber}` : 'v0'}
                          </span>
                          {node.hasDraft && (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                              DRAFT
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                      {isData && node.datasetId && (
                        <Link
                          href={`/projects/${projectId}/datasets/${node.datasetId}`}
                          className="font-medium text-sky-700 hover:underline"
                        >
                          Dataset
                        </Link>
                      )}
                      {isData && node.id && node.datasetCurrentVersionId && (
                        <Link
                          href={`/projects/${projectId}/lineage/${node.datasetCurrentVersionId}?dataNodeId=${node.id}`}
                          className="font-medium text-indigo-600 hover:underline"
                        >
                          Lineage
                        </Link>
                      )}
                      {!isData && node.id && (
                        <>
                          <Link
                            href={`/projects/${projectId}/pipelines/${pipelineId}/transformers/${node.id}`}
                            className="font-medium text-indigo-600 hover:underline"
                          >
                            Workbench
                          </Link>
                          <Link
                            href={`/projects/${projectId}/pipelines/${pipelineId}/transformers/${node.id}/draft`}
                            className="font-medium text-emerald-700 hover:underline"
                          >
                            Draft
                          </Link>
                        </>
                      )}
                    </div>

                    <div className="mt-2 flex items-center gap-1.5 border-t border-slate-100 pt-1.5 text-[10px] text-slate-500">
                      <label className="flex items-center gap-1">
                        X
                        <input
                          type="number"
                          disabled={!canEdit}
                          data-testid={`node-posx-${node.nodeKey}`}
                          value={node.posX}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setNodes((prev) =>
                              prev.map((n) =>
                                n.nodeKey === node.nodeKey ? { ...n, posX: val } : n,
                              ),
                            );
                          }}
                          className="w-14 rounded border border-slate-200 px-1 py-0.5 font-mono text-[10px] text-slate-700 disabled:bg-slate-50"
                        />
                      </label>
                      <label className="flex items-center gap-1">
                        Y
                        <input
                          type="number"
                          disabled={!canEdit}
                          data-testid={`node-posy-${node.nodeKey}`}
                          value={node.posY}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setNodes((prev) =>
                              prev.map((n) =>
                                n.nodeKey === node.nodeKey ? { ...n, posY: val } : n,
                              ),
                            );
                          }}
                          className="w-14 rounded border border-slate-200 px-1 py-0.5 font-mono text-[10px] text-slate-700 disabled:bg-slate-50"
                        />
                      </label>
                    </div>
                  </div>
                );
              })}

              {!graphQuery.isLoading && nodes.length === 0 && (
                <div className="flex h-full items-center justify-center text-sm text-slate-400">
                  No nodes in this pipeline version yet. Add Data and Transformer nodes below.
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Graph Editing Controls */}
        {canEdit && (
          <div className="grid gap-4 lg:grid-cols-3">
            <form
              onSubmit={handleAddDataNode}
              className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Add Data Node
              </h3>
              <select
                required
                data-testid="add-data-node-dataset"
                value={dataNodeDatasetId}
                onChange={(e) => setDataNodeDatasetId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Select dataset...</option>
                {datasets.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.name} ({ds.code})
                  </option>
                ))}
              </select>
              <input
                required
                data-testid="add-data-node-key"
                value={dataNodeKey}
                onChange={(e) => setDataNodeKey(e.target.value)}
                placeholder="nodeKey (e.g. src_customers)"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              />
              <input
                required
                data-testid="add-data-node-name"
                value={dataNodeName}
                onChange={(e) => setDataNodeName(e.target.value)}
                placeholder="Display name"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                data-testid="add-data-node-btn"
                className="w-full rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
              >
                + Add Data Node
              </button>
            </form>

            <form
              onSubmit={handleAddTransformerNode}
              className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Add Transformer Node
              </h3>
              <input
                required
                data-testid="add-transformer-node-key"
                value={txNodeKey}
                onChange={(e) => setTxNodeKey(e.target.value)}
                placeholder="nodeKey (e.g. clean_customers)"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              />
              <input
                required
                data-testid="add-transformer-node-name"
                value={txNodeName}
                onChange={(e) => setTxNodeName(e.target.value)}
                placeholder="Display name"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                data-testid="add-transformer-node-btn"
                className="w-full rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                + Add Transformer Node
              </button>
            </form>

            <form
              onSubmit={handleAddEdge}
              className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Add Directed Edge
              </h3>
              <select
                required
                data-testid="add-edge-source"
                value={edgeSourceKey}
                onChange={(e) => setEdgeSourceKey(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Source node...</option>
                {nodes.map((n) => (
                  <option key={n.nodeKey} value={n.nodeKey}>
                    {n.name} ({n.nodeKey})
                  </option>
                ))}
              </select>
              <select
                required
                data-testid="add-edge-target"
                value={edgeTargetKey}
                onChange={(e) => setEdgeTargetKey(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Target node...</option>
                {nodes.map((n) => (
                  <option key={n.nodeKey} value={n.nodeKey}>
                    {n.name} ({n.nodeKey})
                  </option>
                ))}
              </select>
              <input
                data-testid="add-edge-contract-key"
                value={edgeContractKey}
                onChange={(e) => setEdgeContractKey(e.target.value)}
                placeholder="Optional contractKey (e.g. source / output)"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              />
              <button
                type="submit"
                data-testid="add-edge-btn"
                className="w-full rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
              >
                + Add Edge
              </button>
            </form>
          </div>
        )}

        {/* Current Edges + Pipeline Version History */}
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-5">
            <h2 className="text-sm font-semibold text-slate-900">Edges ({edges.length})</h2>
            <div className="mt-3 space-y-2">
              {edges.map((edge, idx) => (
                <div
                  key={`${edge.sourceNodeKey}-${edge.targetNodeKey}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 font-mono text-[11px] text-slate-700">
                    <span className="font-semibold">{edge.sourceNodeKey}</span>
                    <span className="mx-1.5 text-indigo-500">→</span>
                    <span className="font-semibold">{edge.targetNodeKey}</span>
                    {edge.contractKey && (
                      <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                        {edge.contractKey}
                      </span>
                    )}
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      data-testid={`remove-edge-${idx}`}
                      onClick={() => setEdges((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px] text-slate-500 hover:bg-red-50 hover:text-red-600"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
              {edges.length === 0 && (
                <p className="py-4 text-center text-xs text-slate-500">No edges defined.</p>
              )}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:col-span-7">
            <h2 className="text-sm font-semibold text-slate-900">
              Pipeline Version History ({versions.length})
            </h2>
            <div className="mt-3 space-y-2" data-testid="pipeline-versions-list">
              {versions.map((v) => {
                const isActive = v.status === EntityStatus.ACTIVE;
                const isViewing = activeGraph?.version.id === v.id;
                return (
                  <div
                    key={v.id}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 ${
                      isViewing ? 'border-indigo-400 bg-indigo-50/40' : 'border-slate-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900">
                          v{v.versionNumber}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            isActive
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {v.status}
                        </span>
                        {v.restoredFromVersionId && (
                          <span className="text-[11px] text-slate-500">
                            Restored from #{v.restoredFromVersionId}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {v.nodeCount ?? 0} nodes · {v.edgeCount ?? 0} edges ·{' '}
                        {v.createdByName ?? `User #${v.createdBy}`} ·{' '}
                        {new Date(v.createdAt).toLocaleString()}
                      </p>
                      {v.changeNote && (
                        <p className="mt-0.5 text-xs text-slate-700">{v.changeNote}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPreviewVersionId(isActive ? null : v.id)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {isActive ? 'View Active' : 'Preview'}
                      </button>
                      {!isActive && canManagePipelines && (
                        <button
                          type="button"
                          disabled={restoreVersionMutation.isPending}
                          data-testid={`restore-version-${v.versionNumber}`}
                          onClick={() => restoreVersionMutation.mutate(v.id)}
                          className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                        >
                          Restore
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {!versionsQuery.isLoading && versions.length === 0 && (
                <p className="py-4 text-center text-xs text-slate-500">
                  No pipeline versions recorded yet.
                </p>
              )}
            </div>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
