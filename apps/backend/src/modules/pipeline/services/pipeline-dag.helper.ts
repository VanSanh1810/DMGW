import {
  ErrorCode,
  PipelineEdgeRole,
  PipelineNodeType,
  type SavePipelineGraphEdgeInputDto,
  type SavePipelineGraphNodeInputDto,
} from '@dmgw/shared';
import { HttpStatus } from '@nestjs/common';
import { AppError } from '../../../core/common/app-error';

export interface NormalizedPipelineEdge {
  sourceNodeKey: string;
  targetNodeKey: string;
  edgeRole: PipelineEdgeRole;
  contractKey: string | null;
}

export function detectCycleInDirectedGraph(
  nodeKeys: string[],
  edges: Array<{ sourceNodeKey: string; targetNodeKey: string }>,
): { hasCycle: boolean; cycleNodeKeys: string[] } {
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const key of nodeKeys) {
    if (!inDegree.has(key)) {
      inDegree.set(key, 0);
      adjacency.set(key, []);
    }
  }

  for (const edge of edges) {
    if (!inDegree.has(edge.sourceNodeKey) || !inDegree.has(edge.targetNodeKey)) {
      continue;
    }
    adjacency.get(edge.sourceNodeKey)!.push(edge.targetNodeKey);
    inDegree.set(edge.targetNodeKey, (inDegree.get(edge.targetNodeKey) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [key, deg] of inDegree.entries()) {
    if (deg === 0) {
      queue.push(key);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    for (const next of adjacency.get(current) ?? []) {
      const updated = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, updated);
      if (updated === 0) {
        queue.push(next);
      }
    }
  }

  const cycleNodeKeys: string[] = [];
  for (const [key, deg] of inDegree.entries()) {
    if (deg > 0) {
      cycleNodeKeys.push(key);
    }
  }
  cycleNodeKeys.sort((a, b) => a.localeCompare(b));

  return {
    hasCycle: cycleNodeKeys.length > 0,
    cycleNodeKeys,
  };
}

export function validatePipelineGraphStructure(params: {
  nodes: SavePipelineGraphNodeInputDto[];
  edges: SavePipelineGraphEdgeInputDto[];
  maxDagNodes: number;
}): { normalizedEdges: NormalizedPipelineEdge[] } {
  const { nodes, edges, maxDagNodes } = params;

  if (nodes.length > maxDagNodes) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.DAG_NODE_LIMIT_EXCEEDED,
      `Pipeline DAG exceeds maximum allowed nodes (${maxDagNodes}).`,
      { nodeCount: nodes.length, maxDagNodes },
    );
  }

  const nodeByKey = new Map<string, SavePipelineGraphNodeInputDto>();
  const seenDatasetIds = new Set<string>();

  for (const node of nodes) {
    const key = node.nodeKey?.trim() ?? '';
    if (!key) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Every node must have a non-empty nodeKey.',
      );
    }
    if (nodeByKey.has(key)) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `Duplicate nodeKey '${key}' in pipeline graph.`,
        { nodeKey: key },
      );
    }

    if (node.nodeType === PipelineNodeType.DATA_NODE) {
      if (!node.datasetId) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `DATA_NODE '${key}' must specify datasetId.`,
          { nodeKey: key },
        );
      }
      if (seenDatasetIds.has(node.datasetId)) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Dataset '${node.datasetId}' can appear in at most one DATA_NODE per pipeline version.`,
          { datasetId: node.datasetId, nodeKey: key },
        );
      }
      seenDatasetIds.add(node.datasetId);
    } else if (node.nodeType === PipelineNodeType.TRANSFORMER_NODE) {
      if (node.datasetId !== undefined && node.datasetId !== null) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `TRANSFORMER_NODE '${key}' must not specify datasetId.`,
          { nodeKey: key },
        );
      }
    } else {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `Invalid nodeType for node '${key}'.`,
        { nodeKey: key },
      );
    }

    nodeByKey.set(key, node);
  }

  const normalizedEdges: NormalizedPipelineEdge[] = [];
  const seenEdgeKeys = new Set<string>();

  for (const edge of edges) {
    const sourceNodeKey = edge.sourceNodeKey?.trim() ?? '';
    const targetNodeKey = edge.targetNodeKey?.trim() ?? '';
    const source = nodeByKey.get(sourceNodeKey);
    const target = nodeByKey.get(targetNodeKey);

    if (!source || !target) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `Edge '${sourceNodeKey}' -> '${targetNodeKey}' references a nodeKey not present in nodes.`,
        { sourceNodeKey, targetNodeKey },
      );
    }

    if (sourceNodeKey === targetNodeKey) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `Self-loop edge on node '${sourceNodeKey}' is not allowed.`,
        { nodeKey: sourceNodeKey },
      );
    }

    let edgeRole: PipelineEdgeRole;
    if (
      source.nodeType === PipelineNodeType.DATA_NODE &&
      target.nodeType === PipelineNodeType.TRANSFORMER_NODE
    ) {
      edgeRole = PipelineEdgeRole.INPUT;
    } else if (
      source.nodeType === PipelineNodeType.TRANSFORMER_NODE &&
      target.nodeType === PipelineNodeType.DATA_NODE
    ) {
      edgeRole = PipelineEdgeRole.OUTPUT;
    } else {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `Edge '${sourceNodeKey}' -> '${targetNodeKey}' violates bipartite rule (must connect DATA_NODE and TRANSFORMER_NODE).`,
        { sourceNodeKey, targetNodeKey, sourceType: source.nodeType, targetType: target.nodeType },
      );
    }

    if (edge.edgeRole && edge.edgeRole !== edgeRole) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `Edge '${sourceNodeKey}' -> '${targetNodeKey}' has edgeRole '${edge.edgeRole}' but expected '${edgeRole}'.`,
        { sourceNodeKey, targetNodeKey, expectedRole: edgeRole, providedRole: edge.edgeRole },
      );
    }

    const contractKey = edge.contractKey?.trim() || null;
    const dedupeKey = `${sourceNodeKey}\u0000${targetNodeKey}\u0000${contractKey ?? ''}`;
    if (seenEdgeKeys.has(dedupeKey)) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `Duplicate edge '${sourceNodeKey}' -> '${targetNodeKey}' (${contractKey ?? 'default'}).`,
        { sourceNodeKey, targetNodeKey, contractKey },
      );
    }
    seenEdgeKeys.add(dedupeKey);

    normalizedEdges.push({
      sourceNodeKey,
      targetNodeKey,
      edgeRole,
      contractKey,
    });
  }

  const cycleResult = detectCycleInDirectedGraph(Array.from(nodeByKey.keys()), normalizedEdges);
  if (cycleResult.hasCycle) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ErrorCode.DAG_CYCLE_DETECTED,
      'Pipeline DAG contains a cycle.',
      { cycleNodeKeys: cycleResult.cycleNodeKeys },
    );
  }

  return { normalizedEdges };
}
