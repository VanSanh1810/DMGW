import { Module, forwardRef } from '@nestjs/common';
import { WorkspaceModule } from '../workspace/workspace.module';
import { AuthController } from './controllers/auth.controller';
import { UsersController } from './controllers/users.controller';
import { IamFacade } from './facades/iam.facade';
import { AuthService } from './services/auth.service';
import { UsersService } from './services/users.service';

@Module({
  imports: [forwardRef(() => WorkspaceModule)],
  controllers: [AuthController, UsersController],
  providers: [IamFacade, AuthService, UsersService],
  exports: [IamFacade],
})
export class IamModule {}
