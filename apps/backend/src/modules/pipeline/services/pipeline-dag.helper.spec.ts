import { ErrorCode, PipelineEdgeRole, PipelineNodeType } from '@dmgw/shared';
import { AppError } from '../../../core/common/app-error';
import {
  detectCycleInDirectedGraph,
  validatePipelineGraphStructure,
} from './pipeline-dag.helper';

describe('pipeline-dag.helper', () => {
  const dataNode = (nodeKey: string, datasetId: string) => ({
    nodeKey,
    nodeType: PipelineNodeType.DATA_NODE,
    name: `Data ${nodeKey}`,
    datasetId,
  });

  const transformerNode = (nodeKey: string) => ({
    nodeKey,
    nodeType: PipelineNodeType.TRANSFORMER_NODE,
    name: `Transformer ${nodeKey}`,
  });

  it('detects self-loops in detectCycleInDirectedGraph and rejects them in validatePipelineGraphStructure', () => {
    const cycle = detectCycleInDirectedGraph(['t1'], [{ sourceNodeKey: 't1', targetNodeKey: 't1' }]);
    expect(cycle).toEqual({ hasCycle: true, cycleNodeKeys: ['t1'] });

    expect(() =>
      validatePipelineGraphStructure({
        nodes: [transformerNode('t1')],
        edges: [{ sourceNodeKey: 't1', targetNodeKey: 't1' }],
        maxDagNodes: 100,
      }),
    ).toThrow(AppError);
  });

  it('detects 2-node cycle (D1 -> T1 -> D1)', () => {
    try {
      validatePipelineGraphStructure({
        nodes: [dataNode('d1', '10'), transformerNode('t1')],
        edges: [
          { sourceNodeKey: 'd1', targetNodeKey: 't1' },
          { sourceNodeKey: 't1', targetNodeKey: 'd1' },
        ],
        maxDagNodes: 100,
      });
      fail('Expected DAG_CYCLE_DETECTED');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.DAG_CYCLE_DETECTED);
      expect((err as AppError).details).toEqual({ cycleNodeKeys: ['d1', 't1'] });
    }
  });

  it('detects multi-hop cycle (D1 -> T1 -> D2 -> T2 -> D1)', () => {
    try {
      validatePipelineGraphStructure({
        nodes: [
          dataNode('d1', '10'),
          transformerNode('t1'),
          dataNode('d2', '20'),
          transformerNode('t2'),
          dataNode('d_outside', '30'),
        ],
        edges: [
          { sourceNodeKey: 'd_outside', targetNodeKey: 't1' },
          { sourceNodeKey: 'd1', targetNodeKey: 't1' },
          { sourceNodeKey: 't1', targetNodeKey: 'd2' },
          { sourceNodeKey: 'd2', targetNodeKey: 't2' },
          { sourceNodeKey: 't2', targetNodeKey: 'd1' },
        ],
        maxDagNodes: 100,
      });
      fail('Expected DAG_CYCLE_DETECTED');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.DAG_CYCLE_DETECTED);
      expect((err as AppError).details).toEqual({ cycleNodeKeys: ['d1', 'd2', 't1', 't2'] });
    }
  });

  it('rejects duplicate datasetId across DATA_NODEs', () => {
    try {
      validatePipelineGraphStructure({
        nodes: [dataNode('d1', '10'), dataNode('d2', '10')],
        edges: [],
        maxDagNodes: 100,
      });
      fail('Expected VALIDATION_ERROR');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.VALIDATION_ERROR);
    }
  });

  it('rejects forbidden DATA_NODE -> DATA_NODE and TRANSFORMER_NODE -> TRANSFORMER_NODE edges', () => {
    expect(() =>
      validatePipelineGraphStructure({
        nodes: [dataNode('d1', '10'), dataNode('d2', '20')],
        edges: [{ sourceNodeKey: 'd1', targetNodeKey: 'd2' }],
        maxDagNodes: 100,
      }),
    ).toThrow(AppError);

    expect(() =>
      validatePipelineGraphStructure({
        nodes: [transformerNode('t1'), transformerNode('t2')],
        edges: [{ sourceNodeKey: 't1', targetNodeKey: 't2' }],
        maxDagNodes: 100,
      }),
    ).toThrow(AppError);
  });

  it('rejects mismatched explicit edgeRole and duplicate edges', () => {
    expect(() =>
      validatePipelineGraphStructure({
        nodes: [dataNode('d1', '10'), transformerNode('t1')],
        edges: [{ sourceNodeKey: 'd1', targetNodeKey: 't1', edgeRole: PipelineEdgeRole.OUTPUT }],
        maxDagNodes: 100,
      }),
    ).toThrow(AppError);

    expect(() =>
      validatePipelineGraphStructure({
        nodes: [dataNode('d1', '10'), transformerNode('t1')],
        edges: [
          { sourceNodeKey: 'd1', targetNodeKey: 't1', contractKey: 'in_a' },
          { sourceNodeKey: 'd1', targetNodeKey: 't1', contractKey: 'in_a' },
        ],
        maxDagNodes: 100,
      }),
    ).toThrow(AppError);
  });

  it('accepts valid fan-in, fan-out, and multi-stage chained DAG with inferred edge roles', () => {
    const result = validatePipelineGraphStructure({
      nodes: [
        dataNode('d_in1', '1'),
        dataNode('d_in2', '2'),
        transformerNode('t1'),
        dataNode('d_mid1', '3'),
        dataNode('d_mid2', '4'),
        transformerNode('t2'),
        dataNode('d_final', '5'),
      ],
      edges: [
        { sourceNodeKey: 'd_in1', targetNodeKey: 't1', contractKey: 'left' },
        { sourceNodeKey: 'd_in2', targetNodeKey: 't1', contractKey: 'right' },
        { sourceNodeKey: 't1', targetNodeKey: 'd_mid1', contractKey: 'out_a' },
        { sourceNodeKey: 't1', targetNodeKey: 'd_mid2', contractKey: 'out_b' },
        { sourceNodeKey: 'd_mid1', targetNodeKey: 't2', contractKey: 'in_mid' },
        { sourceNodeKey: 't2', targetNodeKey: 'd_final', contractKey: 'final' },
      ],
      maxDagNodes: 100,
    });

    expect(result.normalizedEdges).toEqual([
      { sourceNodeKey: 'd_in1', targetNodeKey: 't1', edgeRole: PipelineEdgeRole.INPUT, contractKey: 'left' },
      { sourceNodeKey: 'd_in2', targetNodeKey: 't1', edgeRole: PipelineEdgeRole.INPUT, contractKey: 'right' },
      { sourceNodeKey: 't1', targetNodeKey: 'd_mid1', edgeRole: PipelineEdgeRole.OUTPUT, contractKey: 'out_a' },
      { sourceNodeKey: 't1', targetNodeKey: 'd_mid2', edgeRole: PipelineEdgeRole.OUTPUT, contractKey: 'out_b' },
      { sourceNodeKey: 'd_mid1', targetNodeKey: 't2', edgeRole: PipelineEdgeRole.INPUT, contractKey: 'in_mid' },
      { sourceNodeKey: 't2', targetNodeKey: 'd_final', edgeRole: PipelineEdgeRole.OUTPUT, contractKey: 'final' },
    ]);
  });

  it('rejects graphs exceeding maxDagNodes with DAG_NODE_LIMIT_EXCEEDED', () => {
    try {
      validatePipelineGraphStructure({
        nodes: [dataNode('d1', '1'), transformerNode('t1'), dataNode('d2', '2')],
        edges: [],
        maxDagNodes: 2,
      });
      fail('Expected DAG_NODE_LIMIT_EXCEEDED');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.DAG_NODE_LIMIT_EXCEEDED);
      expect((err as AppError).details).toEqual({ nodeCount: 3, maxDagNodes: 2 });
    }
  });
});
