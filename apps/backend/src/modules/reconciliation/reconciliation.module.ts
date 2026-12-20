import { Module } from '@nestjs/common';
import { ReconciliationFacade } from './facades/reconciliation.facade';

@Module({
  providers: [ReconciliationFacade],
  exports: [ReconciliationFacade],
})
export class ReconciliationModule {}
