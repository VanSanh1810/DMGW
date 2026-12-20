/**
 * Architectural port boundary for Python Sandbox execution (implemented in Phase 6).
 * Phase 0 explicitly excludes Docker Socket Proxy and runtime/python-sandbox containers.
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
}

export interface SandboxExecutionResult {
  exitCode: number;
  containerId?: string;
  timedOut: boolean;
  cancelled: boolean;
  errorSummary?: string;
}

export interface SandboxRunnerPort {
  execute(request: SandboxExecutionRequest): Promise<SandboxExecutionResult>;
  killContainer(containerId: string): Promise<void>;
}
