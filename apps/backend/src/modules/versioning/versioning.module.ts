import { Inject, Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { ResourceScopeRegistry } from '../../core/security/permission.guard';
import { ChangeManagementModule } from '../change-management/change-management.module';
import { ConfigModule } from '../config/config.module';
import { DatasetModule } from '../dataset/dataset.module';
import { DatasetFacade } from '../dataset/facades/dataset.facade';
import { IamModule } from '../iam/iam.module';
import { PipelineModule } from '../pipeline/pipeline.module';
import { WorkspaceFacade } from '../workspace/facades/workspace.facade';
import { WorkspaceModule } from '../workspace/workspace.module';
import { ExportController } from './controllers/export.controller';
import { VersioningController } from './controllers/versioning.controller';
import { VersioningFacade } from './facades/versioning.facade';
import { ExportService } from './services/export.service';
import { VersioningService } from './services/versioning.service';

@Module({
  imports: [
    forwardRef(() => DatasetModule),
    forwardRef(() => WorkspaceModule),
    forwardRef(() => IamModule),
    forwardRef(() => ConfigModule),
    forwardRef(() => ChangeManagementModule),
    forwardRef(() => PipelineModule),
  ],
  controllers: [VersioningController, ExportController],
  providers: [VersioningFacade, VersioningService, ExportService],
  exports: [VersioningFacade],
})
export class VersioningModule implements OnModuleInit {
  constructor(
    private readonly scopeRegistry: ResourceScopeRegistry,
    private readonly versioningFacade: VersioningFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  onModuleInit(): void {
    this.scopeRegistry.register('datasetVersion', async (versionId) => {
      const datasetId = await this.versioningFacade.resolveDatasetIdForVersion(versionId);
      if (!datasetId) return null;
      const projectId = await this.datasetFacade.resolveProjectIdForDataset(datasetId);
      if (!projectId) return null;
      const project = await this.workspaceFacade.getProjectById(projectId);
      return project ? { projectId: project.id, organizationId: project.organizationId } : null;
    });

    this.scopeRegistry.register('delivery', async (deliveryId) => {
      const datasetId = await this.versioningFacade.resolveDatasetIdForDelivery(deliveryId);
      if (!datasetId) return null;
      const projectId = await this.datasetFacade.resolveProjectIdForDataset(datasetId);
      if (!projectId) return null;
      const project = await this.workspaceFacade.getProjectById(projectId);
      return project ? { projectId: project.id, organizationId: project.organizationId } : null;
    });
  }
}
