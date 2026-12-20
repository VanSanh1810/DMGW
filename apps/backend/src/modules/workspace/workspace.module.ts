import { Module, forwardRef } from '@nestjs/common';
import { DatasetModule } from '../dataset/dataset.module';
import { IamModule } from '../iam/iam.module';
import { PipelineModule } from '../pipeline/pipeline.module';
import { OrganizationsController } from './controllers/organizations.controller';
import { ProjectsController } from './controllers/projects.controller';
import { WorkspaceFacade } from './facades/workspace.facade';
import { WorkspaceService } from './services/workspace.service';

@Module({
  imports: [
    forwardRef(() => IamModule),
    forwardRef(() => DatasetModule),
    forwardRef(() => PipelineModule),
  ],
  controllers: [OrganizationsController, ProjectsController],
  providers: [WorkspaceFacade, WorkspaceService],
  exports: [WorkspaceFacade],
})
export class WorkspaceModule {}
