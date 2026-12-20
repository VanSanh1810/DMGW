import { Inject, Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { ResourceScopeRegistry } from '../../core/security/permission.guard';
import { AuditModule } from '../audit/audit.module';
import { ConfigModule } from '../config/config.module';
import { DatasetModule } from '../dataset/dataset.module';
import { DatasetFacade } from '../dataset/facades/dataset.facade';
import { IamModule } from '../iam/iam.module';
import { IntakeModule } from '../intake/intake.module';
import { ReconciliationModule } from '../reconciliation/reconciliation.module';
import { VersioningModule } from '../versioning/versioning.module';
import { WorkspaceFacade } from '../workspace/facades/workspace.facade';
import { WorkspaceModule } from '../workspace/workspace.module';
import { ChangeRequestsController } from './controllers/change-requests.controller';
import { ChangeSetsController } from './controllers/change-sets.controller';
import { ChangeManagementFacade } from './facades/change-management.facade';
import { ChangeRequestService } from './services/change-request.service';
import { ChangeSetService } from './services/change-set.service';

@Module({
  imports: [
    AuditModule,
    forwardRef(() => ConfigModule),
    forwardRef(() => VersioningModule),
    forwardRef(() => IamModule),
    forwardRef(() => WorkspaceModule),
    forwardRef(() => DatasetModule),
    forwardRef(() => IntakeModule),
    forwardRef(() => ReconciliationModule),
  ],
  controllers: [ChangeRequestsController, ChangeSetsController],
  providers: [ChangeManagementFacade, ChangeRequestService, ChangeSetService],
  exports: [ChangeManagementFacade],
})
export class ChangeManagementModule implements OnModuleInit {
  constructor(
    private readonly scopeRegistry: ResourceScopeRegistry,
    private readonly changeManagementFacade: ChangeManagementFacade,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  onModuleInit(): void {
    const resolveForDataset = async (datasetId: string | null) => {
      if (!datasetId) return null;
      const projectId = await this.datasetFacade.resolveProjectIdForDataset(datasetId);
      if (!projectId) return null;
      const project = await this.workspaceFacade.getProjectById(projectId);
      return project ? { projectId: project.id, organizationId: project.organizationId } : null;
    };

    this.scopeRegistry.register('changeRequest', async (crId) =>
      resolveForDataset(await this.changeManagementFacade.getDatasetIdForChangeRequest(crId)),
    );
    this.scopeRegistry.register('changeSet', async (csId) =>
      resolveForDataset(await this.changeManagementFacade.getDatasetIdForChangeSet(csId)),
    );
  }
}
