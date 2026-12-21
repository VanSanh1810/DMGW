import { Inject, Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { ResourceScopeRegistry } from '../../core/security/permission.guard';
import { AuditModule } from '../audit/audit.module';
import { ChangeManagementModule } from '../change-management/change-management.module';
import { ConfigModule } from '../config/config.module';
import { DatasetModule } from '../dataset/dataset.module';
import { IamModule } from '../iam/iam.module';
import { VersioningModule } from '../versioning/versioning.module';
import { WorkspaceFacade } from '../workspace/facades/workspace.facade';
import { WorkspaceModule } from '../workspace/workspace.module';
import { ExecutionLineageController } from './controllers/execution-lineage.controller';
import { PipelineController } from './controllers/pipeline.controller';
import { TransformationDraftController } from './controllers/transformation-draft.controller';
import { TransformationRunController } from './controllers/transformation-run.controller';
import { TransformationController } from './controllers/transformation.controller';
import { PipelineFacade } from './facades/pipeline.facade';
import { ExecutionLineageService } from './services/execution-lineage.service';
import { PipelineGraphService } from './services/pipeline-graph.service';
import { PipelineService } from './services/pipeline.service';
import { TransformationDraftService } from './services/transformation-draft.service';
import { TransformationRunService } from './services/transformation-run.service';

@Module({
  imports: [
    forwardRef(() => WorkspaceModule),
    forwardRef(() => VersioningModule),
    forwardRef(() => DatasetModule),
    forwardRef(() => ChangeManagementModule),
    forwardRef(() => IamModule),
    forwardRef(() => ConfigModule),
    AuditModule,
  ],
  controllers: [
    PipelineController,
    TransformationController,
    TransformationRunController,
    TransformationDraftController,
    ExecutionLineageController,
  ],
  providers: [
    PipelineFacade,
    PipelineService,
    PipelineGraphService,
    TransformationRunService,
    TransformationDraftService,
    ExecutionLineageService,
  ],
  exports: [PipelineFacade],
})
export class PipelineModule implements OnModuleInit {
  constructor(
    private readonly scopeRegistry: ResourceScopeRegistry,
    private readonly pipelineFacade: PipelineFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  onModuleInit(): void {
    const resolveWithOrg = async (projectId: string | null) => {
      if (!projectId) return null;
      const project = await this.workspaceFacade.getProjectById(projectId);
      return project ? { projectId: project.id, organizationId: project.organizationId } : null;
    };

    this.scopeRegistry.register('pipeline', async (pipelineId) =>
      resolveWithOrg(await this.pipelineFacade.resolveProjectIdForPipeline(pipelineId)),
    );
    this.scopeRegistry.register('dataNode', async (nodeId) =>
      resolveWithOrg(await this.pipelineFacade.resolveProjectIdForDataNode(nodeId)),
    );
    this.scopeRegistry.register('transformerNode', async (nodeId) =>
      resolveWithOrg(await this.pipelineFacade.resolveProjectIdForTransformerNode(nodeId)),
    );
    this.scopeRegistry.register('transformationRun', async (runId) =>
      resolveWithOrg(await this.pipelineFacade.resolveProjectIdForTransformationRun(runId)),
    );
    this.scopeRegistry.register('execution', async (executionId) =>
      resolveWithOrg(await this.pipelineFacade.resolveProjectIdForExecution(executionId)),
    );
  }
}
