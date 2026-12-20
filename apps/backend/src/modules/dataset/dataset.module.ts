import { Module } from '@nestjs/common';
import { DatasetFacade } from './facades/dataset.facade';

@Module({
  providers: [DatasetFacade],
  exports: [DatasetFacade],
})
export class DatasetModule {}
