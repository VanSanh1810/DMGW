import { Inject, Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { ResourceScopeRegistry } from '../../core/security/permission.guard';
import { AuditModule } from '../audit/audit.module';
import { ChangeManagementModule } from '../change-management/change-management.module';
import { ConfigModule } from '../config/config.module';
import { DatasetModule } from '../dataset/dataset.module';
import { IntakeModule } from '../intake/intake.module';
import { VersioningModule } from '../versioning/versioning.module';
import { WorkspaceFacade } from '../workspace/facades/workspace.facade';
import { WorkspaceModule } from '../workspace/workspace.module';
import { ReconciliationController } from './controllers/reconciliation.controller';
import { ReconciliationFacade } from './facades/reconciliation.facade';
import { ReconciliationService } from './services/reconciliation.service';

@Module({
  imports: [
    forwardRef(() => DatasetModule),
    IntakeModule,
    forwardRef(() => VersioningModule),
    forwardRef(() => ChangeManagementModule),
    ConfigModule,
    AuditModule,
    forwardRef(() => WorkspaceModule),
  ],
  controllers: [ReconciliationController],
  providers: [ReconciliationFacade, ReconciliationService],
  exports: [ReconciliationFacade],
})
export class ReconciliationModule implements OnModuleInit {
  constructor(
    private readonly scopeRegistry: ResourceScopeRegistry,
    private readonly reconciliationFacade: ReconciliationFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  onModuleInit(): void {
    this.scopeRegistry.register('reconciliation', async (reconciliationId) => {
      const projectId =
        await this.reconciliationFacade.resolveProjectIdForReconciliation(reconciliationId);
      if (!projectId) return null;
      const project = await this.workspaceFacade.getProjectById(projectId);
      return project ? { projectId: project.id, organizationId: project.organizationId } : null;
    });
  }
}
