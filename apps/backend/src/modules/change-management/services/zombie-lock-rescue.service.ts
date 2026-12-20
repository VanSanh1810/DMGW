import { AuditActorType, ChangeRequestStatus, ChangeSetStatus } from '@dmgw/shared';
import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  changeRequests,
  changeSets,
} from '../../../core/infrastructure/database/schema/change-management.schema';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';

const SYSTEM_ACTOR_NAME = 'ZOMBIE_LOCK_RESCUE';
const RESCUE_REASON = 'Commit lock expired after lease timeout';

@Injectable()
export class ZombieLockRescueService {
  constructor(
    private readonly database: DatabaseService,
    private readonly datasetFacade: DatasetFacade,
    private readonly workspaceFacade: WorkspaceFacade,
    private readonly auditFacade: AuditFacade,
  ) {}

  async rescueExpiredLocks(
    now = new Date(),
  ): Promise<{ rescuedCount: number; rescuedDatasetIds: string[] }> {
    const expiredIds = await this.datasetFacade.findExpiredLockedDatasetIds(now);
    const rescuedDatasetIds: string[] = [];

    for (const datasetId of expiredIds) {
      const rescued = await this.database.withTransaction(async (tx) => {
        const [locked] = await this.database.lockDatasetsForUpdate([datasetId], tx);
        if (
          !locked ||
          locked.pendingCommitId === null ||
          locked.lockExpiresAt === null ||
          locked.lockExpiresAt >= now
        ) {
          return false;
        }

        const commitId = locked.pendingCommitId;
        const projectId = await this.datasetFacade.resolveProjectIdForDataset(datasetId, tx);
        const project = projectId
          ? await this.workspaceFacade.getProjectById(projectId, tx)
          : null;
        const organizationId = project?.organizationId ?? null;

        const [applyingCss, applyingCrs] = await Promise.all([
          tx.db
            .select({ id: changeSets.id })
            .from(changeSets)
            .where(
              and(
                eq(changeSets.datasetId, datasetId),
                eq(changeSets.status, ChangeSetStatus.APPLYING),
              ),
            )
            .limit(1),
          tx.db
            .select({ id: changeRequests.id })
            .from(changeRequests)
            .where(
              and(
                eq(changeRequests.datasetId, datasetId),
                eq(changeRequests.status, ChangeRequestStatus.APPLYING),
              ),
            )
            .limit(1),
        ]);

        const applyingCs = applyingCss[0];
        const applyingCr = applyingCrs[0];
        const updatedAt = new Date();

        await this.datasetFacade.releaseCommitLock({ datasetId, commitId }, tx);

        if (applyingCs) {
          await tx.db
            .update(changeSets)
            .set({ status: ChangeSetStatus.READY_FOR_APPROVAL, updatedAt })
            .where(eq(changeSets.id, applyingCs.id));

          await this.auditFacade.recordEvent(
            {
              organizationId,
              projectId,
              actorType: AuditActorType.SYSTEM,
              actorId: null,
              systemActorName: SYSTEM_ACTOR_NAME,
              action: 'CS_APPLY_ROLLBACK',
              resourceType: 'change_set',
              resourceId: applyingCs.id,
              beforeValue: { status: ChangeSetStatus.APPLYING, pendingCommitId: commitId },
              afterValue: { status: ChangeSetStatus.READY_FOR_APPROVAL, pendingCommitId: null },
              reason: RESCUE_REASON,
            },
            tx,
          );
        } else if (applyingCr) {
          await tx.db
            .update(changeRequests)
            .set({ status: ChangeRequestStatus.SUBMITTED, updatedAt })
            .where(eq(changeRequests.id, applyingCr.id));

          await this.auditFacade.recordEvent(
            {
              organizationId,
              projectId,
              actorType: AuditActorType.SYSTEM,
              actorId: null,
              systemActorName: SYSTEM_ACTOR_NAME,
              action: 'CR_APPLY_ROLLBACK',
              resourceType: 'change_request',
              resourceId: applyingCr.id,
              beforeValue: { status: ChangeRequestStatus.APPLYING, pendingCommitId: commitId },
              afterValue: { status: ChangeRequestStatus.SUBMITTED, pendingCommitId: null },
              reason: RESCUE_REASON,
            },
            tx,
          );
        } else {
          await this.auditFacade.recordEvent(
            {
              organizationId,
              projectId,
              actorType: AuditActorType.SYSTEM,
              actorId: null,
              systemActorName: SYSTEM_ACTOR_NAME,
              action: 'DATASET_LOCK_RESCUED',
              resourceType: 'dataset',
              resourceId: datasetId,
              beforeValue: { pendingCommitId: commitId },
              afterValue: { pendingCommitId: null },
              reason: RESCUE_REASON,
            },
            tx,
          );
        }

        return true;
      });

      if (rescued) {
        rescuedDatasetIds.push(datasetId);
      }
    }

    return {
      rescuedCount: rescuedDatasetIds.length,
      rescuedDatasetIds,
    };
  }
}
