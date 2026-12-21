'use client';

import {
  DatasetVersionStatus,
  EntityStatus,
  ErrorCode,
  LogStreamType,
  Permission,
  RuntimeImageStatus,
  type TransformationDependencyManifest,
  type TransformationInputContract,
  type TransformationOutputContract,
  type TransformationRunLogEntryDto,
  TransformationRunMode,
  TransformationRunStatus,
  type TransformationVersionDto,
} from '@dmgw/shared';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { ApiClientError, generateIdempotencyKey } from '@/lib/api-client';
import { datasetApi } from '@/lib/dataset-api';
import { pipelineApi } from '@/lib/pipeline-api';
import { hasProjectPermission } from '@/lib/rbac';
import { versioningApi } from '@/lib/versioning-api';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

const STARTER_CODE = `def transform(inputs, context):
    df = inputs["source"].copy()
    print("Processed rows:", len(df))
    return {"output": df}
`;

const NON_TERMINAL_RUN_STATUSES = new Set<TransformationRunStatus>([
  TransformationRunStatus.QUEUED,
  TransformationRunStatus.RUNNING,
  TransformationRunStatus.CANCELLING,
]);

function isNonTerminalRunStatus(status?: TransformationRunStatus | null): boolean {
  return Boolean(status && NON_TERMINAL_RUN_STATUSES.has(status));
}

function runStatusBadgeClass(status: TransformationRunStatus): string {
  switch (status) {
    case TransformationRunStatus.SUCCESS:
      return 'bg-emerald-100 text-emerald-700';
    case TransformationRunStatus.QUEUED:
    case TransformationRunStatus.RUNNING:
    case TransformationRunStatus.CANCELLING:
      return 'bg-amber-100 text-amber-800';
    case TransformationRunStatus.CANCELLED:
      return 'bg-slate-200 text-slate-700';
    default:
      return 'bg-red-100 text-red-700';
  }
}

interface InputRow {
  key: string;
  datasetId: string;
}

interface OutputRow {
  key: string;
  targetDatasetId: string;
}

export default function TransformationWorkbenchPage() {
  const { projectId, pipelineId, nodeId } = useParams<{
    projectId: string;
    pipelineId: string;
    nodeId: string;
  }>();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId } = useWorkspace();

  const [sourceCode, setSourceCode] = useState(STARTER_CODE);
  const [runtimeImageId, setRuntimeImageId] = useState('');
  const [selectedDeps, setSelectedDeps] = useState<Record<string, boolean>>({});
  const [inputRows, setInputRows] = useState<InputRow[]>([{ key: 'source', datasetId: '' }]);
  const [outputRows, setOutputRows] = useState<OutputRow[]>([
    { key: 'output', targetDatasetId: '' },
  ]);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [editorInitialized, setEditorInitialized] = useState(false);

  const [selectedInputVersions, setSelectedInputVersions] = useState<Record<string, string>>({});
  const [runParametersText, setRunParametersText] = useState('');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedPreviewOutput, setSelectedPreviewOutput] = useState<string>('');
  const [logEntries, setLogEntries] = useState<TransformationRunLogEntryDto[]>([]);
  const [error, setError] = useState<unknown>(null);

  const cursorOffsetRef = useRef(0);
  const activeLogRunIdRef = useRef<string | null>(null);
  const lastDraftInvalidatedRunIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const canManageTransform = hasProjectPermission(me, projectId, Permission.TRANSFORM_MANAGE);
  const canExecuteTransform = hasProjectPermission(me, projectId, Permission.TRANSFORM_EXECUTE);
  const canCancelTransform = hasProjectPermission(me, projectId, Permission.TRANSFORM_CANCEL);

  const pipelineQuery = useQuery({
    queryKey: ['pipeline', pipelineId],
    queryFn: () => pipelineApi.getPipeline(pipelineId),
    enabled: Boolean(me && pipelineId),
  });

  const transformersQuery = useQuery({
    queryKey: ['pipeline-transformers', pipelineId],
    queryFn: () => pipelineApi.listTransformers(pipelineId),
    enabled: Boolean(me && pipelineId),
  });

  const runtimeImagesQuery = useQuery({
    queryKey: ['runtime-images'],
    queryFn: () => pipelineApi.listRuntimeImages(),
    enabled: Boolean(me),
  });

  const datasetsQuery = useQuery({
    queryKey: ['project-datasets-all', projectId],
    queryFn: () => datasetApi.listDatasets({ projectId, status: EntityStatus.ACTIVE, limit: 100 }),
    enabled: Boolean(me && projectId),
  });

  const versionsQuery = useQuery({
    queryKey: ['transformer-versions', nodeId],
    queryFn: () => pipelineApi.listVersions(nodeId, { limit: 50 }),
    enabled: Boolean(me && nodeId),
  });

  const runsQuery = useQuery({
    queryKey: ['transformer-runs', nodeId],
    queryFn: () => pipelineApi.listRuns(nodeId, { limit: 30 }),
    enabled: Boolean(me && nodeId),
    refetchInterval: (q) =>
      q.state.data?.data.some((r) => isNonTerminalRunStatus(r.status)) ? 2500 : false,
  });

  const selectedRunQuery = useQuery({
    queryKey: ['transformation-run', selectedRunId],
    queryFn: () => pipelineApi.getRun(selectedRunId!),
    enabled: Boolean(me && selectedRunId),
    refetchInterval: (q) => (isNonTerminalRunStatus(q.state.data?.status) ? 2500 : false),
  });

  const currentDraftQuery = useQuery({
    queryKey: ['transformer-draft', nodeId],
    queryFn: () => pipelineApi.getCurrentDraft(nodeId),
    enabled: Boolean(me && nodeId),
  });

  const activeImages = useMemo(
    () => (runtimeImagesQuery.data ?? []).filter((img) => img.status === RuntimeImageStatus.ACTIVE),
    [runtimeImagesQuery.data],
  );
  const datasets = useMemo(() => datasetsQuery.data?.data ?? [], [datasetsQuery.data]);
  const versions = useMemo(() => versionsQuery.data?.data ?? [], [versionsQuery.data]);
  const runs = useMemo(() => runsQuery.data?.data ?? [], [runsQuery.data]);
  const currentNode = useMemo(
    () => (transformersQuery.data ?? []).find((n) => n.id === nodeId) ?? null,
    [transformersQuery.data, nodeId],
  );
  const selectedImage = useMemo(
    () => activeImages.find((img) => img.id === runtimeImageId) ?? null,
    [activeImages, runtimeImageId],
  );

  const loadVersionIntoEditor = (v: TransformationVersionDto) => {
    setSelectedVersionId(v.id);
    setSourceCode(v.sourceCode);
    setRuntimeImageId(v.runtimeImageId);
    const img = activeImages.find((item) => item.id === v.runtimeImageId);
    const nextDeps: Record<string, boolean> = {};
    if (img) {
      for (const pkg of Object.keys(img.allowedPackages)) {
        nextDeps[pkg] = pkg in v.dependencyManifest;
      }
    } else {
      for (const pkg of Object.keys(v.dependencyManifest)) {
        nextDeps[pkg] = true;
      }
    }
    setSelectedDeps(nextDeps);
    const inEntries = Object.entries(v.inputContract).map(([key, entry]) => ({
      key,
      datasetId: entry.datasetId,
    }));
    const outEntries = Object.entries(v.outputContract).map(([key, entry]) => ({
      key,
      targetDatasetId: entry.targetDatasetId,
    }));
    setInputRows(inEntries.length > 0 ? inEntries : [{ key: 'source', datasetId: '' }]);
    setOutputRows(outEntries.length > 0 ? outEntries : [{ key: 'output', targetDatasetId: '' }]);
    setSelectedInputVersions({});
  };

  // Initialize editor from latest version or defaults once dependencies load
  useEffect(() => {
    if (editorInitialized || !versionsQuery.isSuccess || !runtimeImagesQuery.isSuccess) return;

    if (versions.length > 0) {
      const latest = versions[0]!;
      loadVersionIntoEditor(latest);
      setEditorInitialized(true);
      return;
    }

    const defaultImg = activeImages.find((img) => img.isDefault) ?? activeImages[0];
    if (defaultImg) {
      setRuntimeImageId(defaultImg.id);
      const allChecked: Record<string, boolean> = {};
      for (const pkg of Object.keys(defaultImg.allowedPackages)) {
        allChecked[pkg] = true;
      }
      setSelectedDeps(allChecked);
    }
    setEditorInitialized(true);
  }, [editorInitialized, versionsQuery.isSuccess, runtimeImagesQuery.isSuccess, versions, activeImages]);

  // Fill default dataset selection when no versions exist yet
  useEffect(() => {
    if (datasets.length === 0 || versions.length > 0) return;
    const firstId = datasets[0]!.id;
    setInputRows((prev) =>
      prev.length === 1 && prev[0]!.datasetId === ''
        ? [{ key: prev[0]!.key, datasetId: firstId }]
        : prev,
    );
    setOutputRows((prev) =>
      prev.length === 1 && prev[0]!.targetDatasetId === ''
        ? [{ key: prev[0]!.key, targetDatasetId: firstId }]
        : prev,
    );
  }, [datasets, versions.length]);

  // Auto-select latest run if none selected
  useEffect(() => {
    if (!selectedRunId && runs.length > 0) {
      setSelectedRunId(runs[0]!.id);
    }
  }, [runs, selectedRunId]);

  const activeVersion = useMemo(
    () => versions.find((v) => v.id === selectedVersionId) ?? versions[0] ?? null,
    [versions, selectedVersionId],
  );

  const activeInputContractEntries = useMemo(
    () => Object.entries(activeVersion?.inputContract ?? {}),
    [activeVersion],
  );

  const uniqueInputDatasetIds = useMemo(
    () => Array.from(new Set(activeInputContractEntries.map(([, entry]) => entry.datasetId))),
    [activeInputContractEntries],
  );

  const datasetVersionQueries = useQueries({
    queries: uniqueInputDatasetIds.map((datasetId) => ({
      queryKey: ['dataset-versions-for-run', datasetId],
      queryFn: () => versioningApi.listVersions(datasetId, { limit: 50 }),
      enabled: Boolean(me && datasetId),
    })),
  });

  const versionsByDatasetId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof Array.prototype.slice>>();
    uniqueInputDatasetIds.forEach((dsId, idx) => {
      const items = (datasetVersionQueries[idx]?.data?.data ?? []).filter(
        (v) =>
          v.status === DatasetVersionStatus.PUBLISHED ||
          v.status === DatasetVersionStatus.SUPERSEDED,
      );
      map.set(dsId, items);
    });
    return map;
  }, [uniqueInputDatasetIds, datasetVersionQueries]);

  const selectedRun =
    selectedRunQuery.data ?? runs.find((r) => r.id === selectedRunId) ?? null;

  const isSelectedExecTestSuccess =
    selectedRun?.runMode === TransformationRunMode.EXEC_TEST &&
    selectedRun.status === TransformationRunStatus.SUCCESS;

  const execTestResultQuery = useQuery({
    queryKey: ['exec-test-result', selectedRun?.id],
    queryFn: () => pipelineApi.getExecTestResult(selectedRun!.id),
    enabled: Boolean(me && isSelectedExecTestSuccess && selectedRun?.id),
    retry: false,
  });

  // Invalidate currentDraft whenever a polled EXECUTE run finishes with SUCCESS
  useEffect(() => {
    if (
      selectedRun?.runMode === TransformationRunMode.EXECUTE &&
      selectedRun.status === TransformationRunStatus.SUCCESS &&
      lastDraftInvalidatedRunIdRef.current !== selectedRun.id
    ) {
      lastDraftInvalidatedRunIdRef.current = selectedRun.id;
      void queryClient.invalidateQueries({ queryKey: ['transformer-draft', nodeId] });
    }
  }, [selectedRun?.id, selectedRun?.runMode, selectedRun?.status, nodeId, queryClient]);

  const previewOutputNames = useMemo(
    () => Object.keys(execTestResultQuery.data?.outputs ?? {}),
    [execTestResultQuery.data],
  );

  useEffect(() => {
    if (previewOutputNames.length === 0) {
      setSelectedPreviewOutput('');
      return;
    }
    if (!previewOutputNames.includes(selectedPreviewOutput)) {
      setSelectedPreviewOutput(previewOutputNames[0]!);
    }
  }, [previewOutputNames, selectedPreviewOutput]);

  // Incremental log polling (2s while non-terminal + final tail fetch when terminal)
  useEffect(() => {
    if (!me || !selectedRunId) {
      setLogEntries([]);
      cursorOffsetRef.current = 0;
      activeLogRunIdRef.current = null;
      return;
    }

    if (activeLogRunIdRef.current !== selectedRunId) {
      activeLogRunIdRef.current = selectedRunId;
      cursorOffsetRef.current = 0;
      setLogEntries([]);
    }

    let cancelled = false;
    const runId = selectedRunId;

    const fetchNextLogs = async () => {
      try {
        const res = await pipelineApi.getRunLogs(runId, {
          afterOffset: cursorOffsetRef.current,
          limit: 200,
        });
        if (cancelled || activeLogRunIdRef.current !== runId) return;
        cursorOffsetRef.current = Math.max(cursorOffsetRef.current, res.nextOffset);
        if (res.entries.length > 0) {
          setLogEntries((prev) => {
            const byOffset = new Map(prev.map((entry) => [entry.seqOffset, entry]));
            for (const entry of res.entries) {
              byOffset.set(entry.seqOffset, entry);
            }
            return Array.from(byOffset.values()).sort((a, b) => a.seqOffset - b.seqOffset);
          });
        }
      } catch {
        // Non-fatal: run query surfaces primary errors
      }
    };

    void fetchNextLogs();

    const shouldPoll = !selectedRun || isNonTerminalRunStatus(selectedRun.status);
    if (!shouldPoll) {
      return () => {
        cancelled = true;
      };
    }

    const timer = window.setInterval(() => {
      void fetchNextLogs();
    }, 2000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [me, selectedRunId, selectedRun?.status]);

  const handleRuntimeImageChange = (nextImageId: string) => {
    setRuntimeImageId(nextImageId);
    const img = activeImages.find((item) => item.id === nextImageId);
    if (!img) {
      setSelectedDeps({});
      return;
    }
    const nextDeps: Record<string, boolean> = {};
    for (const pkg of Object.keys(img.allowedPackages)) {
      nextDeps[pkg] = true;
    }
    setSelectedDeps(nextDeps);
  };

  const saveVersionMutation = useMutation({
    mutationFn: () => {
      if (!selectedImage) {
        throw new Error('Select an active curated runtime image before saving.');
      }
      const dependencyManifest: TransformationDependencyManifest = {};
      for (const [pkg, ver] of Object.entries(selectedImage.allowedPackages)) {
        if (selectedDeps[pkg]) {
          dependencyManifest[pkg] = ver;
        }
      }
      const inputContract: TransformationInputContract = {};
      for (const row of inputRows) {
        const key = row.key.trim();
        if (!key || !row.datasetId) {
          throw new Error('Every input contract row requires both a key and a dataset.');
        }
        inputContract[key] = { datasetId: row.datasetId };
      }
      const outputContract: TransformationOutputContract = {};
      for (const row of outputRows) {
        const key = row.key.trim();
        if (!key || !row.targetDatasetId) {
          throw new Error('Every output contract row requires both a key and a target dataset.');
        }
        outputContract[key] = { targetDatasetId: row.targetDatasetId };
      }
      return pipelineApi.createVersion(nodeId, {
        sourceCode,
        runtimeImageId: selectedImage.id,
        dependencyManifest,
        inputContract,
        outputContract,
      });
    },
    onSuccess: async (created) => {
      setError(null);
      loadVersionIntoEditor(created);
      await queryClient.invalidateQueries({ queryKey: ['transformer-versions', nodeId] });
      await queryClient.invalidateQueries({ queryKey: ['pipeline-transformers', pipelineId] });
    },
    onError: (err) => setError(err),
  });

  const buildRunPayload = () => {
    if (!activeVersion) {
      throw new Error('Save a transformation version before running.');
    }
    const inputVersions: Record<string, string> = {};
    for (const [inputKey] of activeInputContractEntries) {
      const versionId = selectedInputVersions[inputKey];
      if (!versionId) {
        throw new Error(`Select an explicit dataset version for input "${inputKey}".`);
      }
      inputVersions[inputKey] = versionId;
    }

    let parsedParams: Record<string, unknown> | null = null;
    if (runParametersText.trim()) {
      const parsed: unknown = JSON.parse(runParametersText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Run parameters must be a valid JSON object.');
      }
      parsedParams = parsed as Record<string, unknown>;
    }

    return {
      transformationVersionId: activeVersion.id,
      inputVersions,
      parameters: parsedParams,
    };
  };

  const execTestMutation = useMutation({
    mutationFn: () =>
      pipelineApi.execTest(pipelineId, nodeId, buildRunPayload(), generateIdempotencyKey()),
    onSuccess: async (accepted) => {
      setError(null);
      activeLogRunIdRef.current = accepted.run.id;
      cursorOffsetRef.current = 0;
      setLogEntries([]);
      setSelectedRunId(accepted.run.id);
      await queryClient.invalidateQueries({ queryKey: ['transformer-runs', nodeId] });
      await queryClient.invalidateQueries({ queryKey: ['transformation-run', accepted.run.id] });
    },
    onError: (err) => setError(err),
  });

  const executeMutation = useMutation({
    mutationFn: () =>
      pipelineApi.executeTransformation(
        pipelineId,
        nodeId,
        buildRunPayload(),
        generateIdempotencyKey(),
      ),
    onSuccess: async (accepted) => {
      setError(null);
      activeLogRunIdRef.current = accepted.run.id;
      cursorOffsetRef.current = 0;
      setLogEntries([]);
      setSelectedRunId(accepted.run.id);
      await queryClient.invalidateQueries({ queryKey: ['transformer-runs', nodeId] });
      await queryClient.invalidateQueries({ queryKey: ['transformation-run', accepted.run.id] });
    },
    onError: (err) => setError(err),
  });

  const cancelRunMutation = useMutation({
    mutationFn: (runId: string) => pipelineApi.cancelRun(runId),
    onSuccess: async () => {
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['transformation-run', selectedRunId] });
      await queryClient.invalidateQueries({ queryKey: ['transformer-runs', nodeId] });
    },
    onError: (err) => setError(err),
  });

  const allInputVersionsSelected =
    Boolean(activeVersion) &&
    activeInputContractEntries.length > 0 &&
    activeInputContractEntries.every(([k]) => Boolean(selectedInputVersions[k]));

  const canShowCancelButton =
    canCancelTransform &&
    Boolean(selectedRun) &&
    (selectedRun!.status === TransformationRunStatus.QUEUED ||
      selectedRun!.status === TransformationRunStatus.RUNNING);

  return (
    <AppShell
      title={currentNode ? `Workbench: ${currentNode.name}` : 'Transformation Workbench'}
      subtitle={
        pipelineQuery.data
          ? `Pipeline ${pipelineQuery.data.name} (${pipelineQuery.data.code}) · Node ${currentNode?.nodeKey ?? nodeId}`
          : 'Edit transformation versions, declare contracts, and run isolated sandbox exec-tests'
      }
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href={`/projects/${projectId}`} className="hover:text-indigo-600 hover:underline">
              Project Detail
            </Link>
            <span>/</span>
            <Link
              href={`/projects/${projectId}/pipelines`}
              data-testid="breadcrumb-pipelines"
              className="hover:text-indigo-600 hover:underline"
            >
              Pipelines
            </Link>
            <span>/</span>
            <span className="font-medium text-slate-700">
              {currentNode?.nodeKey ?? 'Transformer'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/projects/${projectId}/pipelines/${pipelineId}`}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Back to DAG Graph
            </Link>
            <Link
              href={`/projects/${projectId}/pipelines/${pipelineId}/transformers/${nodeId}/draft`}
              data-testid="open-draft-review-link"
              className="flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <span>Review & Publish Draft</span>
              {currentDraftQuery.data && (
                <span className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  Active
                </span>
              )}
            </Link>
            <Link
              href={`/projects/${projectId}/executions?transformerNodeId=${nodeId}`}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Execution History
            </Link>
          </div>
        </div>

        <ErrorAlert
          error={
            error ??
            pipelineQuery.error ??
            transformersQuery.error ??
            runtimeImagesQuery.error ??
            datasetsQuery.error ??
            versionsQuery.error ??
            runsQuery.error ??
            selectedRunQuery.error
          }
          testId="workbench-error"
        />

        {/* Screen 16: Transformation Editor & Version Management */}
        <div className="grid gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Transformation Editor & Contracts
              </h2>
              {canManageTransform && (
                <button
                  type="button"
                  disabled={saveVersionMutation.isPending}
                  data-testid="save-version-btn"
                  onClick={() => saveVersionMutation.mutate()}
                  className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {saveVersionMutation.isPending ? 'Saving...' : 'Save Version'}
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Python Source Code
              </label>
              <textarea
                data-testid="source-code-editor"
                rows={12}
                value={sourceCode}
                onChange={(e) => setSourceCode(e.target.value)}
                spellCheck={false}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-950 p-3 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Curated Runtime Image
                </label>
                <select
                  data-testid="runtime-image-select"
                  value={runtimeImageId}
                  onChange={(e) => handleRuntimeImageChange(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  <option value="">Select runtime image...</option>
                  {activeImages.map((img) => (
                    <option key={img.id} value={img.id}>
                      {img.imageTag} (Python {img.pythonVersion})
                      {img.isDefault ? ' — Default' : ''}
                    </option>
                  ))}
                </select>
                {selectedImage && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {Object.entries(selectedImage.allowedPackages).map(([pkg, ver]) => (
                      <span
                        key={pkg}
                        className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700"
                      >
                        {pkg}=={ver}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <p className="text-xs font-medium text-slate-700">Dependency Manifest</p>
                {selectedImage ? (
                  <div className="mt-1.5 flex flex-wrap gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                    {Object.entries(selectedImage.allowedPackages).map(([pkg, ver]) => (
                      <label
                        key={pkg}
                        className="flex items-center gap-1.5 font-mono text-xs text-slate-700"
                      >
                        <input
                          type="checkbox"
                          data-testid={`dep-checkbox-${pkg}`}
                          checked={Boolean(selectedDeps[pkg])}
                          onChange={(e) =>
                            setSelectedDeps((prev) => ({ ...prev, [pkg]: e.target.checked }))
                          }
                        />
                        <span>
                          {pkg}=={ver}
                        </span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-slate-400">Select a runtime image first.</p>
                )}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div
                data-testid="input-contract-section"
                className="space-y-2 rounded-lg border border-slate-200 p-3"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-800">Input Contract</p>
                  <button
                    type="button"
                    onClick={() =>
                      setInputRows((prev) => [
                        ...prev,
                        { key: `input_${prev.length + 1}`, datasetId: datasets[0]?.id ?? '' },
                      ])
                    }
                    className="rounded border border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    + Add
                  </button>
                </div>
                {inputRows.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      data-testid={`input-key-${idx}`}
                      value={row.key}
                      onChange={(e) =>
                        setInputRows((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item)),
                        )
                      }
                      placeholder="key"
                      className="w-28 rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                    />
                    <select
                      data-testid={`input-dataset-${idx}`}
                      value={row.datasetId}
                      onChange={(e) =>
                        setInputRows((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, datasetId: e.target.value } : item,
                          ),
                        )
                      }
                      className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="">Select dataset...</option>
                      {datasets.map((ds) => (
                        <option key={ds.id} value={ds.id}>
                          {ds.name} ({ds.code})
                        </option>
                      ))}
                    </select>
                    {inputRows.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setInputRows((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="rounded border border-slate-300 px-1.5 py-1 text-[11px] text-slate-500 hover:bg-slate-100"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div
                data-testid="output-contract-section"
                className="space-y-2 rounded-lg border border-slate-200 p-3"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-800">Output Contract</p>
                  <button
                    type="button"
                    onClick={() =>
                      setOutputRows((prev) => [
                        ...prev,
                        {
                          key: `output_${prev.length + 1}`,
                          targetDatasetId: datasets[0]?.id ?? '',
                        },
                      ])
                    }
                    className="rounded border border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    + Add
                  </button>
                </div>
                {outputRows.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      data-testid={`output-key-${idx}`}
                      value={row.key}
                      onChange={(e) =>
                        setOutputRows((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item)),
                        )
                      }
                      placeholder="key"
                      className="w-28 rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                    />
                    <select
                      data-testid={`output-dataset-${idx}`}
                      value={row.targetDatasetId}
                      onChange={(e) =>
                        setOutputRows((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, targetDatasetId: e.target.value } : item,
                          ),
                        )
                      }
                      className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="">Select target dataset...</option>
                      {datasets.map((ds) => (
                        <option key={ds.id} value={ds.id}>
                          {ds.name} ({ds.code})
                        </option>
                      ))}
                    </select>
                    {outputRows.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setOutputRows((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="rounded border border-slate-300 px-1.5 py-1 text-[11px] text-slate-500 hover:bg-slate-100"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Version History ({versions.length})
            </h2>
            <div className="mt-3 space-y-2" data-testid="version-history-list">
              {versions.map((v) => {
                const isSelected = activeVersion?.id === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    data-testid={`version-item-${v.versionNumber}`}
                    onClick={() => loadVersionIntoEditor(v)}
                    className={`w-full rounded-lg border p-3 text-left transition ${
                      isSelected
                        ? 'border-indigo-400 bg-indigo-50/60'
                        : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-900">
                        v{v.versionNumber}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {v.runtimeImageTag}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {v.createdByName ?? `User #${v.createdBy}`} ·{' '}
                      {new Date(v.createdAt).toLocaleString()}
                    </p>
                  </button>
                );
              })}
              {!versionsQuery.isLoading && versions.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-500">
                  No saved versions yet. Edit the code and click Save Version.
                </p>
              )}
            </div>
          </section>
        </div>

        {/* Screen 17: Async Run Panel, Smart Polling & Incremental Log Viewer */}
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Sandbox Exec Test & Run Monitor
              </h2>
              <p className="text-xs text-slate-500">
                {activeVersion
                  ? `Target version: v${activeVersion.versionNumber} (${activeVersion.runtimeImageTag})`
                  : 'Save a transformation version to enable exec-test.'}
              </p>
            </div>
            {canExecuteTransform && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={execTestMutation.isPending || !allInputVersionsSelected}
                  data-testid="run-exec-test-btn"
                  onClick={() => execTestMutation.mutate()}
                  className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {execTestMutation.isPending ? 'Queueing...' : 'Run Exec Test'}
                </button>
                <button
                  type="button"
                  disabled={executeMutation.isPending || !allInputVersionsSelected}
                  data-testid="run-execute-btn"
                  onClick={() => executeMutation.mutate()}
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {executeMutation.isPending ? 'Queueing...' : 'Execute (Generate Draft)'}
                </button>
              </div>
            )}
          </div>

          {activeVersion && (
            <div className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-700">
                  Explicit Input Dataset Versions (Required)
                </p>
                {activeInputContractEntries.map(([inputKey, entry]) => {
                  const availableVersions = (versionsByDatasetId.get(entry.datasetId) ??
                    []) as Array<{
                    id: string;
                    versionNumber: number;
                    status: DatasetVersionStatus;
                    recordCount: number;
                  }>;
                  const ds = datasets.find((d) => d.id === entry.datasetId);
                  return (
                    <div key={inputKey} className="space-y-1">
                      <label className="block text-xs text-slate-600">
                        <span className="font-mono font-semibold text-slate-800">{inputKey}</span>{' '}
                        ({ds ? `${ds.name}` : `Dataset #${entry.datasetId}`})
                      </label>
                      <select
                        data-testid={`input-version-select-${inputKey}`}
                        value={selectedInputVersions[inputKey] ?? ''}
                        onChange={(e) =>
                          setSelectedInputVersions((prev) => ({
                            ...prev,
                            [inputKey]: e.target.value,
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="">Select dataset version...</option>
                        {availableVersions.map((ver) => (
                          <option key={ver.id} value={ver.id}>
                            v{ver.versionNumber} · {ver.status} · {ver.recordCount} rows
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Run Parameters (Optional JSON)
                </label>
                <textarea
                  data-testid="run-parameters-input"
                  rows={4}
                  value={runParametersText}
                  onChange={(e) => setRunParametersText(e.target.value)}
                  placeholder='{"threshold": 100}'
                  spellCheck={false}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 font-mono text-xs"
                />
              </div>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Selected Run
                  </h3>
                  {selectedRun && (
                    <span
                      data-testid="selected-run-status"
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${runStatusBadgeClass(
                        selectedRun.status,
                      )}`}
                    >
                      {selectedRun.status}
                    </span>
                  )}
                </div>
                {canShowCancelButton && selectedRun && (
                  <button
                    type="button"
                    disabled={cancelRunMutation.isPending}
                    data-testid="cancel-run-btn"
                    onClick={() => cancelRunMutation.mutate(selectedRun.id)}
                    className="rounded-lg border border-red-300 bg-red-50 px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-60"
                  >
                    {cancelRunMutation.isPending ? 'Cancelling...' : 'Cancel Run'}
                  </button>
                )}
              </div>

              {selectedRun?.errorSummary && (
                <div
                  data-testid="selected-run-error"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                >
                  {selectedRun.errorSummary}
                </div>
              )}

              <div
                data-testid="run-log-viewer"
                className="h-64 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs"
              >
                {logEntries.length === 0 ? (
                  <p className="text-slate-500">
                    {selectedRun ? 'Waiting for run logs...' : 'Select or trigger a run to view logs.'}
                  </p>
                ) : (
                  logEntries.map((entry) => (
                    <div
                      key={entry.seqOffset}
                      className={`whitespace-pre-wrap break-words ${
                        entry.streamType === LogStreamType.STDERR
                          ? 'text-red-300'
                          : 'text-slate-100'
                      }`}
                    >
                      <span className="mr-2 text-slate-500">[{entry.streamType}]</span>
                      {entry.content}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="space-y-2 lg:col-span-5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Runs History ({runs.length})
              </h3>
              <div
                data-testid="runs-history-list"
                className="max-h-72 space-y-2 overflow-y-auto pr-1"
              >
                {runs.map((r) => {
                  const isSelected = r.id === selectedRunId;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      data-testid={`run-item-${r.id}`}
                      onClick={() => setSelectedRunId(r.id)}
                      className={`w-full rounded-lg border p-2.5 text-left transition ${
                        isSelected
                          ? 'border-indigo-400 bg-indigo-50/60'
                          : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-800">
                          Run #{r.id} · v{r.transformationVersionNumber ?? '?'}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${runStatusBadgeClass(
                            r.status,
                          )}`}
                        >
                          {r.status}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Queued: {new Date(r.queuedAt).toLocaleString()}
                        {r.completedAt ? ` · Done: ${new Date(r.completedAt).toLocaleTimeString()}` : ''}
                      </p>
                    </button>
                  );
                })}
                {!runsQuery.isLoading && runs.length === 0 && (
                  <p className="py-6 text-center text-xs text-slate-500">
                    No runs recorded for this transformer yet.
                  </p>
                )}
              </div>
            </div>
          </div>

          {isSelectedExecTestSuccess && (
            <div
              data-testid="exec-test-preview-panel"
              className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Exec Test Output Preview
                </h3>
                {execTestResultQuery.data && (
                  <span className="text-[11px] text-slate-500">
                    Expires: {new Date(execTestResultQuery.data.expiresAt).toLocaleString()}
                  </span>
                )}
              </div>

              {execTestResultQuery.isLoading && (
                <p className="text-xs text-slate-500">Loading preview...</p>
              )}

              {execTestResultQuery.error instanceof ApiClientError &&
              (execTestResultQuery.error.status === 410 ||
                execTestResultQuery.error.code === ErrorCode.EXEC_TEST_RESULT_EXPIRED) ? (
                <div
                  data-testid="exec-test-expired-banner"
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800"
                >
                  Test preview has expired (30-minute TTL). Re-run Exec Test to generate a fresh
                  preview.
                </div>
              ) : execTestResultQuery.error ? (
                <ErrorAlert error={execTestResultQuery.error} />
              ) : null}

              {execTestResultQuery.data && previewOutputNames.length > 0 && (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {previewOutputNames.map((outName) => (
                      <button
                        key={outName}
                        type="button"
                        onClick={() => setSelectedPreviewOutput(outName)}
                        className={`rounded-lg px-3 py-1 font-mono text-xs font-semibold ${
                          selectedPreviewOutput === outName
                            ? 'bg-indigo-600 text-white'
                            : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {outName}
                      </button>
                    ))}
                  </div>

                  {(() => {
                    const activePreview =
                      execTestResultQuery.data.outputs[selectedPreviewOutput];
                    if (!activePreview) return null;
                    return (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                          <span>
                            Total rows: <strong>{activePreview.rowCount}</strong>
                          </span>
                          <span>
                            Sampled: <strong>{activePreview.sampleRowCount}</strong>
                          </span>
                          {activePreview.truncated && (
                            <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                              Truncated to preview limit
                            </span>
                          )}
                        </div>
                        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                          <table
                            data-testid="exec-test-preview-table"
                            className="min-w-full divide-y divide-slate-200 text-left text-xs"
                          >
                            <thead className="bg-slate-100">
                              <tr>
                                {activePreview.columns.map((col) => (
                                  <th
                                    key={col}
                                    className="px-3 py-1.5 font-mono text-[11px] font-semibold text-slate-700"
                                  >
                                    {col}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {activePreview.rows.map((row, rowIdx) => (
                                <tr key={rowIdx}>
                                  {activePreview.columns.map((col) => {
                                    const val = row[col];
                                    return (
                                      <td
                                        key={col}
                                        className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-slate-700"
                                      >
                                        {val === null || val === undefined
                                          ? 'null'
                                          : typeof val === 'object'
                                            ? JSON.stringify(val)
                                            : String(val)}
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                              {activePreview.rows.length === 0 && (
                                <tr>
                                  <td
                                    colSpan={Math.max(1, activePreview.columns.length)}
                                    className="px-3 py-4 text-center text-slate-500"
                                  >
                                    0 rows returned.
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })()}
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
