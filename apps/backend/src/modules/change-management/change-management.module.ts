import { Module } from '@nestjs/common';
import { ChangeManagementFacade } from './facades/change-management.facade';

@Module({
  providers: [ChangeManagementFacade],
  exports: [ChangeManagementFacade],
})
export class ChangeManagementModule {}
