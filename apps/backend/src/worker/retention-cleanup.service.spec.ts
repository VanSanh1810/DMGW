import {
  ArtifactCleanupReason,
  AuditActorType,
  EntityStatus,
  SystemConfigKey,
} from '@dmgw/shared';
import { type JsonLoggerService } from '../core/common/json-logger.service';
import {
  type DatabaseService,
  type TransactionContext,
} from '../core/infrastructure/database/database.service';
import { type ArtifactCleanupService } from '../core/infrastructure/s3/artifact-cleanup.service';
import { type AuditFacade } from '../modules/audit/facades/audit.facade';
import { type ConfigFacade } from '../modules/config/facades/config.facade';
import { type DatasetFacade } from '../modules/dataset/facades/dataset.facade';
import { type IntakeFacade } from '../modules/intake/facades/intake.facade';
import { type PipelineFacade } from '../modules/pipeline/facades/pipeline.facade';
import {
  type WorkspaceFacade,
  type WorkspaceProjectRef,
} from '../modules/workspace/facades/workspace.facade';
import { RetentionCleanupService } from './retention-cleanup.service';

describe('RetentionCleanupService', () => {
  const fixedNow = new Date('2026-06-01T00:00:00.000Z');
  const fakeTx = { db: {} } as TransactionContext;

  const projectA: WorkspaceProjectRef = {
    id: '10',
    organizationId: '1',
    code: 'PRJ_A',
    name: 'Project A',
    status: EntityStatus.ACTIVE,
  };
  const projectB: WorkspaceProjectRef = {
    id: '20',
    organizationId: '1',
    code: 'PRJ_B',
    name: 'Project B',
    status: EntityStatus.ACTIVE,
  };

  let database: { withTransaction: jest.Mock };
  let workspaceFacade: { listAllProjects: jest.Mock };
  let configFacade: { getEffectiveProjectConfigValue: jest.Mock };
  let datasetFacade: { getDatasetIdsByProject: jest.Mock };
  let pipelineFacade: { deleteExpiredTransformationRunLogs: jest.Mock };
  let intakeFacade: { collectAndClearExpiredErrorReports: jest.Mock };
  let artifactCleanupService: { recordPendingCleanup: jest.Mock };
  let auditFacade: { recordEvent: jest.Mock };
  let logger: { warn: jest.Mock; log: jest.Mock };
  let service: RetentionCleanupService;

  beforeEach(() => {
    database = {
      withTransaction: jest.fn(async (fn: (tx: TransactionContext) => Promise<unknown>) =>
        fn(fakeTx),
      ),
    };
    workspaceFacade = { listAllProjects: jest.fn() };
    configFacade = { getEffectiveProjectConfigValue: jest.fn() };
    datasetFacade = { getDatasetIdsByProject: jest.fn() };
    pipelineFacade = { deleteExpiredTransformationRunLogs: jest.fn() };
    intakeFacade = { collectAndClearExpiredErrorReports: jest.fn() };
    artifactCleanupService = { recordPendingCleanup: jest.fn() };
    auditFacade = { recordEvent: jest.fn() };
    logger = { warn: jest.fn(), log: jest.fn() };

    service = new RetentionCleanupService(
      database as unknown as DatabaseService,
      workspaceFacade as unknown as WorkspaceFacade,
      configFacade as unknown as ConfigFacade,
      datasetFacade as unknown as DatasetFacade,
      pipelineFacade as unknown as PipelineFacade,
      intakeFacade as unknown as IntakeFacade,
      artifactCleanupService as unknown as ArtifactCleanupService,
      auditFacade as unknown as AuditFacade,
      logger as unknown as JsonLoggerService,
    );
  });

  it('applies per-project retention override (30d) and defaults to 90d fallback', async () => {
    workspaceFacade.listAllProjects.mockResolvedValue([projectA, projectB]);
    configFacade.getEffectiveProjectConfigValue
      .mockResolvedValueOnce(30) // Project A override
      .mockResolvedValueOnce(undefined); // Project B fallback -> 90d
    pipelineFacade.deleteExpiredTransformationRunLogs
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(0);
    datasetFacade.getDatasetIdsByProject
      .mockResolvedValueOnce(['100'])
      .mockResolvedValueOnce(['200']);
    intakeFacade.collectAndClearExpiredErrorReports
      .mockResolvedValueOnce(['projects/10/err1.csv', 'projects/10/err2.csv'])
      .mockResolvedValueOnce(['projects/20/err3.csv']);

    const summary = await service.runRetentionCleanup(fixedNow);

    expect(configFacade.getEffectiveProjectConfigValue).toHaveBeenCalledWith(
      '10',
      SystemConfigKey.RETENTION_DAYS,
    );
    expect(configFacade.getEffectiveProjectConfigValue).toHaveBeenCalledWith(
      '20',
      SystemConfigKey.RETENTION_DAYS,
    );

    const expectedCutoffA = new Date(fixedNow.getTime() - 30 * 86_400_000);
    const expectedCutoffB = new Date(fixedNow.getTime() - 90 * 86_400_000);

    expect(pipelineFacade.deleteExpiredTransformationRunLogs).toHaveBeenNthCalledWith(
      1,
      '10',
      expectedCutoffA,
      fakeTx,
    );
    expect(pipelineFacade.deleteExpiredTransformationRunLogs).toHaveBeenNthCalledWith(
      2,
      '20',
      expectedCutoffB,
      fakeTx,
    );

    expect(artifactCleanupService.recordPendingCleanup).toHaveBeenCalledTimes(3);
    expect(artifactCleanupService.recordPendingCleanup).toHaveBeenCalledWith(
      { s3Key: 'projects/10/err1.csv', reasonType: ArtifactCleanupReason.RETENTION_EXPIRED },
      fakeTx,
    );
    expect(artifactCleanupService.recordPendingCleanup).toHaveBeenCalledWith(
      { s3Key: 'projects/20/err3.csv', reasonType: ArtifactCleanupReason.RETENTION_EXPIRED },
      fakeTx,
    );

    expect(auditFacade.recordEvent).toHaveBeenCalledTimes(2);
    expect(auditFacade.recordEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        organizationId: '1',
        projectId: '10',
        actorType: AuditActorType.SYSTEM,
        systemActorName: 'retention-worker',
        action: 'RETENTION_CLEANUP_COMPLETED',
        resourceType: 'PROJECT',
        resourceId: '10',
        afterValue: {
          retentionDays: 30,
          cutoffIso: expectedCutoffA.toISOString(),
          deletedRunLogsCount: 5,
          queuedErrorReportsCount: 2,
        },
      }),
      fakeTx,
    );

    expect(summary).toEqual({
      executedAt: fixedNow.toISOString(),
      processedProjectCount: 2,
      failedProjectCount: 0,
      totalDeletedRunLogs: 5,
      totalQueuedErrorReports: 3,
      projects: [
        {
          projectId: '10',
          retentionDays: 30,
          cutoffIso: expectedCutoffA.toISOString(),
          deletedRunLogsCount: 5,
          queuedErrorReportsCount: 2,
          error: null,
        },
        {
          projectId: '20',
          retentionDays: 90,
          cutoffIso: expectedCutoffB.toISOString(),
          deletedRunLogsCount: 0,
          queuedErrorReportsCount: 1,
          error: null,
        },
      ],
    });
  });

  it('isolates per-project failures so subsequent projects still succeed', async () => {
    workspaceFacade.listAllProjects.mockResolvedValue([projectA, projectB]);
    configFacade.getEffectiveProjectConfigValue
      .mockResolvedValueOnce(60)
      .mockResolvedValueOnce(90);
    database.withTransaction
      .mockRejectedValueOnce(new Error('DB timeout on project A'))
      .mockImplementationOnce(async (fn: (tx: TransactionContext) => Promise<unknown>) =>
        fn(fakeTx),
      );
    pipelineFacade.deleteExpiredTransformationRunLogs.mockResolvedValueOnce(4);
    datasetFacade.getDatasetIdsByProject.mockResolvedValueOnce([]);
    intakeFacade.collectAndClearExpiredErrorReports.mockResolvedValueOnce([]);

    const summary = await service.runRetentionCleanup(fixedNow);

    expect(summary.processedProjectCount).toBe(1);
    expect(summary.failedProjectCount).toBe(1);
    expect(summary.totalDeletedRunLogs).toBe(4);
    expect(summary.totalQueuedErrorReports).toBe(0);
    expect(summary.projects[0]?.error).toBe('DB timeout on project A');
    expect(summary.projects[1]?.error).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(auditFacade.recordEvent).toHaveBeenCalledTimes(1);
  });

  it('emits no audit event on idempotent second run with zero expired artifacts', async () => {
    workspaceFacade.listAllProjects.mockResolvedValue([projectA]);
    configFacade.getEffectiveProjectConfigValue.mockResolvedValue(90);
    datasetFacade.getDatasetIdsByProject.mockResolvedValue(['100']);

    // Run 1: cleans 2 logs + 1 error report
    pipelineFacade.deleteExpiredTransformationRunLogs.mockResolvedValueOnce(2);
    intakeFacade.collectAndClearExpiredErrorReports.mockResolvedValueOnce(['projects/10/old.csv']);

    const run1 = await service.runRetentionCleanup(fixedNow);
    expect(run1.totalDeletedRunLogs).toBe(2);
    expect(run1.totalQueuedErrorReports).toBe(1);
    expect(auditFacade.recordEvent).toHaveBeenCalledTimes(1);

    // Run 2 (idempotent): nothing left to clean
    pipelineFacade.deleteExpiredTransformationRunLogs.mockResolvedValueOnce(0);
    intakeFacade.collectAndClearExpiredErrorReports.mockResolvedValueOnce([]);

    const run2 = await service.runRetentionCleanup(fixedNow);
    expect(run2.processedProjectCount).toBe(1);
    expect(run2.failedProjectCount).toBe(0);
    expect(run2.totalDeletedRunLogs).toBe(0);
    expect(run2.totalQueuedErrorReports).toBe(0);
    expect(auditFacade.recordEvent).toHaveBeenCalledTimes(1); // unchanged — no audit on 2nd run
  });
});
