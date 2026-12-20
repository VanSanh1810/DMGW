import { Inject, Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { ResourceScopeRegistry } from '../../core/security/permission.guard';
import { AuditModule } from '../audit/audit.module';
import { ChangeManagementModule } from '../change-management/change-management.module';
import { VersioningModule } from '../versioning/versioning.module';
import { WorkspaceFacade } from '../workspace/facades/workspace.facade';
import { WorkspaceModule } from '../workspace/workspace.module';
import { DataSourcesController } from './controllers/data-sources.controller';
import { DatasetsController } from './controllers/datasets.controller';
import { SchemasController } from './controllers/schemas.controller';
import { DatasetFacade } from './facades/dataset.facade';
import { DatasetsService } from './services/datasets.service';
import { SchemasService } from './services/schemas.service';

@Module({
  imports: [
    forwardRef(() => WorkspaceModule),
    AuditModule,
    forwardRef(() => VersioningModule),
    forwardRef(() => ChangeManagementModule),
  ],
  controllers: [DatasetsController, DataSourcesController, SchemasController],
  providers: [DatasetFacade, DatasetsService, SchemasService],
  exports: [DatasetFacade],
})
export class DatasetModule implements OnModuleInit {
  constructor(
    private readonly scopeRegistry: ResourceScopeRegistry,
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  onModuleInit(): void {
    const resolveWithOrg = async (projectId: string | null) => {
      if (!projectId) return null;
      const project = await this.workspaceFacade.getProjectById(projectId);
      return project ? { projectId: project.id, organizationId: project.organizationId } : null;
    };

    this.scopeRegistry.register('dataset', async (datasetId) =>
      resolveWithOrg(await this.datasetFacade.resolveProjectIdForDataset(datasetId)),
    );
    this.scopeRegistry.register('dataSource', async (dataSourceId) =>
      resolveWithOrg(await this.datasetFacade.resolveProjectIdForDataSource(dataSourceId)),
    );
    this.scopeRegistry.register('schemaVersion', async (schemaVersionId) =>
      resolveWithOrg(await this.datasetFacade.resolveProjectIdForSchemaVersion(schemaVersionId)),
    );
    this.scopeRegistry.register('validationRule', async (ruleId) =>
      resolveWithOrg(await this.datasetFacade.resolveProjectIdForValidationRule(ruleId)),
    );
  }
}
