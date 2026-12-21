'use client';

import type {
  ExpandLineageResponseDto,
  LineageExecutionSummaryDto,
  LineageNodeDto,
  LineageSourceProvenanceDto,
} from '@dmgw/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import React, { Suspense, useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { pipelineApi } from '@/lib/pipeline-api';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

function ExecutionPill({
  projectId,
  exec,
  label,
}: {
  projectId: string;
  exec: LineageExecutionSummaryDto;
  label?: string;
}) {
  return (
    <Link
      href={`/projects/${projectId}/executions/${exec.id}`}
      data-testid={`lineage-execution-${exec.id}`}
      className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-800 hover:bg-indigo-100"
    >
      <span className="font-mono font-semibold">Exec #{exec.id}</span>
      {exec.transformerNodeName && <span>{exec.transformerNodeName}</span>}
      {exec.transformationVersionNumber !== undefined && (
        <span className="font-mono text-indigo-600">v{exec.transformationVersionNumber}</span>
      )}
      {label && <span className="font-mono text-slate-600">({label})</span>}
    </Link>
  );
}

function OriginStopPill({
  versionId,
  provenance,
}: {
  versionId: string;
  provenance: LineageSourceProvenanceDto;
}) {
  return (
    <div
      data-testid={`lineage-origin-stop-${versionId}`}
      className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-900"
    >
      <span className="font-semibold">Origin: Source / Import</span>
      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-emerald-800">
        {provenance.originType}
      </span>
      {provenance.sourceChangeRequestId && (
        <span className="font-mono text-[11px]">CR #{provenance.sourceChangeRequestId}</span>
      )}
      {provenance.sourceChangeSetId && (
        <span className="font-mono text-[11px]">CS #{provenance.sourceChangeSetId}</span>
      )}
      {provenance.sourceBatchId && (
        <span className="font-mono text-[11px]">Batch #{provenance.sourceBatchId}</span>
      )}
    </div>
  );
}

function LineageViewerContent() {
  const { projectId, versionId } = useParams<{
    projectId: string;
    versionId: string;
  }>();
  const searchParams = useSearchParams();
  const dataNodeId = searchParams.get('dataNodeId');

  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId } = useWorkspace();

  const [nodesMap, setNodesMap] = useState<Map<string, LineageNodeDto>>(new Map());
  const [upstreamMap, setUpstreamMap] = useState<Map<string, ExpandLineageResponseDto>>(new Map());
  const [downstreamMap, setDownstreamMap] = useState<Map<string, ExpandLineageResponseDto>>(
    new Map(),
  );
  const [depthMap, setDepthMap] = useState<Map<string, number>>(new Map());
  const [visitedVersionIds, setVisitedVersionIds] = useState<string[]>([]);
  const [collapsedSet, setCollapsedSet] = useState<Set<string>>(new Set());
  const [expandingKey, setExpandingKey] = useState<string | null>(null);
  const [expandError, setExpandError] = useState<unknown>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const initialQuery = useQuery({
    queryKey: ['lineage-initial', versionId, dataNodeId ?? 'direct'],
    queryFn: () =>
      dataNodeId
        ? pipelineApi.getDataNodeVersionLineage(dataNodeId, versionId)
        : pipelineApi.getVersionLineage(versionId),
    enabled: Boolean(me && versionId),
  });

  useEffect(() => {
    const init = initialQuery.data;
    if (!init) return;

    const nextNodes = new Map<string, LineageNodeDto>();
    const nextDepth = new Map<string, number>();
    const visited = new Set<string>();

    nextNodes.set(init.root.datasetVersionId, init.root);
    nextDepth.set(init.root.datasetVersionId, 0);
    visited.add(init.root.datasetVersionId);

    for (const up of init.initialExpansion.upstreamNodes) {
      nextNodes.set(up.datasetVersionId, up);
      if (!nextDepth.has(up.datasetVersionId)) {
        nextDepth.set(up.datasetVersionId, 1);
      }
      visited.add(up.datasetVersionId);
    }

    const nextUpstream = new Map<string, ExpandLineageResponseDto>();
    nextUpstream.set(init.root.datasetVersionId, init.initialExpansion);

    setNodesMap(nextNodes);
    setUpstreamMap(nextUpstream);
    setDownstreamMap(new Map());
    setDepthMap(nextDepth);
    setVisitedVersionIds(Array.from(visited));
    setCollapsedSet(new Set());
    setExpandError(null);
  }, [initialQuery.data]);

  const root = initialQuery.data?.root ?? null;
  const maxDepth = initialQuery.data?.initialExpansion.maxDepth ?? 50;
  const maxExpandNodes = initialQuery.data?.initialExpansion.maxExpandNodes ?? 50;

  async function handleExpand(
    targetVersionId: string,
    direction: 'UPSTREAM' | 'DOWNSTREAM',
    cursor?: string | null,
  ) {
    const key = `${targetVersionId}:${direction}:${cursor ?? 'first'}`;
    setExpandingKey(key);
    setExpandError(null);
    const currentDepth = depthMap.get(targetVersionId) ?? 0;

    try {
      const res = await pipelineApi.expandLineage({
        datasetVersionId: targetVersionId,
        direction,
        cursor: cursor ?? undefined,
        visitedVersionIds,
        currentDepth,
      });

      const discovered: LineageNodeDto[] = [
        ...res.upstreamNodes,
        ...res.downstreamEdges.map((e) => e.targetNode),
      ];

      setNodesMap((prev) => {
        const next = new Map(prev);
        for (const n of discovered) {
          if (!next.has(n.datasetVersionId)) {
            next.set(n.datasetVersionId, n);
          }
        }
        return next;
      });

      setDepthMap((prev) => {
        const next = new Map(prev);
        for (const n of discovered) {
          if (!next.has(n.datasetVersionId)) {
            next.set(n.datasetVersionId, currentDepth + 1);
          }
        }
        return next;
      });

      setVisitedVersionIds((prev) => {
        const set = new Set(prev);
        for (const n of discovered) set.add(n.datasetVersionId);
        return Array.from(set);
      });

      if (direction === 'UPSTREAM') {
        setUpstreamMap((prev) => {
          const next = new Map(prev);
          const existing = cursor ? prev.get(targetVersionId) : undefined;
          next.set(
            targetVersionId,
            existing
              ? {
                  ...res,
                  upstreamNodes: [...existing.upstreamNodes, ...res.upstreamNodes],
                }
              : res,
          );
          return next;
        });
      } else {
        setDownstreamMap((prev) => {
          const next = new Map(prev);
          const existing = cursor ? prev.get(targetVersionId) : undefined;
          next.set(
            targetVersionId,
            existing
              ? {
                  ...res,
                  downstreamEdges: [...existing.downstreamEdges, ...res.downstreamEdges],
                }
              : res,
          );
          return next;
        });
      }

      setCollapsedSet((prev) => {
        if (!prev.has(targetVersionId)) return prev;
        const next = new Set(prev);
        next.delete(targetVersionId);
        return next;
      });
    } catch (err) {
      setExpandError(err);
    } finally {
      setExpandingKey(null);
    }
  }

  function toggleCollapse(targetVersionId: string) {
    setCollapsedSet((prev) => {
      const next = new Set(prev);
      if (next.has(targetVersionId)) {
        next.delete(targetVersionId);
      } else {
        next.add(targetVersionId);
      }
      return next;
    });
  }

  function renderNodeBranch(
    node: LineageNodeDto,
    isRoot: boolean,
    renderPath: Set<string>,
  ): React.ReactNode {
    const id = node.datasetVersionId;
    const depth = depthMap.get(id) ?? 0;
    const upExp = upstreamMap.get(id);
    const downExp = downstreamMap.get(id);
    const isCollapsed = collapsedSet.has(id);
    const hasLoadedChildren = Boolean(upExp || downExp);

    const canExpandUp = node.hasMoreUpstream && !node.isDeduplicated && depth < maxDepth && !upExp;
    const canExpandDown = !node.isDeduplicated && depth < maxDepth && !downExp;

    const nextPath = new Set(renderPath);
    nextPath.add(id);

    return (
      <div
        key={`${id}-${node.inputName ?? ''}-${node.outputName ?? ''}`}
        className={isRoot ? 'space-y-4' : 'space-y-3 border-l-2 border-slate-200 pl-4'}
      >
        <div
          data-testid={isRoot ? 'lineage-root-card' : `lineage-node-${id}`}
          className={`rounded-xl border p-4 shadow-xs ${
            isRoot ? 'border-indigo-300 bg-indigo-50/30' : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-slate-900">
                  {node.datasetCode ? `${node.datasetCode} — ` : ''}
                  {node.datasetName ?? `Dataset #${node.datasetId}`}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-800">
                  v{node.versionNumber ?? id}
                </span>
                {node.status && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                    {node.status}
                  </span>
                )}
                <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-[11px] text-indigo-700">
                  {node.originType}
                </span>
                {node.inputName && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                    in: {node.inputName}
                  </span>
                )}
                {node.outputName && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                    out: {node.outputName}
                  </span>
                )}
                {node.isOutdated && (
                  <span
                    data-testid={`lineage-outdated-${id}`}
                    className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800"
                  >
                    OUTDATED
                  </span>
                )}
                {node.isDeduplicated && (
                  <span
                    data-testid={`lineage-dedup-${id}`}
                    className="rounded-full bg-purple-100 px-2.5 py-0.5 text-[11px] font-semibold text-purple-800"
                  >
                    Already shown in graph (Deduplicated)
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                <span className="font-mono">Version #{id}</span>
                <span>Depth {depth}</span>
                <Link
                  href={`/projects/${projectId}/datasets/${node.datasetId}/versions/${id}`}
                  className="font-medium text-indigo-600 hover:underline"
                >
                  Open Version Detail &rarr;
                </Link>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canExpandUp && (
                <button
                  type="button"
                  data-testid={`expand-upstream-${id}`}
                  disabled={expandingKey !== null}
                  onClick={() => handleExpand(id, 'UPSTREAM')}
                  className="rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                >
                  {expandingKey === `${id}:UPSTREAM:first`
                    ? 'Expanding...'
                    : 'Expand Upstream (1-hop)'}
                </button>
              )}
              {canExpandDown && (
                <button
                  type="button"
                  data-testid={`expand-downstream-${id}`}
                  disabled={expandingKey !== null}
                  onClick={() => handleExpand(id, 'DOWNSTREAM')}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {expandingKey === `${id}:DOWNSTREAM:first`
                    ? 'Expanding...'
                    : 'Expand Downstream (1-hop)'}
                </button>
              )}
              {hasLoadedChildren && (
                <button
                  type="button"
                  data-testid={`collapse-node-${id}`}
                  onClick={() => toggleCollapse(id)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                >
                  {isCollapsed ? 'Show Branches' : 'Collapse'}
                </button>
              )}
            </div>
          </div>
        </div>

        {!isCollapsed && upExp && (
          <div className="space-y-3 pl-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-semibold uppercase tracking-wide text-[11px] text-slate-500">
                Upstream
              </span>
              {upExp.execution && <ExecutionPill projectId={projectId} exec={upExp.execution} />}
              {upExp.sourceProvenance && (
                <OriginStopPill versionId={id} provenance={upExp.sourceProvenance} />
              )}
            </div>

            {upExp.upstreamNodes.map((child) =>
              renderPath.has(child.datasetVersionId) && !child.isDeduplicated
                ? null
                : renderNodeBranch(child, false, nextPath),
            )}

            {upExp.hasMore && upExp.nextCursor && (
              <button
                type="button"
                data-testid={`load-more-upstream-${id}`}
                disabled={expandingKey !== null}
                onClick={() => handleExpand(id, 'UPSTREAM', upExp.nextCursor)}
                className="rounded-lg border border-indigo-200 bg-white px-3 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
              >
                Load More Upstream...
              </button>
            )}
          </div>
        )}

        {!isCollapsed && downExp && (
          <div className="space-y-3 pl-2">
            <p className="font-semibold uppercase tracking-wide text-[11px] text-slate-500">
              Downstream ({downExp.downstreamEdges.length})
            </p>

            {downExp.downstreamEdges.length === 0 ? (
              <p className="text-xs text-slate-500">No downstream executions found.</p>
            ) : (
              downExp.downstreamEdges.map((edge, idx) => (
                <div key={`${edge.execution.id}-${edge.targetNode.datasetVersionId}-${idx}`} className="space-y-2">
                  <ExecutionPill
                    projectId={projectId}
                    exec={edge.execution}
                    label={`${edge.inputName} -> ${edge.outputName}`}
                  />
                  {renderPath.has(edge.targetNode.datasetVersionId) &&
                  !edge.targetNode.isDeduplicated
                    ? null
                    : renderNodeBranch(edge.targetNode, false, nextPath)}
                </div>
              ))
            )}

            {downExp.hasMore && downExp.nextCursor && (
              <button
                type="button"
                data-testid={`load-more-downstream-${id}`}
                disabled={expandingKey !== null}
                onClick={() => handleExpand(id, 'DOWNSTREAM', downExp.nextCursor)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Load More Downstream...
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <AppShell
      title="Dataset Version Lineage"
      subtitle="Read-only lazy 1-hop upstream and downstream provenance viewer"
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-4">
            <span>
              Max Depth: <strong className="font-mono text-slate-900">{maxDepth}</strong>
            </span>
            <span>
              Max Nodes / Expand:{' '}
              <strong className="font-mono text-slate-900">{maxExpandNodes}</strong>
            </span>
            <span>
              Loaded Versions: <strong className="font-mono text-slate-900">{nodesMap.size}</strong>
            </span>
          </div>
          {initialQuery.data?.dataNode && (
            <Link
              href={`/projects/${projectId}/pipelines/${initialQuery.data.dataNode.pipelineId}`}
              className="font-medium text-indigo-600 hover:underline"
            >
              Data Node: {initialQuery.data.dataNode.name} &rarr;
            </Link>
          )}
        </div>

        <ErrorAlert error={initialQuery.error ?? expandError} />

        {initialQuery.isLoading && (
          <p className="text-sm text-slate-500">Loading initial lineage...</p>
        )}

        {root && renderNodeBranch(root, true, new Set())}
      </div>
    </AppShell>
  );
}

export default function DatasetVersionLineagePage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-slate-50">
          <p className="text-sm text-slate-500">Loading lineage viewer...</p>
        </main>
      }
    >
      <LineageViewerContent />
    </Suspense>
  );
}
