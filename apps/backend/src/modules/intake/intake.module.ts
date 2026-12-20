import { Module } from '@nestjs/common';
import { IntakeFacade } from './facades/intake.facade';

@Module({
  providers: [IntakeFacade],
  exports: [IntakeFacade],
})
export class IntakeModule {}
