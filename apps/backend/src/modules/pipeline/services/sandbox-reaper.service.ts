import { AuditActorType, TransformationRunStatus } from '@dmgw/shared';
import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import {
  pipelineNodes,
  pipelines,
  transformationRuns,
} from '../../../core/infrastructure/database/schema/pipeline.schema';
import {
  type ManagedSandboxContainerInfo,
  SANDBOX_RUNNER_PORT,
  type SandboxRunnerPort,
} from '../../../core/infrastructure/sandbox/sandbox-runner.port';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';

const SYSTEM_ACTOR_NAME = 'SANDBOX_REAPER';
const FALLBACK_MAX_AGE_SEC = 3600;
const ACTIVE_RUN_STATUSES = new Set<string>([
  TransformationRunStatus.QUEUED,
  TransformationRunStatus.RUNNING,
  TransformationRunStatus.CANCELLING,
]);

function isContainerExpired(container: ManagedSandboxContainerInfo, nowMs: number): boolean {
  if (container.expiresAt) {
    const parsedMs = Date.parse(container.expiresAt);
    if (!Number.isNaN(parsedMs)) {
      return parsedMs < nowMs;
    }
  }
  return (
    container.createdAtEpochSec > 0 && nowMs / 1000 - container.createdAtEpochSec > FALLBACK_MAX_AGE_SEC
  );
}

@Injectable()
export class SandboxReaperService {
  constructor(
    private readonly database: DatabaseService,
    private readonly workspaceFacade: WorkspaceFacade,
    private readonly auditFacade: AuditFacade,
    @Inject(SANDBOX_RUNNER_PORT)
    private readonly sandboxRunner: SandboxRunnerPort,
  ) {}

  async reapExpiredContainers(now = new Date()): Promise<{
    scannedCount: number;
    reapedCount: number;
    markedRunsCount: number;
    reapedContainerIds: string[];
  }> {
    const containers = await this.sandboxRunner.listManagedContainers();
    const nowMs = now.getTime();
    const reapedContainerIds: string[] = [];
    let markedRunsCount = 0;

    for (const container of containers) {
      if (!isContainerExpired(container, nowMs)) {
        continue;
      }

      await this.sandboxRunner.removeContainer(container.id, true);
      reapedContainerIds.push(container.id);

      if (container.executionId && /^\d+$/.test(container.executionId)) {
        const executionId = container.executionId;
        const marked = await this.database.withTransaction(async (tx) => {
          const [run] = await tx.db
            .select()
            .from(transformationRuns)
            .where(eq(transformationRuns.id, executionId))
            .for('update')
            .limit(1);

          if (!run || !ACTIVE_RUN_STATUSES.has(run.status)) {
            return false;
          }

          await tx.db
            .update(transformationRuns)
            .set({
              status: TransformationRunStatus.SYSTEM_ERROR,
              completedAt: now,
              errorSummary: 'Reaped by Sandbox Reaper after container lease expiration',
              updatedAt: now,
            })
            .where(eq(transformationRuns.id, run.id));

          const [projectRow] = await tx.db
            .select({ projectId: pipelines.projectId })
            .from(pipelineNodes)
            .innerJoin(pipelines, eq(pipelineNodes.pipelineId, pipelines.id))
            .where(eq(pipelineNodes.id, run.transformerNodeId))
            .limit(1);

          const projectId = projectRow?.projectId ?? null;
          const project = projectId
            ? await this.workspaceFacade.getProjectById(projectId, tx)
            : null;

          await this.auditFacade.recordEvent(
            {
              organizationId: project?.organizationId ?? null,
              projectId,
              actorType: AuditActorType.SYSTEM,
              actorId: null,
              systemActorName: SYSTEM_ACTOR_NAME,
              action: 'SANDBOX_CONTAINER_REAPED',
              resourceType: 'TRANSFORMATION_RUN',
              resourceId: run.id,
              afterValue: {
                containerId: container.id,
                expiresAt: container.expiresAt,
              },
            },
            tx,
          );

          return true;
        });

        if (marked) {
          markedRunsCount += 1;
        }
      } else {
        await this.auditFacade.recordEvent({
          actorType: AuditActorType.SYSTEM,
          actorId: null,
          systemActorName: SYSTEM_ACTOR_NAME,
          action: 'SANDBOX_CONTAINER_REAPED',
          resourceType: 'SANDBOX_CONTAINER',
          resourceId: container.id,
          afterValue: {
            containerId: container.id,
            expiresAt: container.expiresAt,
          },
        });
      }
    }

    return {
      scannedCount: containers.length,
      reapedCount: reapedContainerIds.length,
      markedRunsCount,
      reapedContainerIds,
    };
  }
}
