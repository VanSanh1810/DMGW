import { randomUUID } from 'crypto';
import * as path from 'path';
import {
  ApprovalDecision,
  ApprovalTargetType,
  ArtifactCleanupReason,
  AuditActorType,
  type ChangeItemType,
  ChangeRequestSourceType,
  ChangeRequestStatus,
  ChangeSetMemberStatus,
  ChangeSetStatus,
  type CrApplyJobPayload,
  type CsApplyJobPayload,
  type CsValidateJobPayload,
  DatasetVersionOperationType,
  type DeleteCandidateDecision,
  type ReconciliationClassification,
  ReconciliationConflictStatus,
  SystemConfigKey,
  ValidationRunStatus,
} from '@dmgw/shared';
import { type DuckDBConnection } from '@duckdb/node-api';
import { Injectable } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { JsonLoggerService } from '../../../core/common/json-logger.service';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  approvals,
  changeRequestItems,
  changeRequests,
  changeSetMembers,
  changeSets,
  crDeleteDecisions,
} from '../../../core/infrastructure/database/schema/change-management.schema';
import { DuckDbEphemeralFactory } from '../../../core/infrastructure/duckdb/duckdb.module';
import { ArtifactCleanupService } from '../../../core/infrastructure/s3/artifact-cleanup.service';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { ConfigFacade } from '../../config/facades/config.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IntakeFacade } from '../../intake/facades/intake.facade';
import { PipelineFacade } from '../../pipeline/facades/pipeline.facade';
import { ReconciliationFacade } from '../../reconciliation/facades/reconciliation.facade';
import {
  type ReconciliationDiffRow,
  readParquetRows,
} from '../../reconciliation/services/reconciliation-engine';
import { ChangeManagementFacade } from '../facades/change-management.facade';
import { VersioningFacade } from '../../versioning/facades/versioning.facade';
import {
  type MemberCrPatchInput,
  loadRowsIntoValidationTable,
  mergeChanges,
  summarizeValidationFindings,
  writeTypedDatasetParquet,
} from './change-merge-engine';

const SYSTEM_ACTOR_NAME = 'CHANGE_MANAGEMENT_WORKER';
const HEARTBEAT_INTERVAL_MS = 30_000;
const LOCK_LEASE_MS = 120_000;

function parseJsonValue<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

@Injectable()
export class ChangeManagementWorkerService {
  constructor(
    private readonly database: DatabaseService,
    private readonly duckdbFactory: DuckDbEphemeralFactory,
    private readonly s3Service: S3Service,
    private readonly artifactCleanupService: ArtifactCleanupService,
    private readonly datasetFacade: DatasetFacade,
    private readonly versioningFacade: VersioningFacade,
    private readonly intakeFacade: IntakeFacade,
    private readonly reconciliationFacade: ReconciliationFacade,
    private readonly pipelineFacade: PipelineFacade,
    private readonly changeManagementFacade: ChangeManagementFacade,
    private readonly configFacade: ConfigFacade,
    private readonly auditFacade: AuditFacade,
    private readonly logger: JsonLoggerService,
  ) {}

  async processChangeSetValidation(
    payload: CsValidateJobPayload,
    meta: { jobId: string; attemptsMade: number; maxAttempts: number },
  ): Promise<{
    changeSetId: string;
    status: string;
    errorCount: number;
    warningCount: number;
  }> {
    const csRows = await this.database.db
      .select()
      .from(changeSets)
      .where(eq(changeSets.id, payload.changeSetId))
      .limit(1);
    const cs = csRows[0];
    if (!cs) {
      throw new UnrecoverableError(`ChangeSet ${payload.changeSetId} not found.`);
    }

    if (
      cs.status !== ChangeSetStatus.VALIDATING ||
      cs.latestValidationRunId !== payload.validationRunId
    ) {
      await this.intakeFacade.updateValidationRun({
        validationRunId: payload.validationRunId,
        status: ValidationRunStatus.FAILED,
        completedAt: new Date(),
      });
      return {
        changeSetId: cs.id,
        status: cs.status,
        errorCount: 0,
        warningCount: 0,
      };
    }

    await this.intakeFacade.updateValidationRun({
      validationRunId: payload.validationRunId,
      status: ValidationRunStatus.RUNNING,
      executedAt: new Date(),
    });

    try {
      const [schema, maxRecords, memberCrRows] = await Promise.all([
        this.datasetFacade.getSchemaVersionById(cs.schemaVersionId),
        this.getMaxRecords(),
        this.loadActiveMemberChangeRequests(cs.id),
      ]);

      if (!schema) {
        throw new UnrecoverableError(`SchemaVersion ${cs.schemaVersionId} not found.`);
      }

      const result = await this.duckdbFactory.runWithEphemeralDb(
        meta.jobId,
        async ({ conn, jobDir }) => {
          const [baseRows, memberCrs] = await Promise.all([
            this.loadBaseRows(cs.baseDatasetVersionId, conn, jobDir),
            this.loadMemberCrPatches(memberCrRows, conn, jobDir),
          ]);

          const mergeResult = mergeChanges({
            schema,
            baseRows,
            memberCrs,
          });

          await loadRowsIntoValidationTable(conn, jobDir, schema, mergeResult.mergedRows);

          const validatorResult = await this.intakeFacade.validateDuckDbRawBatchTable({
            conn,
            jobDir,
            projectId: payload.projectId,
            schema,
            fileHeaders: schema.fieldsDefinition.map((f) => f.name),
            totalRecords: mergeResult.mergedRows.length,
            maxRecords,
            datasetFacade: this.datasetFacade,
            versioningFacade: this.versioningFacade,
            s3Service: this.s3Service,
          });

          const allFindings = [...mergeResult.findings, ...validatorResult.findings];
          const { errorCount, warningCount, errorSummary } =
            summarizeValidationFindings(allFindings);

          let errorReportS3Key: string | null = null;
          if (errorCount > 0) {
            const csvPath = path.join(jobDir, 'cs-validation-errors.csv');
            await this.intakeFacade.writeValidationErrorReportCsv(csvPath, allFindings);
            errorReportS3Key = `validation/change-sets/${payload.projectId}/${payload.datasetId}/cs-${cs.id}-run-${payload.validationRunId}-${randomUUID()}.csv`;
            await this.s3Service.uploadFileFromPath(
              errorReportS3Key,
              csvPath,
              'text/csv; charset=utf-8',
            );
          }

          return { errorCount, warningCount, errorSummary, errorReportS3Key };
        },
      );

      const finalStatus = await this.database.withTransaction(async (tx) => {
        await this.database.lockDatasetsForUpdate([cs.datasetId], tx);

        const freshRows = await tx.db
          .select()
          .from(changeSets)
          .where(eq(changeSets.id, cs.id))
          .limit(1);
        const freshCs = freshRows[0];
        const now = new Date();

        if (
          !freshCs ||
          freshCs.status !== ChangeSetStatus.VALIDATING ||
          freshCs.latestValidationRunId !== payload.validationRunId
        ) {
          await this.intakeFacade.updateValidationRun(
            {
              validationRunId: payload.validationRunId,
              status:
                result.errorCount === 0
                  ? ValidationRunStatus.PASSED
                  : ValidationRunStatus.FAILED,
              errorCount: result.errorCount,
              errorSummary: result.errorSummary,
              errorReportS3Key: result.errorReportS3Key,
              completedAt: now,
            },
            tx,
          );
          return freshCs?.status ?? cs.status;
        }

        if (result.errorCount === 0) {
          await this.intakeFacade.updateValidationRun(
            {
              validationRunId: payload.validationRunId,
              status: ValidationRunStatus.PASSED,
              errorCount: 0,
              errorSummary: result.errorSummary,
              errorReportS3Key: null,
              completedAt: now,
            },
            tx,
          );

          await tx.db
            .update(changeSets)
            .set({
              status: ChangeSetStatus.READY_FOR_APPROVAL,
              submittedAt: freshCs.submittedAt ?? now,
              updatedAt: now,
            })
            .where(eq(changeSets.id, cs.id));

          await this.auditFacade.recordEvent(
            {
              organizationId: payload.organizationId,
              projectId: payload.projectId,
              actorType: AuditActorType.SYSTEM,
              actorId: null,
              systemActorName: SYSTEM_ACTOR_NAME,
              action: 'CS_READY_FOR_APPROVAL',
              resourceType: 'change_set',
              resourceId: cs.id,
              beforeValue: { status: ChangeSetStatus.VALIDATING },
              afterValue: {
                status: ChangeSetStatus.READY_FOR_APPROVAL,
                validationRunId: payload.validationRunId,
                warningCount: result.warningCount,
              },
              correlationId: payload.correlationId ?? null,
            },
            tx,
          );

          return ChangeSetStatus.READY_FOR_APPROVAL;
        }

        await this.intakeFacade.updateValidationRun(
          {
            validationRunId: payload.validationRunId,
            status: ValidationRunStatus.FAILED,
            errorCount: result.errorCount,
            errorSummary: result.errorSummary,
            errorReportS3Key: result.errorReportS3Key,
            completedAt: now,
          },
          tx,
        );

        await tx.db
          .update(changeSets)
          .set({
            status: ChangeSetStatus.PENDING,
            updatedAt: now,
          })
          .where(eq(changeSets.id, cs.id));

        await this.auditFacade.recordEvent(
          {
            organizationId: payload.organizationId,
            projectId: payload.projectId,
            actorType: AuditActorType.SYSTEM,
            actorId: null,
            systemActorName: SYSTEM_ACTOR_NAME,
            action: 'CS_VALIDATION_FAILED',
            resourceType: 'change_set',
            resourceId: cs.id,
            beforeValue: { status: ChangeSetStatus.VALIDATING },
            afterValue: {
              status: ChangeSetStatus.PENDING,
              validationRunId: payload.validationRunId,
              errorCount: result.errorCount,
              warningCount: result.warningCount,
            },
            correlationId: payload.correlationId ?? null,
          },
          tx,
        );

        return ChangeSetStatus.PENDING;
      });

      if (result.errorCount > 0) {
        throw new UnrecoverableError(
          `ChangeSet ${cs.id} validation failed with ${result.errorCount} error(s).`,
        );
      }

      return {
        changeSetId: cs.id,
        status: finalStatus,
        errorCount: result.errorCount,
        warningCount: result.warningCount,
      };
    } catch (err) {
      if (err instanceof UnrecoverableError) {
        throw err;
      }

      this.logger.error(
        `ChangeSet ${payload.changeSetId} validation error (attempt ${meta.attemptsMade + 1}/${meta.maxAttempts}): ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : undefined,
        'ChangeManagementWorkerService',
      );

      if (meta.attemptsMade + 1 >= meta.maxAttempts) {
        await this.database.withTransaction(async (tx) => {
          await this.database.lockDatasetsForUpdate([payload.datasetId], tx);
          const now = new Date();
          await this.intakeFacade.updateValidationRun(
            {
              validationRunId: payload.validationRunId,
              status: ValidationRunStatus.SYSTEM_ERROR,
              completedAt: now,
            },
            tx,
          );

          const freshRows = await tx.db
            .select()
            .from(changeSets)
            .where(eq(changeSets.id, payload.changeSetId))
            .limit(1);
          const freshCs = freshRows[0];
          if (
            freshCs &&
            freshCs.status === ChangeSetStatus.VALIDATING &&
            freshCs.latestValidationRunId === payload.validationRunId
          ) {
            await tx.db
              .update(changeSets)
              .set({ status: ChangeSetStatus.PENDING, updatedAt: now })
              .where(eq(changeSets.id, freshCs.id));

            await this.auditFacade.recordEvent(
              {
                organizationId: payload.organizationId,
                projectId: payload.projectId,
                actorType: AuditActorType.SYSTEM,
                actorId: null,
                systemActorName: SYSTEM_ACTOR_NAME,
                action: 'CS_VALIDATION_FAILED',
                resourceType: 'change_set',
                resourceId: freshCs.id,
                beforeValue: { status: ChangeSetStatus.VALIDATING },
                afterValue: {
                  status: ChangeSetStatus.PENDING,
                  validationRunId: payload.validationRunId,
                },
                reason: 'Validation worker failed after max retries',
                correlationId: payload.correlationId ?? null,
              },
              tx,
            );
          }
        });
      }

      throw err;
    }
  }

  async processChangeRequestApply(
    payload: CrApplyJobPayload,
    meta: { jobId: string },
  ): Promise<{
    fencedOut: boolean;
    versionId?: string;
    versionNumber?: number;
  }> {
    return this.executeApply({
      targetType: 'CHANGE_REQUEST',
      targetId: payload.changeRequestId,
      datasetId: payload.datasetId,
      projectId: payload.projectId,
      organizationId: payload.organizationId,
      commitId: payload.commitId,
      approverId: payload.approverId,
      approvalReason: payload.approvalReason ?? null,
      correlationId: payload.correlationId ?? null,
      jobId: meta.jobId,
    });
  }

  async processChangeSetApply(
    payload: CsApplyJobPayload,
    meta: { jobId: string },
  ): Promise<{
    fencedOut: boolean;
    versionId?: string;
    versionNumber?: number;
  }> {
    return this.executeApply({
      targetType: 'CHANGE_SET',
      targetId: payload.changeSetId,
      datasetId: payload.datasetId,
      projectId: payload.projectId,
      organizationId: payload.organizationId,
      commitId: payload.commitId,
      approverId: payload.approverId,
      approvalReason: payload.approvalReason ?? null,
      correlationId: payload.correlationId ?? null,
      jobId: meta.jobId,
    });
  }

  private async executeApply(params: {
    targetType: 'CHANGE_REQUEST' | 'CHANGE_SET';
    targetId: string;
    datasetId: string;
    projectId: string;
    organizationId: string;
    commitId: string;
    approverId: string;
    approvalReason: string | null;
    correlationId: string | null;
    jobId: string;
  }): Promise<{
    fencedOut: boolean;
    versionId?: string;
    versionNumber?: number;
  }> {
    const isCr = params.targetType === 'CHANGE_REQUEST';
    const resourceType = isCr ? 'change_request' : 'change_set';

    const heartbeatTimer = setInterval(() => {
      void this.datasetFacade
        .extendCommitLockLease({
          datasetId: params.datasetId,
          commitId: params.commitId,
          lockExpiresAt: new Date(Date.now() + LOCK_LEASE_MS),
        })
        .catch((err: unknown) => {
          this.logger.warn(
            `Failed to extend commit lock lease for dataset ${params.datasetId}: ${err instanceof Error ? err.message : String(err)}`,
            'ChangeManagementWorkerService',
          );
        });
    }, HEARTBEAT_INTERVAL_MS);

    let uploadedS3Key: string | null = null;

    try {
      // Pha 2: Load metadata & compute merged typed Parquet outside DB transaction
      let baseDatasetVersionId: string | null;
      let schemaVersionId: string;
      let targetCrRows: Array<typeof changeRequests.$inferSelect>;

      if (isCr) {
        const rows = await this.database.db
          .select()
          .from(changeRequests)
          .where(eq(changeRequests.id, params.targetId))
          .limit(1);
        const cr = rows[0];
        if (!cr || cr.status !== ChangeRequestStatus.APPLYING) {
          throw new Error(
            `ChangeRequest ${params.targetId} is not in APPLYING status (found: ${cr?.status ?? 'MISSING'}).`,
          );
        }
        baseDatasetVersionId = cr.baseDatasetVersionId;
        schemaVersionId = cr.schemaVersionId;
        targetCrRows = [cr];
      } else {
        const rows = await this.database.db
          .select()
          .from(changeSets)
          .where(eq(changeSets.id, params.targetId))
          .limit(1);
        const cs = rows[0];
        if (!cs || cs.status !== ChangeSetStatus.APPLYING) {
          throw new Error(
            `ChangeSet ${params.targetId} is not in APPLYING status (found: ${cs?.status ?? 'MISSING'}).`,
          );
        }
        baseDatasetVersionId = cs.baseDatasetVersionId;
        schemaVersionId = cs.schemaVersionId;
        targetCrRows = await this.loadActiveMemberChangeRequests(cs.id);
      }

      const [schema, maxRecords] = await Promise.all([
        this.datasetFacade.getSchemaVersionById(schemaVersionId),
        this.getMaxRecords(),
      ]);
      if (!schema) {
        throw new Error(`SchemaVersion ${schemaVersionId} not found.`);
      }

      const computeResult = await this.duckdbFactory.runWithEphemeralDb(
        params.jobId,
        async ({ conn, jobDir }) => {
          const [baseRows, memberCrs] = await Promise.all([
            this.loadBaseRows(baseDatasetVersionId, conn, jobDir),
            this.loadMemberCrPatches(targetCrRows, conn, jobDir),
          ]);

          const mergeResult = mergeChanges({
            schema,
            baseRows,
            memberCrs,
          });

          await loadRowsIntoValidationTable(conn, jobDir, schema, mergeResult.mergedRows);

          const validatorResult = await this.intakeFacade.validateDuckDbRawBatchTable({
            conn,
            jobDir,
            projectId: params.projectId,
            schema,
            fileHeaders: schema.fieldsDefinition.map((f) => f.name),
            totalRecords: mergeResult.mergedRows.length,
            maxRecords,
            datasetFacade: this.datasetFacade,
            versioningFacade: this.versioningFacade,
            s3Service: this.s3Service,
          });

          const allFindings = [...mergeResult.findings, ...validatorResult.findings];
          const summary = summarizeValidationFindings(allFindings);
          if (summary.errorCount > 0) {
            const ruleBreakdown = summary.errorSummary.byRule
              .map((r) => `${r.ruleCode}(${r.count})`)
              .join(', ');
            throw new Error(
              `Apply validation failed with ${summary.errorCount} error(s): ${ruleBreakdown}`,
            );
          }

          const outParquetPath = path.join(jobDir, `commit-${params.commitId}.parquet`);
          await writeTypedDatasetParquet(
            conn,
            jobDir,
            schema,
            mergeResult.mergedRows,
            outParquetPath,
          );

          const s3Key = `versions/${params.projectId}/${params.datasetId}/commit-${params.commitId}.parquet`;
          const uploadRes = await this.s3Service.uploadFileFromPath(
            s3Key,
            outParquetPath,
            'application/octet-stream',
          );
          uploadedS3Key = uploadRes.key;

          return {
            s3Key: uploadRes.key,
            contentHash: uploadRes.checksumSha256,
            recordCount: mergeResult.mergedRows.length,
            changeSummary: mergeResult.changeSummary,
          };
        },
      );

      // Pha 3: Atomic Finalize Commit inside 1 PostgreSQL transaction
      return await this.database.withTransaction(async (tx) => {
        const [locked] = await this.database.lockDatasetsForUpdate([params.datasetId], tx);
        const now = new Date();

        let targetStillApplying = false;
        if (isCr) {
          const fresh = await tx.db
            .select({ status: changeRequests.status })
            .from(changeRequests)
            .where(eq(changeRequests.id, params.targetId))
            .limit(1);
          targetStillApplying = fresh[0]?.status === ChangeRequestStatus.APPLYING;
        } else {
          const fresh = await tx.db
            .select({ status: changeSets.status })
            .from(changeSets)
            .where(eq(changeSets.id, params.targetId))
            .limit(1);
          targetStillApplying = fresh[0]?.status === ChangeSetStatus.APPLYING;
        }

        const fencingOk =
          Boolean(locked) &&
          locked!.pendingCommitId === params.commitId &&
          targetStillApplying &&
          locked!.currentVersionId === baseDatasetVersionId &&
          locked!.activeSchemaVersionId === schemaVersionId;

        if (!fencingOk) {
          if (uploadedS3Key) {
            await this.artifactCleanupService.recordPendingCleanup(
              {
                s3Key: uploadedS3Key,
                reasonType: ArtifactCleanupReason.APPLY_FAILED,
                lastError: 'Fencing check failed: commit lock lost',
              },
              tx,
            );
            uploadedS3Key = null;
          }

          await this.auditFacade.recordEvent(
            {
              organizationId: params.organizationId,
              projectId: params.projectId,
              actorType: AuditActorType.SYSTEM,
              actorId: null,
              systemActorName: SYSTEM_ACTOR_NAME,
              action: isCr ? 'CR_APPLY_FENCING_FAILED' : 'CS_APPLY_FENCING_FAILED',
              resourceType,
              resourceId: params.targetId,
              reason: 'Fencing check failed: commit lock lost or dataset state diverged',
              correlationId: params.correlationId,
            },
            tx,
          );

          return { fencedOut: true };
        }

        const published = await this.versioningFacade.publishVersion(
          {
            datasetId: params.datasetId,
            parentVersionId: baseDatasetVersionId,
            schemaVersionId,
            operationType: isCr
              ? DatasetVersionOperationType.CR_APPLY
              : DatasetVersionOperationType.CS_APPLY,
            sourceChangeRequestId: isCr ? params.targetId : null,
            sourceChangeSetId: isCr ? null : params.targetId,
            s3Key: computeResult.s3Key,
            contentHash: computeResult.contentHash,
            recordCount: computeResult.recordCount,
            changeSummary: computeResult.changeSummary,
            createdBy: params.approverId,
          },
          tx,
        );

        await this.datasetFacade.finalizePublishedVersionOnDataset(
          {
            datasetId: params.datasetId,
            newVersionId: published.version.id,
          },
          tx,
        );

        let excludeChangeRequestIds: string[];
        let excludeChangeSetId: string | null;

        if (isCr) {
          await tx.db
            .update(changeRequests)
            .set({
              status: ChangeRequestStatus.APPLIED,
              appliedDatasetVersionId: published.version.id,
              updatedAt: now,
            })
            .where(eq(changeRequests.id, params.targetId));

          await tx.db.insert(approvals).values({
            targetType: ApprovalTargetType.CHANGE_REQUEST,
            changeRequestId: params.targetId,
            changeSetId: null,
            decision: ApprovalDecision.APPROVED,
            actorId: params.approverId,
            reason: params.approvalReason,
            decidedAt: now,
          });

          excludeChangeRequestIds = [params.targetId];
          excludeChangeSetId = null;
        } else {
          await tx.db
            .update(changeSets)
            .set({
              status: ChangeSetStatus.APPLIED,
              appliedDatasetVersionId: published.version.id,
              updatedAt: now,
            })
            .where(eq(changeSets.id, params.targetId));

          const activeMembers = await tx.db
            .select({ changeRequestId: changeSetMembers.changeRequestId })
            .from(changeSetMembers)
            .where(
              and(
                eq(changeSetMembers.changeSetId, params.targetId),
                eq(changeSetMembers.membershipStatus, ChangeSetMemberStatus.ACTIVE),
              ),
            );
          const activeCrIds = activeMembers.map((m) => m.changeRequestId);

          if (activeCrIds.length > 0) {
            await tx.db
              .update(changeRequests)
              .set({
                status: ChangeRequestStatus.APPLIED,
                appliedDatasetVersionId: published.version.id,
                updatedAt: now,
              })
              .where(
                and(
                  inArray(changeRequests.id, activeCrIds),
                  eq(changeRequests.status, ChangeRequestStatus.IN_CHANGE_SET),
                ),
              );
          }

          await tx.db.insert(approvals).values({
            targetType: ApprovalTargetType.CHANGE_SET,
            changeRequestId: null,
            changeSetId: params.targetId,
            decision: ApprovalDecision.APPROVED,
            actorId: params.approverId,
            reason: params.approvalReason,
            decidedAt: now,
          });

          excludeChangeRequestIds = activeCrIds;
          excludeChangeSetId = params.targetId;
        }

        const unavailableCounts =
          await this.changeManagementFacade.markOpenItemsUnavailableByVersionChange(
            {
              datasetId: params.datasetId,
              organizationId: params.organizationId,
              projectId: params.projectId,
              newVersionId: published.version.id,
              excludeChangeRequestIds,
              excludeChangeSetId,
              actorId: params.approverId,
              systemActorName: SYSTEM_ACTOR_NAME,
              correlationId: params.correlationId,
            },
            tx,
          );

        let outdatedDownstreamCount = 0;
        if (published.supersededVersionId !== null) {
          const downstreamIds =
            await this.pipelineFacade.findDirectDownstreamOutputVersionIds(
              published.supersededVersionId,
              tx,
            );
          if (downstreamIds.length > 0) {
            outdatedDownstreamCount = await this.versioningFacade.markVersionsOutdated(
              downstreamIds,
              tx,
            );
          }
        }

        await this.auditFacade.recordEvent(
          {
            organizationId: params.organizationId,
            projectId: params.projectId,
            actorType: AuditActorType.USER,
            actorId: params.approverId,
            action: isCr ? 'CR_APPROVED_APPLIED' : 'CS_APPROVED_APPLIED',
            resourceType,
            resourceId: params.targetId,
            afterValue: {
              versionId: published.version.id,
              versionNumber: published.version.versionNumber,
              recordCount: computeResult.recordCount,
              changeSummary: computeResult.changeSummary,
              unavailableChangeRequestCount: unavailableCounts.unavailableChangeRequestCount,
              unavailableChangeSetCount: unavailableCounts.unavailableChangeSetCount,
              outdatedDownstreamCount,
            },
            reason: params.approvalReason,
            correlationId: params.correlationId,
          },
          tx,
        );

        uploadedS3Key = null;
        return {
          fencedOut: false,
          versionId: published.version.id,
          versionNumber: published.version.versionNumber,
        };
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `${params.targetType} ${params.targetId} apply failed (commitId=${params.commitId}): ${reason}`,
        err instanceof Error ? err.stack : undefined,
        'ChangeManagementWorkerService',
      );

      await this.database.withTransaction(async (tx) => {
        const [locked] = await this.database.lockDatasetsForUpdate([params.datasetId], tx);
        const now = new Date();

        if (uploadedS3Key) {
          await this.artifactCleanupService.recordPendingCleanup(
            {
              s3Key: uploadedS3Key,
              reasonType: ArtifactCleanupReason.APPLY_FAILED,
              lastError: reason.slice(0, 2000),
            },
            tx,
          );
          uploadedS3Key = null;
        }

        if (locked?.pendingCommitId === params.commitId) {
          await this.datasetFacade.releaseCommitLock(
            { datasetId: params.datasetId, commitId: params.commitId },
            tx,
          );

          if (isCr) {
            await tx.db
              .update(changeRequests)
              .set({ status: ChangeRequestStatus.SUBMITTED, updatedAt: now })
              .where(
                and(
                  eq(changeRequests.id, params.targetId),
                  eq(changeRequests.status, ChangeRequestStatus.APPLYING),
                ),
              );
          } else {
            await tx.db
              .update(changeSets)
              .set({ status: ChangeSetStatus.READY_FOR_APPROVAL, updatedAt: now })
              .where(
                and(
                  eq(changeSets.id, params.targetId),
                  eq(changeSets.status, ChangeSetStatus.APPLYING),
                ),
              );
          }

          await this.auditFacade.recordEvent(
            {
              organizationId: params.organizationId,
              projectId: params.projectId,
              actorType: AuditActorType.SYSTEM,
              actorId: null,
              systemActorName: SYSTEM_ACTOR_NAME,
              action: isCr ? 'CR_APPLY_ROLLBACK' : 'CS_APPLY_ROLLBACK',
              resourceType,
              resourceId: params.targetId,
              reason: reason.slice(0, 500),
              correlationId: params.correlationId,
            },
            tx,
          );
        }
      });

      throw new UnrecoverableError(reason);
    } finally {
      clearInterval(heartbeatTimer);
    }
  }

  private async getMaxRecords(): Promise<number> {
    const cfg = await this.configFacade.getSystemConfigValue<number>(
      SystemConfigKey.DATASET_MAX_RECORDS,
    );
    return typeof cfg === 'number' && cfg > 0 ? cfg : 500_000;
  }

  private async loadActiveMemberChangeRequests(
    changeSetId: string,
  ): Promise<Array<typeof changeRequests.$inferSelect>> {
    const rows = await this.database.db
      .select({ cr: changeRequests })
      .from(changeSetMembers)
      .innerJoin(changeRequests, eq(changeSetMembers.changeRequestId, changeRequests.id))
      .where(
        and(
          eq(changeSetMembers.changeSetId, changeSetId),
          eq(changeSetMembers.membershipStatus, ChangeSetMemberStatus.ACTIVE),
        ),
      )
      .orderBy(asc(changeRequests.createdAt), asc(changeRequests.id));

    return rows.map((r) => r.cr);
  }

  private async loadBaseRows(
    baseDatasetVersionId: string | null,
    conn: DuckDBConnection,
    jobDir: string,
  ): Promise<Array<Record<string, unknown>>> {
    if (baseDatasetVersionId === null) {
      return [];
    }
    const baseVersion = await this.versioningFacade.getVersionById(baseDatasetVersionId);
    if (!baseVersion) {
      throw new Error(`Base DatasetVersion ${baseDatasetVersionId} not found.`);
    }
    const localBasePath = path.join(jobDir, `base-${baseVersion.id}.parquet`);
    await this.s3Service.downloadToFile(baseVersion.s3Key, localBasePath);
    return readParquetRows(conn, localBasePath);
  }

  private async loadMemberCrPatches(
    crRows: Array<typeof changeRequests.$inferSelect>,
    conn: DuckDBConnection,
    jobDir: string,
  ): Promise<MemberCrPatchInput[]> {
    if (crRows.length === 0) return [];

    const manualCrIds = crRows
      .filter((cr) => cr.sourceType === ChangeRequestSourceType.MANUAL)
      .map((cr) => cr.id);
    const importCrs = crRows.filter((cr) => cr.sourceType === ChangeRequestSourceType.IMPORT);
    const importCrIds = importCrs.map((cr) => cr.id);
    const recIds = importCrs
      .map((cr) => cr.reconciliationId)
      .filter((id): id is string => id !== null);

    const [manualItems, deleteDecisions, recMap] = await Promise.all([
      manualCrIds.length > 0
        ? this.database.db
            .select()
            .from(changeRequestItems)
            .where(inArray(changeRequestItems.changeRequestId, manualCrIds))
            .orderBy(asc(changeRequestItems.id))
        : Promise.resolve([]),
      importCrIds.length > 0
        ? this.database.db
            .select()
            .from(crDeleteDecisions)
            .where(inArray(crDeleteDecisions.changeRequestId, importCrIds))
        : Promise.resolve([]),
      this.reconciliationFacade.getReconciliationsRawByIds(recIds),
    ]);

    const itemsByCr = new Map<string, Array<typeof changeRequestItems.$inferSelect>>();
    for (const item of manualItems) {
      const list = itemsByCr.get(item.changeRequestId) ?? [];
      list.push(item);
      itemsByCr.set(item.changeRequestId, list);
    }

    const decisionsByCr = new Map<string, Map<string, DeleteCandidateDecision>>();
    for (const dec of deleteDecisions) {
      let map = decisionsByCr.get(dec.changeRequestId);
      if (!map) {
        map = new Map();
        decisionsByCr.set(dec.changeRequestId, map);
      }
      map.set(dec.businessKeyHash, dec.decision as DeleteCandidateDecision);
    }

    const patches: MemberCrPatchInput[] = [];

    for (const cr of crRows) {
      if (cr.sourceType === ChangeRequestSourceType.MANUAL) {
        const items = itemsByCr.get(cr.id) ?? [];
        patches.push({
          changeRequestId: cr.id,
          sourceType: 'MANUAL',
          createdAt: cr.createdAt,
          items: items.map((item) => ({
            businessKeyHash: item.businessKeyHash,
            businessKeyValues: item.businessKeyValues as Record<string, unknown>,
            changeType: item.changeType as ChangeItemType,
            fieldName: item.fieldName,
            oldValue: item.oldValue,
            proposedValue: item.proposedValue,
          })),
        });
        continue;
      }

      if (!cr.reconciliationId) {
        throw new Error(`Import ChangeRequest ${cr.id} is missing reconciliationId.`);
      }
      const rec = recMap.get(cr.reconciliationId);
      if (!rec || !rec.diffParquetS3Key) {
        throw new Error(
          `Reconciliation ${cr.reconciliationId} for ChangeRequest ${cr.id} has no diff Parquet.`,
        );
      }

      const [conflicts, localDiffPath] = await Promise.all([
        this.reconciliationFacade.listConflictsRawForReconciliation(rec.id),
        (async () => {
          const dest = path.join(jobDir, `diff-${rec.id}.parquet`);
          await this.s3Service.downloadToFile(rec.diffParquetS3Key!, dest);
          return dest;
        })(),
      ]);

      const rawDiffRows = await readParquetRows(conn, localDiffPath);
      const diffRows: ReconciliationDiffRow[] = rawDiffRows.map((row) => ({
        businessKeyHash: String(row.business_key_hash ?? ''),
        businessKeyDisplay: String(row.business_key_display ?? ''),
        businessKeyValues: parseJsonValue<Record<string, unknown>>(row.business_key_values, {}),
        classification: String(row.classification ?? '') as ReconciliationClassification,
        changedFields: parseJsonValue<string[]>(row.changed_fields, []),
        oldValues: parseJsonValue<Record<string, unknown> | null>(row.old_values, null),
        newValues: parseJsonValue<Record<string, unknown> | null>(row.new_values, null),
        changeSource: String(row.change_source ?? ''),
      }));

      let openConflictCount = 0;
      const resolvedConflicts = [];
      for (const c of conflicts) {
        if (c.status === ReconciliationConflictStatus.OPEN) {
          openConflictCount += 1;
        } else if (c.status === ReconciliationConflictStatus.RESOLVED) {
          resolvedConflicts.push({
            businessKeyHash: c.businessKeyHash,
            businessKeyValues: c.businessKeyValues as Record<string, unknown>,
            fieldName: c.fieldName,
            existingProposedValue: c.existingProposedValue,
            resolutionValue: c.resolutionValue,
          });
        }
      }

      patches.push({
        changeRequestId: cr.id,
        sourceType: 'IMPORT',
        createdAt: cr.createdAt,
        diffRows,
        resolvedConflicts,
        openConflictCount,
        bulkDeleteCandidateAction:
          (cr.bulkDeleteCandidateAction as DeleteCandidateDecision | null) ?? null,
        deleteDecisions: decisionsByCr.get(cr.id) ?? new Map(),
      });
    }

    return patches;
  }
}
