import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  AuditActorType,
  LogStreamType,
  RuntimeImageStatus,
  SystemConfigKey,
  TransformationRunMode,
  TransformationRunStatus,
  type TransformRunJobPayload,
} from '@dmgw/shared';
import { Inject, Injectable } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import { JsonLoggerService } from '../../../core/common/json-logger.service';
import { getEnv } from '../../../core/config/env';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  transformationRunLogs,
  transformationRuns,
  transformationVersions,
} from '../../../core/infrastructure/database/schema/pipeline.schema';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import { resolveSandboxWorkRoot } from '../../../core/infrastructure/sandbox/sandbox-path.helper';
import {
  SANDBOX_RUNNER_PORT,
  type SandboxRunnerPort,
} from '../../../core/infrastructure/sandbox/sandbox-runner.port';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { VersioningFacade } from '../../versioning/facades/versioning.facade';

const SYSTEM_ACTOR_NAME = 'TRANSFORM_EXEC_WORKER';
const MAX_RUN_LOG_BYTES = 2 * 1024 * 1024;
const MAX_ERROR_SUMMARY_LEN = 500;

function truncate(text: string, maxLen = MAX_ERROR_SUMMARY_LEN): string {
  return text.length > maxLen ? `${text.slice(0, maxLen - 3)}...` : text;
}

function toPositiveNumber(val: unknown, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function buildExitCodeErrorSummary(exitCode: number, lastStderrLine?: string): string {
  let prefix: string;
  if (exitCode === 42) {
    prefix = 'Import Guard violation (exit code 42)';
  } else if (exitCode === 43) {
    prefix = 'Output Contract violation (exit code 43)';
  } else if (exitCode === 137) {
    prefix = 'Container terminated by OOM/SIGKILL (exit code 137)';
  } else {
    prefix = `Transformation failed with exit code ${exitCode}`;
  }
  return truncate(lastStderrLine ? `${prefix}: ${lastStderrLine}` : prefix);
}

@Injectable()
export class PipelineWorkerService {
  constructor(
    private readonly database: DatabaseService,
    private readonly configFacade: ConfigFacade,
    private readonly versioningFacade: VersioningFacade,
    private readonly auditFacade: AuditFacade,
    private readonly s3Service: S3Service,
    private readonly logger: JsonLoggerService,
    @Inject(SANDBOX_RUNNER_PORT)
    private readonly sandboxRunner: SandboxRunnerPort,
  ) {}

  async processTransformationRun(
    payload: TransformRunJobPayload,
    meta: { jobId: string; attemptsMade: number; maxAttempts: number },
  ): Promise<{ runId: string; status: TransformationRunStatus; skipped?: boolean }> {
    // Step 1: Guard & Claim (QUEUED -> RUNNING)
    const claimed = await this.database.withTransaction(async (tx) => {
      const [run] = await tx.db
        .select()
        .from(transformationRuns)
        .where(eq(transformationRuns.id, payload.runId))
        .for('update')
        .limit(1);

      if (!run) {
        throw new UnrecoverableError(`Transformation run ${payload.runId} not found`);
      }

      if (run.status === TransformationRunStatus.CANCELLED) {
        return { skipped: true as const, status: TransformationRunStatus.CANCELLED };
      }

      if (
        run.status !== TransformationRunStatus.QUEUED &&
        run.status !== TransformationRunStatus.RUNNING
      ) {
        return { skipped: true as const, status: run.status as TransformationRunStatus };
      }

      const [version] = await tx.db
        .select()
        .from(transformationVersions)
        .where(eq(transformationVersions.id, run.transformationVersionId))
        .limit(1);

      if (!version) {
        throw new UnrecoverableError(
          `Transformation version ${run.transformationVersionId} not found`,
        );
      }

      const now = new Date();
      await tx.db
        .update(transformationRuns)
        .set({
          status: TransformationRunStatus.RUNNING,
          startedAt: run.startedAt ?? now,
          bullmqJobId: meta.jobId,
          updatedAt: now,
        })
        .where(eq(transformationRuns.id, run.id));

      await this.auditFacade.recordEvent(
        {
          organizationId: payload.organizationId,
          projectId: payload.projectId,
          actorType: AuditActorType.SYSTEM,
          actorId: null,
          systemActorName: SYSTEM_ACTOR_NAME,
          action: 'TRANSFORMATION_RUN_STARTED',
          resourceType: 'TRANSFORMATION_RUN',
          resourceId: run.id,
          afterValue: {
            status: TransformationRunStatus.RUNNING,
            runMode: run.runMode,
            bullmqJobId: meta.jobId,
          },
          correlationId: payload.correlationId ?? null,
        },
        tx,
      );

      return { skipped: false as const, run, version };
    });

    if (claimed.skipped) {
      return { runId: payload.runId, status: claimed.status, skipped: true };
    }

    const { run, version } = claimed;
    let capturedContainerId: string | null = null;
    let jobDir: string | null = null;

    try {
      // Step 2: Effective Config & Isolated Job Dir
      let maxVcpu: number;
      let maxMemoryGb: number;
      let timeoutSec: number;
      let runtimeImageTag: string;
      let outputsDir: string;
      const dependencyManifest = (version.dependencyManifest ?? {}) as Record<string, string>;
      const outputContract = (version.outputContract ?? {}) as Record<string, unknown>;

      try {
        const isExecTest = run.runMode === TransformationRunMode.EXEC_TEST;
        const [rawMaxVcpu, rawMaxMemoryGb, rawTimeoutSec, runtimeImage] = await Promise.all([
          this.configFacade.getEffectiveProjectConfigValue(
            payload.projectId,
            SystemConfigKey.SANDBOX_MAX_VCPU,
          ),
          this.configFacade.getEffectiveProjectConfigValue(
            payload.projectId,
            SystemConfigKey.SANDBOX_MAX_MEMORY_GB,
          ),
          this.configFacade.getEffectiveProjectConfigValue(
            payload.projectId,
            isExecTest
              ? SystemConfigKey.TRANSFORM_EXEC_TEST_TIMEOUT_SEC
              : SystemConfigKey.TRANSFORM_EXECUTE_TIMEOUT_SEC,
          ),
          this.configFacade.getRuntimeImageById(version.runtimeImageId),
        ]);

        if (!runtimeImage || runtimeImage.status !== RuntimeImageStatus.ACTIVE) {
          await this.finalizeRun({
            runId: run.id,
            payload,
            status: TransformationRunStatus.FAILED,
            errorSummary: 'Runtime image is unavailable or inactive',
            auditAction: 'TRANSFORMATION_RUN_FAILED',
          });
          return { runId: run.id, status: TransformationRunStatus.FAILED };
        }

        maxVcpu = toPositiveNumber(rawMaxVcpu, 2);
        maxMemoryGb = toPositiveNumber(rawMaxMemoryGb, 4);
        timeoutSec = toPositiveNumber(rawTimeoutSec, isExecTest ? 60 : 600);
        runtimeImageTag = runtimeImage.imageTag;

        const safeJobName = meta.jobId.replace(/[^a-zA-Z0-9._-]/g, '_');
        jobDir = path.join(
          resolveSandboxWorkRoot(getEnv().SANDBOX_WORK_DIR),
          `${safeJobName}-${Date.now()}`,
        );
        const inputsDir = path.join(jobDir, 'inputs');
        outputsDir = path.join(jobDir, 'outputs');

        await fs.mkdir(inputsDir, { recursive: true });
        await fs.mkdir(outputsDir, { recursive: true });
        if (process.platform !== 'win32') {
          await fs.chmod(outputsDir, 0o777);
        }

        const inputVersionsSnapshot = (run.inputVersionsSnapshot ?? {}) as Record<string, string>;
        const inputsMap: Record<string, string> = {};
        for (const [inputName, versionId] of Object.entries(inputVersionsSnapshot)) {
          const ver = await this.versioningFacade.getVersionById(versionId);
          if (!ver) {
            await this.finalizeRun({
              runId: run.id,
              payload,
              status: TransformationRunStatus.FAILED,
              errorSummary: truncate(
                `Input dataset version ${versionId} for '${inputName}' not found`,
              ),
              auditAction: 'TRANSFORMATION_RUN_FAILED',
            });
            return { runId: run.id, status: TransformationRunStatus.FAILED };
          }
          await this.s3Service.downloadToFile(
            ver.s3Key,
            path.join(inputsDir, `${inputName}.parquet`),
          );
          inputsMap[inputName] = `/inputs/${inputName}.parquet`;
        }

        const outputsMap: Record<string, string> = {};
        for (const outKey of Object.keys(outputContract)) {
          outputsMap[outKey] = `/outputs/${outKey}.parquet`;
        }

        const allowedPackages = Object.keys(dependencyManifest).filter((pkg) =>
          Object.prototype.hasOwnProperty.call(runtimeImage.allowedPackages, pkg),
        );

        const manifest = {
          run_id: run.id,
          run_mode: run.runMode,
          transformation_version_id: version.id,
          source_code: version.sourceCode,
          allowed_packages: allowedPackages,
          inputs: inputsMap,
          outputs: outputsMap,
          parameters: (run.parameters as Record<string, unknown> | null) ?? {},
        };

        await fs.writeFile(
          path.join(inputsDir, 'manifest.json'),
          JSON.stringify(manifest, null, 2),
          'utf8',
        );
      } catch (err) {
        if (err instanceof UnrecoverableError) {
          throw err;
        }
        await this.handlePreStartInfraError(err, run.id, payload, meta);
        throw err; // unreachable; satisfies TS definite assignment
      }

      // Step 3: Execute Container via SandboxRunnerPort with Heartbeat & Incremental Logs
      const [maxLogRow] = await this.database.db
        .select({
          maxOffset: sql<number>`COALESCE(MAX(${transformationRunLogs.seqOffset}), 0)::int`,
        })
        .from(transformationRunLogs)
        .where(eq(transformationRunLogs.transformationRunId, run.id));

      let seqOffset = maxLogRow?.maxOffset ?? 0;
      let storedBytes = 0;
      let truncatedNoticeSent = false;
      const stderrTail: string[] = [];

      const execResult = await this.sandboxRunner.execute({
        runId: run.id,
        jobDir,
        runtimeImageTag,
        dependencyManifest,
        maxVcpu,
        maxMemoryGb,
        timeoutSec,
        expiresAt: new Date(Date.now() + (timeoutSec + 60) * 1000),
        cancelPollIntervalMs: 1500,
        onContainerCreated: async (containerId) => {
          capturedContainerId = containerId;
          await this.database.db
            .update(transformationRuns)
            .set({ containerId, updatedAt: new Date() })
            .where(eq(transformationRuns.id, run.id));
        },
        onLogChunk: async (streamType, chunk) => {
          if (streamType === LogStreamType.STDERR) {
            const lines = chunk
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter((l) => l.length > 0);
            if (lines.length > 0) {
              stderrTail.push(...lines);
              if (stderrTail.length > 10) {
                stderrTail.splice(0, stderrTail.length - 10);
              }
            }
          }

          if (truncatedNoticeSent) {
            return;
          }

          const chunkBytes = Buffer.byteLength(chunk, 'utf8');
          let contentToStore = chunk;
          if (storedBytes + chunkBytes > MAX_RUN_LOG_BYTES) {
            truncatedNoticeSent = true;
            contentToStore = '\n[LOG TRUNCATED: exceeded 2 MB per-run log limit]\n';
          } else {
            storedBytes += chunkBytes;
          }

          const nextSeq = ++seqOffset;
          await this.database.db.insert(transformationRunLogs).values({
            transformationRunId: run.id,
            seqOffset: nextSeq,
            streamType,
            content: contentToStore,
          });
        },
        shouldCancel: async () => {
          const [current] = await this.database.db
            .select({ status: transformationRuns.status })
            .from(transformationRuns)
            .where(eq(transformationRuns.id, run.id))
            .limit(1);
          return (
            current?.status === TransformationRunStatus.CANCELLING ||
            current?.status === TransformationRunStatus.CANCELLED
          );
        },
      });

      if (execResult.containerId) {
        capturedContainerId = execResult.containerId;
      }

      // Step 4: Outcome Handling & Strict HLD-5C Retry Policy
      if (execResult.cancelled) {
        await this.finalizeRun({
          runId: run.id,
          payload,
          status: TransformationRunStatus.CANCELLED,
          errorSummary: 'Cancelled by user',
          auditAction: 'TRANSFORMATION_RUN_CANCELLED',
        });
        return { runId: run.id, status: TransformationRunStatus.CANCELLED };
      }

      if (execResult.timedOut) {
        const errorSummary = truncate(
          execResult.errorSummary ?? `Execution timed out after ${timeoutSec}s`,
        );
        await this.finalizeRun({
          runId: run.id,
          payload,
          status: TransformationRunStatus.TIMEOUT,
          errorSummary,
          auditAction: 'TRANSFORMATION_RUN_TIMED_OUT',
        });
        return { runId: run.id, status: TransformationRunStatus.TIMEOUT };
      }

      if (execResult.systemError && !execResult.startedContainer) {
        const reason = truncate(execResult.errorSummary ?? 'Pre-start sandbox system error');
        await this.handlePreStartInfraError(new Error(reason), run.id, payload, meta);
      }

      if (execResult.systemError && execResult.startedContainer) {
        const reason = truncate(execResult.errorSummary ?? 'Sandbox runtime system error');
        await this.finalizeRun({
          runId: run.id,
          payload,
          status: TransformationRunStatus.SYSTEM_ERROR,
          errorSummary: reason,
          auditAction: 'TRANSFORMATION_RUN_SYSTEM_ERROR',
        });
        throw new UnrecoverableError(reason);
      }

      if (execResult.exitCode === 0) {
        const contractError = await this.verifyOutputs(outputsDir, Object.keys(outputContract));
        if (contractError) {
          await this.finalizeRun({
            runId: run.id,
            payload,
            status: TransformationRunStatus.FAILED,
            errorSummary: truncate(`Output contract validation failed: ${contractError}`),
            auditAction: 'TRANSFORMATION_RUN_FAILED',
          });
          return { runId: run.id, status: TransformationRunStatus.FAILED };
        }

        await this.finalizeRun({
          runId: run.id,
          payload,
          status: TransformationRunStatus.SUCCESS,
          errorSummary: null,
          auditAction: 'TRANSFORMATION_RUN_SUCCEEDED',
        });
        return { runId: run.id, status: TransformationRunStatus.SUCCESS };
      }

      const errorSummary = buildExitCodeErrorSummary(
        execResult.exitCode,
        stderrTail[stderrTail.length - 1],
      );
      await this.finalizeRun({
        runId: run.id,
        payload,
        status: TransformationRunStatus.FAILED,
        errorSummary,
        auditAction: 'TRANSFORMATION_RUN_FAILED',
      });
      return { runId: run.id, status: TransformationRunStatus.FAILED };
    } finally {
      // Step 5: GUARANTEED Cleanup
      if (capturedContainerId) {
        await this.sandboxRunner.removeContainer(capturedContainerId, true).catch((cleanupErr) => {
          this.logger.warn(
            JSON.stringify({
              event: 'SANDBOX_CONTAINER_CLEANUP_FAILED',
              runId: run.id,
              containerId: capturedContainerId,
              message: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
            }),
            'PipelineWorkerService',
          );
        });
      }
      if (jobDir) {
        await fs.rm(jobDir, { recursive: true, force: true }).catch((cleanupErr) => {
          this.logger.warn(
            JSON.stringify({
              event: 'SANDBOX_JOB_DIR_CLEANUP_FAILED',
              runId: run.id,
              jobDir,
              message: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
            }),
            'PipelineWorkerService',
          );
        });
      }
    }
  }

  private async handlePreStartInfraError(
    err: unknown,
    runId: string,
    payload: TransformRunJobPayload,
    meta: { jobId: string; attemptsMade: number; maxAttempts: number },
  ): Promise<never> {
    const rawMessage = err instanceof Error ? err.message : 'Pre-start sandbox system error';
    const errorSummary = truncate(rawMessage);
    this.logger.error(
      JSON.stringify({
        event: 'TRANSFORMATION_RUN_PRE_START_ERROR',
        runId,
        jobId: meta.jobId,
        attempt: meta.attemptsMade + 1,
        maxAttempts: meta.maxAttempts,
        message: errorSummary,
      }),
      err instanceof Error ? err.stack : undefined,
      'PipelineWorkerService',
    );

    if (meta.attemptsMade + 1 < meta.maxAttempts) {
      this.logger.warn(
        JSON.stringify({
          event: 'TRANSFORMATION_RUN_RETRY_SCHEDULED',
          runId,
          attempt: meta.attemptsMade + 1,
          maxAttempts: meta.maxAttempts,
          reason: errorSummary,
        }),
        'PipelineWorkerService',
      );
      await this.database.db
        .update(transformationRuns)
        .set({ status: TransformationRunStatus.QUEUED, updatedAt: new Date() })
        .where(eq(transformationRuns.id, runId));
      throw new Error(errorSummary);
    }

    await this.finalizeRun({
      runId,
      payload,
      status: TransformationRunStatus.SYSTEM_ERROR,
      errorSummary,
      auditAction: 'TRANSFORMATION_RUN_SYSTEM_ERROR',
    });
    throw new UnrecoverableError(errorSummary);
  }

  private async finalizeRun(params: {
    runId: string;
    payload: TransformRunJobPayload;
    status: TransformationRunStatus;
    errorSummary: string | null;
    auditAction: string;
  }): Promise<void> {
    const now = new Date();
    await this.database.withTransaction(async (tx) => {
      await tx.db
        .update(transformationRuns)
        .set({
          status: params.status,
          completedAt: now,
          errorSummary: params.errorSummary,
          updatedAt: now,
        })
        .where(eq(transformationRuns.id, params.runId));

      await this.auditFacade.recordEvent(
        {
          organizationId: params.payload.organizationId,
          projectId: params.payload.projectId,
          actorType: AuditActorType.SYSTEM,
          actorId: null,
          systemActorName: SYSTEM_ACTOR_NAME,
          action: params.auditAction,
          resourceType: 'TRANSFORMATION_RUN',
          resourceId: params.runId,
          afterValue: {
            status: params.status,
            ...(params.errorSummary ? { errorSummary: params.errorSummary } : {}),
          },
          correlationId: params.payload.correlationId ?? null,
        },
        tx,
      );
    });
  }

  private async verifyOutputs(outputsDir: string, outputKeys: string[]): Promise<string | null> {
    for (const outKey of outputKeys) {
      const filePath = path.join(outputsDir, `${outKey}.parquet`);
      const stats = await fs.stat(filePath).catch(() => null);
      if (!stats || !stats.isFile() || stats.size <= 0) {
        return `missing or empty output file '${outKey}.parquet'`;
      }
    }

    const metaPath = path.join(outputsDir, '_result_meta.json');
    try {
      const raw = await fs.readFile(metaPath, 'utf8');
      JSON.parse(raw);
    } catch {
      return 'missing or invalid _result_meta.json';
    }

    return null;
  }
}
