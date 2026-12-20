import { Global, Module, forwardRef } from '@nestjs/common';
import { ConfigModule } from '../config/config.module';
import { IamModule } from '../iam/iam.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { AuditController } from './controllers/audit.controller';
import { AuditFacade } from './facades/audit.facade';

@Global()
@Module({
  imports: [
    forwardRef(() => ConfigModule),
    forwardRef(() => IamModule),
    forwardRef(() => WorkspaceModule),
  ],
  controllers: [AuditController],
  providers: [AuditFacade],
  exports: [AuditFacade],
})
export class AuditModule {}
