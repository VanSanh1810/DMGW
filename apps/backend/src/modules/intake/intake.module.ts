import { Inject, Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { ResourceScopeRegistry } from '../../core/security/permission.guard';
import { AuditModule } from '../audit/audit.module';
import { ConfigModule } from '../config/config.module';
import { DatasetModule } from '../dataset/dataset.module';
import { WorkspaceFacade } from '../workspace/facades/workspace.facade';
import { WorkspaceModule } from '../workspace/workspace.module';
import { IntakeController } from './controllers/intake.controller';
import { IntakeFacade } from './facades/intake.facade';
import { IntakeService } from './services/intake.service';

@Module({
  imports: [
    forwardRef(() => DatasetModule),
    ConfigModule,
    AuditModule,
    forwardRef(() => WorkspaceModule),
  ],
  controllers: [IntakeController],
  providers: [IntakeFacade, IntakeService],
  exports: [IntakeFacade],
})
export class IntakeModule implements OnModuleInit {
  constructor(
    private readonly scopeRegistry: ResourceScopeRegistry,
    private readonly intakeFacade: IntakeFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  onModuleInit(): void {
    this.scopeRegistry.register('dataBatch', async (batchId) => {
      const projectId = await this.intakeFacade.resolveProjectIdForBatch(batchId);
      if (!projectId) return null;
      const project = await this.workspaceFacade.getProjectById(projectId);
      return project ? { projectId: project.id, organizationId: project.organizationId } : null;
    });
  }
}
