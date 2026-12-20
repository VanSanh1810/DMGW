/**
 * Architectural port boundary for Python Sandbox execution.
 */
export const SANDBOX_RUNNER_PORT = Symbol('SANDBOX_RUNNER_PORT');

export interface SandboxExecutionRequest {
  runId: string;
  jobDir: string;
  runtimeImageTag: string;
  dependencyManifest: Record<string, string>;
  maxVcpu: number;
  maxMemoryGb: number;
  timeoutSec: number;
  pidsLimit?: number;
  expiresAt?: Date;
  cancelPollIntervalMs?: number;
  extraLabels?: Record<string, string>;
  /** Low-level Docker isolation test override only; never expose to user API. */
  entrypointOverride?: string[];
  onContainerCreated?: (containerId: string) => Promise<void> | void;
  onLogChunk?: (streamType: 'STDOUT' | 'STDERR', chunk: string) => Promise<void> | void;
  shouldCancel?: () => Promise<boolean> | boolean;
}

export interface SandboxExecutionResult {
  exitCode: number;
  containerId?: string;
  timedOut: boolean;
  cancelled: boolean;
  errorSummary?: string;
  startedContainer: boolean;
  systemError?: boolean;
}

export interface ManagedSandboxContainerInfo {
  id: string;
  state: string;
  status: string;
  labels: Record<string, string>;
  executionId: string | null;
  expiresAt: string | null;
  createdAtEpochSec: number;
}

export interface SandboxContainerInspectInfo {
  id: string;
  networkMode: string;
  readonlyRootfs: boolean;
  user: string;
  nanoCpus: number;
  memoryBytes: number;
  pidsLimit: number;
  labels: Record<string, string>;
  mounts: Array<{ type: string; source: string; destination: string; rw: boolean }>;
}

export interface SandboxRunnerPort {
  execute(request: SandboxExecutionRequest): Promise<SandboxExecutionResult>;
  killContainer(containerId: string): Promise<void>;
  removeContainer(containerId: string, force?: boolean): Promise<void>;
  listManagedContainers(): Promise<ManagedSandboxContainerInfo[]>;
  inspectContainer(containerId: string): Promise<SandboxContainerInspectInfo | null>;
  ping(): Promise<boolean>;
}
