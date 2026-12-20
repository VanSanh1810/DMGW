import { Module, forwardRef } from '@nestjs/common';
import { IDEMPOTENCY_TTL_RESOLVER } from '../../core/infrastructure/idempotency/idempotency.module';
import { IamModule } from '../iam/iam.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { ConfigController } from './controllers/config.controller';
import { ConfigFacade } from './facades/config.facade';
import { ConfigService } from './services/config.service';

@Module({
  imports: [forwardRef(() => IamModule), forwardRef(() => WorkspaceModule)],
  controllers: [ConfigController],
  providers: [
    ConfigFacade,
    ConfigService,
    { provide: IDEMPOTENCY_TTL_RESOLVER, useExisting: ConfigFacade },
  ],
  exports: [ConfigFacade, IDEMPOTENCY_TTL_RESOLVER],
})
export class ConfigModule {}
