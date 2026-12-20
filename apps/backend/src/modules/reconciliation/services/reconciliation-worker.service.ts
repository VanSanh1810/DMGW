import { randomUUID } from 'crypto';
import * as path from 'path';
import {
  AuditActorType,
  ChangeItemType,
  DeleteCandidateDecision,
  FileFormat,
  ImportMode,
  ReconciliationClassification,
  ReconciliationConflictStatus,
  type ReconciliationJobPayload,
  ReconciliationStatus,
  type SourceScopeDto,
} from '@dmgw/shared';
import { type DuckDBConnection } from '@duckdb/node-api';
import { Injectable } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import { JsonLoggerService } from '../../../core/common/json-logger.service';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  reconciliationConflicts,
  reconciliations,
} from '../../../core/infrastructure/database/schema/reconciliation.schema';
import { DuckDbEphemeralFactory } from '../../../core/infrastructure/duckdb/duckdb.module';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import { AuditFacade } from '../../audit/facades/audit.facade';
import {
  ChangeManagementFacade,
  type OpenCompetingProposal,
} from '../../change-management/facades/change-management.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { CorruptFileError, IntakeFacade } from '../../intake/facades/intake.facade';
import { VersioningFacade } from '../../versioning/facades/versioning.facade';
import {
  type CompetingProposalIndex,
  type CompetingRecordProposal,
  type ReconciliationCounts,
  readParquetRows,
  reconcileRecords,
  writeDiffParquet,
} from './reconciliation-engine';

const SYSTEM_ACTOR_NAME = 'RECONCILIATION_WORKER';

function getOrCreateCompeting(
  index: CompetingProposalIndex,
  bkHash: string,
): CompetingRecordProposal {
  let entry = index.get(bkHash);
  if (!entry) {
    entry = { fields: new Map(), hasDelete: false, hasUpsert: false };
    index.set(bkHash, entry);
  }
  return entry;
}

function parseJsonValue(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

@Injectable()
export class ReconciliationWorkerService {
  constructor(
    private readonly database: DatabaseService,
    private readonly duckdbFactory: DuckDbEphemeralFactory,
    private readonly s3Service: S3Service,
    private readonly intakeFacade: IntakeFacade,
    private readonly datasetFacade: DatasetFacade,
    private readonly versioningFacade: VersioningFacade,
    private readonly changeManagementFacade: ChangeManagementFacade,
    private readonly auditFacade: AuditFacade,
    private readonly logger: JsonLoggerService,
  ) {}

  async processReconciliation(
    payload: ReconciliationJobPayload,
    meta: { jobId: string; attemptsMade: number; maxAttempts: number },
  ): Promise<{
    reconciliationId: string;
    status: ReconciliationStatus;
    changeRequestId: string | null;
    counts?: ReconciliationCounts;
  }> {
    const existingRows = await this.database.db
      .select()
      .from(reconciliations)
      .where(eq(reconciliations.id, payload.reconciliationId))
      .limit(1);
    const rec = existingRows[0];
    if (!rec) {
      throw new UnrecoverableError(`Reconciliation ${payload.reconciliationId} not found.`);
    }

    if (
      rec.status === ReconciliationStatus.COMPLETED ||
      rec.status === ReconciliationStatus.FAILED ||
      rec.status === ReconciliationStatus.SYSTEM_ERROR
    ) {
      return {
        reconciliationId: rec.id,
        status: rec.status as ReconciliationStatus,
        changeRequestId: null,
      };
    }

    const startedAt = new Date();
    await this.database.db
      .update(reconciliations)
      .set({ status: ReconciliationStatus.RUNNING, startedAt, updatedAt: startedAt })
      .where(eq(reconciliations.id, rec.id));

    try {
      const [batch, schema] = await Promise.all([
        this.intakeFacade.getBatchRawById(rec.dataBatchId),
        this.datasetFacade.getSchemaVersionById(rec.schemaVersionId),
      ]);
      if (!batch) {
        throw new UnrecoverableError(`DataBatch ${rec.dataBatchId} not found.`);
      }
      if (!schema) {
        throw new UnrecoverableError(`SchemaVersion ${rec.schemaVersionId} not found.`);
      }

      const [dataSource, competingProposals] = await Promise.all([
        this.datasetFacade.getDataSourceById(batch.dataSourceId),
        this.changeManagementFacade.getOpenCompetingProposalsForDatasetBase({
          datasetId: rec.datasetId,
          baseDatasetVersionId: rec.baseDatasetVersionId,
          excludeReconciliationId: rec.id,
        }),
      ]);

      const changeSource = dataSource
        ? `${dataSource.name} (${dataSource.code})`
        : `Batch #${batch.id}`;

      const bkSet = new Set(schema.businessKeyColumns);
      const nonBkFieldNames = schema.fieldsDefinition
        .filter((f) => !bkSet.has(f.name))
        .map((f) => f.name);

      return await this.duckdbFactory.runWithEphemeralDb(
        meta.jobId,
        async ({ conn, jobDir }) => {
          const ext = batch.fileFormat === FileFormat.XLSX ? '.xlsx' : '.csv';
          const localRawPath = path.join(jobDir, `raw${ext}`);
          await this.s3Service.downloadToFile(batch.rawFileS3Key, localRawPath);

          await this.intakeFacade.loadBatchFileIntoDuckDb(
            conn,
            localRawPath,
            batch.fileFormat as FileFormat,
            jobDir,
          );

          const incomingReader = await conn.runAndReadAll(
            'SELECT * EXCLUDE ("__row_num") FROM raw_batch ORDER BY "__row_num" ASC;',
          );
          const incomingRows = incomingReader.getRowObjectsJson() as Array<Record<string, unknown>>;

          let baseRows: Array<Record<string, unknown>> = [];
          if (rec.baseDatasetVersionId !== null) {
            const baseVersion = await this.versioningFacade.getVersionById(
              rec.baseDatasetVersionId,
            );
            if (!baseVersion) {
              throw new UnrecoverableError(
                `Base DatasetVersion ${rec.baseDatasetVersionId} not found.`,
              );
            }
            const localBasePath = path.join(jobDir, 'base.parquet');
            await this.s3Service.downloadToFile(baseVersion.s3Key, localBasePath);
            baseRows = await readParquetRows(conn, localBasePath);
          }

          const competingIndex = await this.hydrateCompetingIndex(
            conn,
            jobDir,
            competingProposals,
            nonBkFieldNames,
          );

          const result = reconcileRecords({
            schema,
            importMode: batch.importMode as ImportMode,
            sourceScope: (batch.sourceScope as SourceScopeDto | null) ?? null,
            changeSource,
            baseRows,
            incomingRows,
            competingIndex,
          });

          const outParquetPath = path.join(jobDir, 'diff.parquet');
          await writeDiffParquet(conn, jobDir, result.diffRows, outParquetPath);

          const diffParquetS3Key = `reconciliation/${payload.projectId}/${payload.datasetId}/rec-${rec.id}-${randomUUID()}.parquet`;
          await this.s3Service.uploadFileFromPath(
            diffParquetS3Key,
            outParquetPath,
            'application/octet-stream',
          );

          let drifted = false;
          let changeRequestId: string | null = null;

          await this.database.withTransaction(async (tx) => {
            const [locked] = await this.database.lockDatasetsForUpdate([rec.datasetId], tx);
            const now = new Date();

            if (
              !locked ||
              locked.currentVersionId !== rec.baseDatasetVersionId ||
              locked.activeSchemaVersionId !== rec.schemaVersionId
            ) {
              await tx.db
                .update(reconciliations)
                .set({
                  status: ReconciliationStatus.FAILED,
                  completedAt: now,
                  updatedAt: now,
                })
                .where(eq(reconciliations.id, rec.id));

              await this.auditFacade.recordEvent(
                {
                  organizationId: payload.organizationId || null,
                  projectId: payload.projectId,
                  actorType: AuditActorType.SYSTEM,
                  actorId: null,
                  systemActorName: SYSTEM_ACTOR_NAME,
                  action: 'RECONCILIATION_FAILED',
                  resourceType: 'reconciliation',
                  resourceId: rec.id,
                  afterValue: {
                    status: ReconciliationStatus.FAILED,
                    expectedBaseVersionId: rec.baseDatasetVersionId,
                    actualBaseVersionId: locked?.currentVersionId ?? null,
                    expectedSchemaVersionId: rec.schemaVersionId,
                    actualSchemaVersionId: locked?.activeSchemaVersionId ?? null,
                  },
                  reason: 'Base version or active schema changed during reconciliation.',
                  correlationId: payload.correlationId ?? null,
                },
                tx,
              );

              drifted = true;
              return;
            }

            await tx.db
              .update(reconciliations)
              .set({
                status: ReconciliationStatus.COMPLETED,
                diffParquetS3Key,
                insertCount: result.counts.insertCount,
                updateCount: result.counts.updateCount,
                unchangedCount: result.counts.unchangedCount,
                deleteCandidateCount: result.counts.deleteCandidateCount,
                conflictCount: result.counts.conflictCount,
                completedAt: now,
                updatedAt: now,
              })
              .where(eq(reconciliations.id, rec.id));

            if (result.conflicts.length > 0) {
              await tx.db.insert(reconciliationConflicts).values(
                result.conflicts.map((c) => ({
                  reconciliationId: rec.id,
                  businessKeyHash: c.businessKeyHash,
                  businessKeyValues: c.businessKeyValues,
                  fieldName: c.fieldName,
                  currentValue: c.currentValue,
                  incomingValue: c.incomingValue,
                  existingProposedValue: c.existingProposedValue,
                  status: ReconciliationConflictStatus.OPEN,
                })),
              );
            }

            const totalChanges =
              result.counts.insertCount +
              result.counts.updateCount +
              result.counts.deleteCandidateCount +
              result.counts.conflictCount;

            if (totalChanges > 0) {
              const cr = await this.changeManagementFacade.createImportChangeRequest(
                {
                  datasetId: rec.datasetId,
                  organizationId: payload.organizationId || null,
                  projectId: payload.projectId,
                  baseDatasetVersionId: rec.baseDatasetVersionId,
                  schemaVersionId: rec.schemaVersionId,
                  sourceBatchId: rec.dataBatchId,
                  reconciliationId: rec.id,
                  requesterId: rec.createdBy,
                  requestReason: `Import from batch #${batch.id} (${batch.originalFileName})`,
                  correlationId: payload.correlationId ?? null,
                },
                tx,
              );
              changeRequestId = cr.id;
            }

            await this.auditFacade.recordEvent(
              {
                organizationId: payload.organizationId || null,
                projectId: payload.projectId,
                actorType: AuditActorType.SYSTEM,
                actorId: null,
                systemActorName: SYSTEM_ACTOR_NAME,
                action: 'RECONCILIATION_COMPLETED',
                resourceType: 'reconciliation',
                resourceId: rec.id,
                afterValue: {
                  status: ReconciliationStatus.COMPLETED,
                  ...result.counts,
                  diffParquetS3Key,
                  changeRequestId,
                  noChange: totalChanges === 0,
                },
                correlationId: payload.correlationId ?? null,
              },
              tx,
            );
          });

          if (drifted) {
            await this.s3Service.deleteObject(diffParquetS3Key).catch(() => undefined);
            throw new UnrecoverableError(
              'Base version or active schema changed during reconciliation.',
            );
          }

          return {
            reconciliationId: rec.id,
            status: ReconciliationStatus.COMPLETED,
            changeRequestId,
            counts: result.counts,
          };
        },
      );
    } catch (err) {
      if (err instanceof UnrecoverableError) {
        throw err;
      }

      const reason = err instanceof Error ? err.message : 'Reconciliation processing failed.';

      if (err instanceof CorruptFileError) {
        await this.markTerminalFailure(
          rec.id,
          payload,
          ReconciliationStatus.FAILED,
          'RECONCILIATION_FAILED',
          reason,
        );
        throw new UnrecoverableError(reason);
      }

      this.logger.error(
        JSON.stringify({
          event: 'RECONCILIATION_WORKER_ERROR',
          reconciliationId: rec.id,
          jobId: meta.jobId,
          attemptsMade: meta.attemptsMade,
          maxAttempts: meta.maxAttempts,
          error: reason,
        }),
        err instanceof Error ? err.stack : undefined,
        'ReconciliationWorkerService',
      );

      if (meta.attemptsMade + 1 >= meta.maxAttempts) {
        await this.markTerminalFailure(
          rec.id,
          payload,
          ReconciliationStatus.SYSTEM_ERROR,
          'RECONCILIATION_SYSTEM_ERROR',
          reason,
        );
      }

      throw err;
    }
  }

  private async hydrateCompetingIndex(
    conn: DuckDBConnection,
    jobDir: string,
    proposals: OpenCompetingProposal[],
    nonBkFieldNames: string[],
  ): Promise<CompetingProposalIndex> {
    const index: CompetingProposalIndex = new Map();
    if (proposals.length === 0) return index;

    const nonBkFieldSet = new Set(nonBkFieldNames);

    for (const proposal of proposals) {
      if (proposal.sourceType !== 'MANUAL') continue;
      for (const item of proposal.items) {
        const entry = getOrCreateCompeting(index, item.businessKeyHash);
        if (item.changeType === ChangeItemType.DELETE) {
          entry.hasDelete = true;
        } else {
          entry.hasUpsert = true;
          if (item.fieldName) {
            entry.fields.set(item.fieldName, item.proposedValue);
          } else if (
            item.changeType === ChangeItemType.INSERT &&
            item.proposedValue &&
            typeof item.proposedValue === 'object' &&
            !Array.isArray(item.proposedValue)
          ) {
            for (const [k, v] of Object.entries(item.proposedValue as Record<string, unknown>)) {
              if (nonBkFieldSet.has(k)) {
                entry.fields.set(k, v);
              }
            }
          }
        }
      }
    }

    const importProposals = proposals.filter(
      (p): p is Extract<OpenCompetingProposal, { sourceType: 'IMPORT' }> =>
        p.sourceType === 'IMPORT',
    );
    if (importProposals.length === 0) return index;

    const competingRecIds = Array.from(new Set(importProposals.map((p) => p.reconciliationId)));
    const [competingRecs, resolvedConflicts] = await Promise.all([
      this.database.db
        .select({
          id: reconciliations.id,
          diffParquetS3Key: reconciliations.diffParquetS3Key,
        })
        .from(reconciliations)
        .where(inArray(reconciliations.id, competingRecIds)),
      this.database.db
        .select({
          reconciliationId: reconciliationConflicts.reconciliationId,
          businessKeyHash: reconciliationConflicts.businessKeyHash,
          fieldName: reconciliationConflicts.fieldName,
          resolutionValue: reconciliationConflicts.resolutionValue,
        })
        .from(reconciliationConflicts)
        .where(
          and(
            inArray(reconciliationConflicts.reconciliationId, competingRecIds),
            eq(reconciliationConflicts.status, ReconciliationConflictStatus.RESOLVED),
          ),
        ),
    ]);

    const s3KeyByRecId = new Map<string, string | null>(
      competingRecs.map((r) => [r.id, r.diffParquetS3Key]),
    );

    const resolvedByRecAndBk = new Map<
      string,
      Array<{ fieldName: string; resolutionValue: unknown }>
    >();
    for (const rc of resolvedConflicts) {
      const compositeKey = `${rc.reconciliationId}:${rc.businessKeyHash}`;
      const list = resolvedByRecAndBk.get(compositeKey) ?? [];
      list.push({ fieldName: rc.fieldName, resolutionValue: rc.resolutionValue });
      resolvedByRecAndBk.set(compositeKey, list);
    }

    for (const proposal of importProposals) {
      const diffKey = s3KeyByRecId.get(proposal.reconciliationId);
      if (!diffKey) continue;

      const localCompPath = path.join(jobDir, `competing-rec-${proposal.reconciliationId}.parquet`);
      await this.s3Service.downloadToFile(diffKey, localCompPath);
      const compRows = await readParquetRows(conn, localCompPath);

      const decisionByBk = new Map<string, DeleteCandidateDecision>(
        proposal.deleteDecisions.map((d) => [d.businessKeyHash, d.decision]),
      );

      for (const row of compRows) {
        const bkHash = String(row.business_key_hash ?? '');
        const classification = String(row.classification ?? '');
        if (!bkHash || classification === ReconciliationClassification.UNCHANGED) continue;

        const entry = getOrCreateCompeting(index, bkHash);

        if (classification === ReconciliationClassification.DELETE_CANDIDATE) {
          const decision = decisionByBk.get(bkHash) ?? proposal.bulkDeleteCandidateAction;
          if (decision === DeleteCandidateDecision.CONFIRM_DELETE) {
            entry.hasDelete = true;
          }
        } else {
          const newValues = parseJsonValue(row.new_values);
          const changedFields = parseJsonValue(row.changed_fields);
          if (newValues && typeof newValues === 'object' && !Array.isArray(newValues)) {
            const recordObj = newValues as Record<string, unknown>;
            entry.hasUpsert = true;
            const fieldsToApply =
              classification === ReconciliationClassification.INSERT
                ? nonBkFieldNames
                : Array.isArray(changedFields)
                  ? changedFields.map(String)
                  : [];
            for (const fieldName of fieldsToApply) {
              if (fieldName in recordObj) {
                entry.fields.set(fieldName, recordObj[fieldName]);
              }
            }
          }
        }

        const resolvedList = resolvedByRecAndBk.get(`${proposal.reconciliationId}:${bkHash}`);
        if (resolvedList) {
          for (const res of resolvedList) {
            if (res.fieldName === '__record__') {
              if (res.resolutionValue === 'DELETE' || res.resolutionValue === 'CONFIRM_DELETE') {
                entry.hasDelete = true;
              } else if (
                res.resolutionValue &&
                typeof res.resolutionValue === 'object' &&
                !Array.isArray(res.resolutionValue)
              ) {
                entry.hasUpsert = true;
                for (const [k, v] of Object.entries(
                  res.resolutionValue as Record<string, unknown>,
                )) {
                  entry.fields.set(k, v);
                }
              }
            } else {
              entry.hasUpsert = true;
              entry.fields.set(res.fieldName, res.resolutionValue);
            }
          }
        }
      }
    }

    return index;
  }

  private async markTerminalFailure(
    reconciliationId: string,
    payload: ReconciliationJobPayload,
    status: ReconciliationStatus,
    action: 'RECONCILIATION_FAILED' | 'RECONCILIATION_SYSTEM_ERROR',
    reason: string,
  ): Promise<void> {
    const completedAt = new Date();
    await this.database.withTransaction(async (tx) => {
      await tx.db
        .update(reconciliations)
        .set({ status, completedAt, updatedAt: completedAt })
        .where(eq(reconciliations.id, reconciliationId));

      await this.auditFacade.recordEvent(
        {
          organizationId: payload.organizationId || null,
          projectId: payload.projectId,
          actorType: AuditActorType.SYSTEM,
          actorId: null,
          systemActorName: SYSTEM_ACTOR_NAME,
          action,
          resourceType: 'reconciliation',
          resourceId: reconciliationId,
          afterValue: { status },
          reason,
          correlationId: payload.correlationId ?? null,
        },
        tx,
      );
    });
  }
}
