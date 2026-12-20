import { Module } from '@nestjs/common';
import { PipelineFacade } from './facades/pipeline.facade';

@Module({
  providers: [PipelineFacade],
  exports: [PipelineFacade],
})
export class PipelineModule {}
