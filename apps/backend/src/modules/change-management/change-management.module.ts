import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ChangeManagementFacade } from './facades/change-management.facade';

@Module({
  imports: [AuditModule],
  providers: [ChangeManagementFacade],
  exports: [ChangeManagementFacade],
})
export class ChangeManagementModule {}
