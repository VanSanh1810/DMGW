import {
  ArtifactCleanupReason,
  AuditActorType,
  type RetentionCleanupSummaryDto,
  type RetentionProjectResultDto,
  SystemConfigKey,
} from '@dmgw/shared';
import { Injectable } from '@nestjs/common';
import { JsonLoggerService } from '../core/common/json-logger.service';
import { DatabaseService } from '../core/infrastructure/database/database.service';
import { ArtifactCleanupService } from '../core/infrastructure/s3/artifact-cleanup.service';
import { AuditFacade } from '../modules/audit/facades/audit.facade';
import { ConfigFacade } from '../modules/config/facades/config.facade';
import { DatasetFacade } from '../modules/dataset/facades/dataset.facade';
import { IntakeFacade } from '../modules/intake/facades/intake.facade';
import { PipelineFacade } from '../modules/pipeline/facades/pipeline.facade';
import { WorkspaceFacade } from '../modules/workspace/facades/workspace.facade';

const DEFAULT_RETENTION_DAYS = 90;
const MS_PER_DAY = 86_400_000;
const SYSTEM_ACTOR_NAME = 'retention-worker';

@Injectable()
export class RetentionCleanupService {
  constructor(
    private readonly database: DatabaseService,
    private readonly workspaceFacade: WorkspaceFacade,
    private readonly configFacade: ConfigFacade,
    private readonly datasetFacade: DatasetFacade,
    private readonly pipelineFacade: PipelineFacade,
    private readonly intakeFacade: IntakeFacade,
    private readonly artifactCleanupService: ArtifactCleanupService,
    private readonly auditFacade: AuditFacade,
    private readonly logger: JsonLoggerService,
  ) {}

  async runRetentionCleanup(now = new Date()): Promise<RetentionCleanupSummaryDto> {
    const projects = await this.workspaceFacade.listAllProjects();

    let processedProjectCount = 0;
    let failedProjectCount = 0;
    let totalDeletedRunLogs = 0;
    let totalQueuedErrorReports = 0;
    const results: RetentionProjectResultDto[] = [];

    for (const project of projects) {
      let retentionDays = DEFAULT_RETENTION_DAYS;
      let cutoffDate = new Date(now.getTime() - retentionDays * MS_PER_DAY);

      try {
        const retentionDaysRaw = await this.configFacade.getEffectiveProjectConfigValue<number>(
          project.id,
          SystemConfigKey.RETENTION_DAYS,
        );
        retentionDays =
          typeof retentionDaysRaw === 'number' &&
          Number.isFinite(retentionDaysRaw) &&
          retentionDaysRaw > 0
            ? retentionDaysRaw
            : DEFAULT_RETENTION_DAYS;
        cutoffDate = new Date(now.getTime() - retentionDays * MS_PER_DAY);

        const { deletedRunLogsCount, queuedErrorReportsCount } =
          await this.database.withTransaction(async (tx) => {
            const deletedLogs = await this.pipelineFacade.deleteExpiredTransformationRunLogs(
              project.id,
              cutoffDate,
              tx,
            );
            const datasetIds = await this.datasetFacade.getDatasetIdsByProject(project.id, tx);
            const expiredS3Keys = await this.intakeFacade.collectAndClearExpiredErrorReports(
              datasetIds,
              cutoffDate,
              tx,
            );

            for (const s3Key of expiredS3Keys) {
              await this.artifactCleanupService.recordPendingCleanup(
                {
                  s3Key,
                  reasonType: ArtifactCleanupReason.RETENTION_EXPIRED,
                },
                tx,
              );
            }

            if (deletedLogs > 0 || expiredS3Keys.length > 0) {
              await this.auditFacade.recordEvent(
                {
                  organizationId: project.organizationId,
                  projectId: project.id,
                  actorType: AuditActorType.SYSTEM,
                  systemActorName: SYSTEM_ACTOR_NAME,
                  action: 'RETENTION_CLEANUP_COMPLETED',
                  resourceType: 'PROJECT',
                  resourceId: project.id,
                  afterValue: {
                    retentionDays,
                    cutoffIso: cutoffDate.toISOString(),
                    deletedRunLogsCount: deletedLogs,
                    queuedErrorReportsCount: expiredS3Keys.length,
                  },
                },
                tx,
              );
            }

            return {
              deletedRunLogsCount: deletedLogs,
              queuedErrorReportsCount: expiredS3Keys.length,
            };
          });

        processedProjectCount += 1;
        totalDeletedRunLogs += deletedRunLogsCount;
        totalQueuedErrorReports += queuedErrorReportsCount;
        results.push({
          projectId: project.id,
          retentionDays,
          cutoffIso: cutoffDate.toISOString(),
          deletedRunLogsCount,
          queuedErrorReportsCount,
          error: null,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          JSON.stringify({
            event: 'RETENTION_CLEANUP_PROJECT_FAILED',
            projectId: project.id,
            message,
          }),
          'RetentionCleanupService',
        );
        failedProjectCount += 1;
        results.push({
          projectId: project.id,
          retentionDays,
          cutoffIso: cutoffDate.toISOString(),
          deletedRunLogsCount: 0,
          queuedErrorReportsCount: 0,
          error: message,
        });
      }
    }

    return {
      executedAt: now.toISOString(),
      processedProjectCount,
      failedProjectCount,
      totalDeletedRunLogs,
      totalQueuedErrorReports,
      projects: results,
    };
  }
}
