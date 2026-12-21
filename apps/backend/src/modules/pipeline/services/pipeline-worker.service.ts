import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  ArtifactCleanupReason,
  AuditActorType,
  DatasetStatus,
  EXEC_TEST_REDIS_KEY_PREFIX,
  EXEC_TEST_TTL_SEC,
  LogStreamType,
  RuntimeImageStatus,
  SystemConfigKey,
  type TransformRunJobPayload,
  type TransformationDraftOutputValidationSummaryDto,
  type TransformationInputContract,
  type TransformationOutputContract,
  TransformationRunMode,
  TransformationRunStatus,
  ValidationSeverity,
} from '@dmgw/shared';
import { Inject, Injectable } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import { JsonLoggerService } from '../../../core/common/json-logger.service';
import { getEnv } from '../../../core/config/env';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  pipelineNodes,
  transformationDraftInputs,
  transformationDraftOutputs,
  transformationDrafts,
  transformationRunLogs,
  transformationRuns,
  transformationVersions,
} from '../../../core/infrastructure/database/schema/pipeline.schema';
import { DuckDbEphemeralFactory } from '../../../core/infrastructure/duckdb/duckdb.module';
import { RedisService } from '../../../core/infrastructure/redis/redis.module';
import { ArtifactCleanupService } from '../../../core/infrastructure/s3/artifact-cleanup.service';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import { resolveSandboxWorkRoot } from '../../../core/infrastructure/sandbox/sandbox-path.helper';
import {
  SANDBOX_RUNNER_PORT,
  type SandboxRunnerPort,
} from '../../../core/infrastructure/sandbox/sandbox-runner.port';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IntakeFacade } from '../../intake/facades/intake.facade';
import { VersioningFacade } from '../../versioning/facades/versioning.facade';
import {
  extractExecTestPreview,
  loadParquetIntoRawBatchTable,
  materializeCanonicalParquet,
} from './pipeline-output-materializer.helper';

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
    private readonly redisService: RedisService,
    private readonly duckDbFactory: DuckDbEphemeralFactory,
    private readonly datasetFacade: DatasetFacade,
    private readonly intakeFacade: IntakeFacade,
    private readonly artifactCleanupService: ArtifactCleanupService,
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
      const inputContract = (version.inputContract ?? {}) as TransformationInputContract;
      const outputContract = (version.outputContract ?? {}) as TransformationOutputContract;
      const inputVersionsSnapshot = (run.inputVersionsSnapshot ?? {}) as Record<string, string>;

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

        if (run.runMode === TransformationRunMode.EXEC_TEST) {
          return await this.handleExecTestSuccess({
            run,
            version,
            payload,
            meta,
            outputsDir,
            outputContract,
          });
        }

        return await this.handleExecuteSuccess({
          run,
          version,
          payload,
          meta,
          outputsDir,
          runtimeImageTag,
          dependencyManifest,
          inputContract,
          outputContract,
          inputVersionsSnapshot,
        });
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

  private async handleExecTestSuccess(params: {
    run: typeof transformationRuns.$inferSelect;
    version: typeof transformationVersions.$inferSelect;
    payload: TransformRunJobPayload;
    meta: { jobId: string };
    outputsDir: string;
    outputContract: TransformationOutputContract;
  }): Promise<{ runId: string; status: TransformationRunStatus }> {
    try {
      const preview = await this.duckDbFactory.runWithEphemeralDb(
        `${params.meta.jobId}-preview`,
        (duckCtx) =>
          extractExecTestPreview({
            conn: duckCtx.conn,
            outputsDir: params.outputsDir,
            outputContract: params.outputContract,
            runId: params.run.id,
            transformationVersionId: params.version.id,
          }),
      );

      await this.redisService.client.set(
        `${EXEC_TEST_REDIS_KEY_PREFIX}${params.run.id}`,
        JSON.stringify(preview),
        'EX',
        EXEC_TEST_TTL_SEC,
      );

      await this.finalizeRun({
        runId: params.run.id,
        payload: params.payload,
        status: TransformationRunStatus.SUCCESS,
        errorSummary: null,
        auditAction: 'TRANSFORMATION_RUN_SUCCEEDED',
      });
      return { runId: params.run.id, status: TransformationRunStatus.SUCCESS };
    } catch (err) {
      const reason = truncate(
        err instanceof Error ? err.message : 'Failed to extract EXEC_TEST preview',
      );
      await this.finalizeRun({
        runId: params.run.id,
        payload: params.payload,
        status: TransformationRunStatus.SYSTEM_ERROR,
        errorSummary: reason,
        auditAction: 'TRANSFORMATION_RUN_SYSTEM_ERROR',
      });
      throw new UnrecoverableError(reason);
    }
  }

  private async handleExecuteSuccess(params: {
    run: typeof transformationRuns.$inferSelect;
    version: typeof transformationVersions.$inferSelect;
    payload: TransformRunJobPayload;
    meta: { jobId: string };
    outputsDir: string;
    runtimeImageTag: string;
    dependencyManifest: Record<string, string>;
    inputContract: TransformationInputContract;
    outputContract: TransformationOutputContract;
    inputVersionsSnapshot: Record<string, string>;
  }): Promise<{ runId: string; status: TransformationRunStatus }> {
    const rawMaxRecords = await this.configFacade.getSystemConfigValue<number>(
      SystemConfigKey.DATASET_MAX_RECORDS,
    );
    const maxRecords = toPositiveNumber(rawMaxRecords, 500_000);
    const sortedOutputKeys = Object.keys(params.outputContract).sort();

    interface StagedOutput {
      outputName: string;
      targetDatasetId: string;
      expectedBaseVersionId: string | null;
      validatedSchemaVersionId: string;
      canonicalLocalPath: string;
      s3Key: string;
      contentHash: string;
      recordCount: number;
      validationSummary: TransformationDraftOutputValidationSummaryDto;
    }

    const stagedOutputs: StagedOutput[] = [];
    const validationReport: Record<string, unknown> = {};

    for (const outputName of sortedOutputKeys) {
      const entry = params.outputContract[outputName];
      if (!entry?.targetDatasetId) {
        await this.finalizeRun({
          runId: params.run.id,
          payload: params.payload,
          status: TransformationRunStatus.FAILED,
          errorSummary: truncate(`Output '${outputName}' is missing targetDatasetId`),
          auditAction: 'TRANSFORMATION_RUN_FAILED',
        });
        return { runId: params.run.id, status: TransformationRunStatus.FAILED };
      }

      const [targetDataset, activeSchema] = await Promise.all([
        this.datasetFacade.getDatasetById(entry.targetDatasetId),
        this.datasetFacade.getActiveSchemaVersion(entry.targetDatasetId),
      ]);

      if (!targetDataset || targetDataset.status !== DatasetStatus.ACTIVE || !activeSchema) {
        await this.finalizeRun({
          runId: params.run.id,
          payload: params.payload,
          status: TransformationRunStatus.FAILED,
          errorSummary: truncate(
            `Output '${outputName}' target dataset ${entry.targetDatasetId} is unavailable, inactive, or has no active schema`,
          ),
          auditAction: 'TRANSFORMATION_RUN_FAILED',
        });
        return { runId: params.run.id, status: TransformationRunStatus.FAILED };
      }

      if (entry.expectedSchemaVersionId && entry.expectedSchemaVersionId !== activeSchema.id) {
        await this.finalizeRun({
          runId: params.run.id,
          payload: params.payload,
          status: TransformationRunStatus.FAILED,
          errorSummary:
            'Output contract expectedSchemaVersionId does not match target dataset active schema',
          auditAction: 'TRANSFORMATION_RUN_FAILED',
        });
        return { runId: params.run.id, status: TransformationRunStatus.FAILED };
      }

      const sourceParquetPath = path.join(params.outputsDir, `${outputName}.parquet`);
      const canonicalLocalPath = path.join(params.outputsDir, `__canonical_${outputName}.parquet`);

      const outcome = await this.duckDbFactory.runWithEphemeralDb(
        `${params.meta.jobId}-out-${outputName}`,
        async (duckCtx) => {
          const { fileHeaders, totalRecords } = await loadParquetIntoRawBatchTable(
            duckCtx.conn,
            sourceParquetPath,
          );
          const valResult = await this.intakeFacade.validateDuckDbRawBatchTable({
            conn: duckCtx.conn,
            jobDir: duckCtx.jobDir,
            projectId: params.payload.projectId,
            schema: activeSchema,
            fileHeaders,
            totalRecords,
            maxRecords,
            datasetFacade: this.datasetFacade,
            versioningFacade: this.versioningFacade,
            s3Service: this.s3Service,
          });

          if (valResult.errorCount > 0) {
            const ruleBreakdown = valResult.errorSummary.byRule
              .filter((r) => r.severity === ValidationSeverity.ERROR)
              .map((r) => `${r.ruleCode}(${r.count})`)
              .join(', ');
            return {
              ok: false as const,
              errorSummary: truncate(
                `Output '${outputName}' failed active schema validation (${valResult.errorCount} error(s))${ruleBreakdown ? `: ${ruleBreakdown}` : ''}`,
              ),
            };
          }

          const { recordCount, contentHash } = await materializeCanonicalParquet({
            conn: duckCtx.conn,
            sourceParquetPath,
            targetParquetPath: canonicalLocalPath,
            schema: activeSchema,
          });

          return {
            ok: true as const,
            recordCount,
            contentHash,
            validationSummary: {
              passed: true,
              errorCount: 0,
              warningCount: valResult.warningCount,
              errorSummary: valResult.errorSummary,
            },
          };
        },
      );

      if (!outcome.ok) {
        await this.finalizeRun({
          runId: params.run.id,
          payload: params.payload,
          status: TransformationRunStatus.FAILED,
          errorSummary: outcome.errorSummary,
          auditAction: 'TRANSFORMATION_RUN_FAILED',
        });
        return { runId: params.run.id, status: TransformationRunStatus.FAILED };
      }

      const s3Key = `projects/${params.payload.projectId}/datasets/${targetDataset.id}/drafts/${params.run.id}/${outputName}.parquet`;
      stagedOutputs.push({
        outputName,
        targetDatasetId: targetDataset.id,
        expectedBaseVersionId: targetDataset.currentVersionId ?? null,
        validatedSchemaVersionId: activeSchema.id,
        canonicalLocalPath,
        s3Key,
        contentHash: outcome.contentHash,
        recordCount: outcome.recordCount,
        validationSummary: outcome.validationSummary,
      });
      validationReport[outputName] = outcome.validationSummary;
    }

    const uploadedS3Keys: string[] = [];
    try {
      for (const staged of stagedOutputs) {
        await this.s3Service.uploadFileFromPath(
          staged.s3Key,
          staged.canonicalLocalPath,
          'application/octet-stream',
        );
        uploadedS3Keys.push(staged.s3Key);
      }

      await this.database.withTransaction(async (tx) => {
        // CONFLICT-28 deterministic lock order: lock pipeline_nodes row FOR UPDATE
        await tx.db
          .select({ id: pipelineNodes.id })
          .from(pipelineNodes)
          .where(eq(pipelineNodes.id, params.run.transformerNodeId))
          .for('update')
          .limit(1);

        const [existingDraft] = await tx.db
          .select({ id: transformationDrafts.id })
          .from(transformationDrafts)
          .where(eq(transformationDrafts.transformerNodeId, params.run.transformerNodeId))
          .limit(1);

        let replacedDraftId: string | null = null;
        if (existingDraft) {
          replacedDraftId = existingDraft.id;
          const oldOutputs = await tx.db
            .select({ artifactS3Key: transformationDraftOutputs.artifactS3Key })
            .from(transformationDraftOutputs)
            .where(eq(transformationDraftOutputs.draftId, existingDraft.id));

          for (const oldOut of oldOutputs) {
            await this.artifactCleanupService.recordPendingCleanup(
              {
                s3Key: oldOut.artifactS3Key,
                reasonType: ArtifactCleanupReason.DRAFT_REPLACED,
              },
              tx,
            );
          }

          await tx.db
            .delete(transformationDrafts)
            .where(eq(transformationDrafts.id, existingDraft.id));
        }

        const [newDraft] = await tx.db
          .insert(transformationDrafts)
          .values({
            transformerNodeId: params.run.transformerNodeId,
            sourceRunId: params.run.id,
            pipelineVersionId: params.run.pipelineVersionId,
            transformationVersionId: params.version.id,
            runtimeImageTag: params.runtimeImageTag,
            dependencyManifest: params.dependencyManifest,
            parameters: params.run.parameters ?? null,
            outputValidationResult: validationReport,
            createdBy: params.run.triggeredBy,
          })
          .returning({ id: transformationDrafts.id });

        if (!newDraft) {
          throw new Error(`Failed to insert transformation draft for run ${params.run.id}`);
        }

        const draftInputValues: Array<{
          draftId: string;
          inputName: string;
          datasetId: string;
          datasetVersionId: string;
        }> = [];
        for (const [inputName, datasetVersionId] of Object.entries(params.inputVersionsSnapshot)) {
          let datasetId = params.inputContract[inputName]?.datasetId;
          if (!datasetId) {
            const ver = await this.versioningFacade.getVersionById(datasetVersionId, tx);
            datasetId = ver?.datasetId;
          }
          if (!datasetId) {
            throw new Error(`Missing datasetId for draft input '${inputName}'`);
          }
          draftInputValues.push({
            draftId: newDraft.id,
            inputName,
            datasetId,
            datasetVersionId,
          });
        }
        if (draftInputValues.length > 0) {
          await tx.db.insert(transformationDraftInputs).values(draftInputValues);
        }

        if (stagedOutputs.length > 0) {
          await tx.db.insert(transformationDraftOutputs).values(
            stagedOutputs.map((s) => ({
              draftId: newDraft.id,
              outputName: s.outputName,
              targetDatasetId: s.targetDatasetId,
              expectedBaseVersionId: s.expectedBaseVersionId,
              validatedSchemaVersionId: s.validatedSchemaVersionId,
              artifactS3Key: s.s3Key,
              contentHash: s.contentHash,
              recordCount: s.recordCount,
              validationSummary: s.validationSummary,
            })),
          );
        }

        const now = new Date();
        await tx.db
          .update(transformationRuns)
          .set({
            status: TransformationRunStatus.SUCCESS,
            completedAt: now,
            errorSummary: null,
            updatedAt: now,
          })
          .where(eq(transformationRuns.id, params.run.id));

        await this.auditFacade.recordEvent(
          {
            organizationId: params.payload.organizationId,
            projectId: params.payload.projectId,
            actorType: AuditActorType.SYSTEM,
            actorId: null,
            systemActorName: SYSTEM_ACTOR_NAME,
            action: 'TRANSFORM_DRAFT_CREATED',
            resourceType: 'TRANSFORMATION_DRAFT',
            resourceId: newDraft.id,
            afterValue: {
              runId: params.run.id,
              transformerNodeId: params.run.transformerNodeId,
              replacedDraftId,
              outputCount: stagedOutputs.length,
            },
            correlationId: params.payload.correlationId ?? null,
          },
          tx,
        );
      });

      return { runId: params.run.id, status: TransformationRunStatus.SUCCESS };
    } catch (err) {
      const reason = truncate(
        err instanceof Error ? err.message : 'Failed to stage transformation draft',
      );
      for (const s3Key of uploadedS3Keys) {
        try {
          await this.artifactCleanupService.recordPendingCleanup({
            s3Key,
            reasonType: ArtifactCleanupReason.APPLY_FAILED,
            lastError: reason,
          });
        } catch (cleanupErr) {
          this.logger.warn(
            JSON.stringify({
              event: 'DRAFT_CLEANUP_RECORD_FAILED',
              runId: params.run.id,
              s3Key,
              message: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
            }),
            'PipelineWorkerService',
          );
        }
      }

      await this.finalizeRun({
        runId: params.run.id,
        payload: params.payload,
        status: TransformationRunStatus.SYSTEM_ERROR,
        errorSummary: reason,
        auditAction: 'TRANSFORMATION_RUN_SYSTEM_ERROR',
      });
      throw new UnrecoverableError(reason);
    }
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
