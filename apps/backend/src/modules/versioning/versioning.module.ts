import { Module } from '@nestjs/common';
import { VersioningFacade } from './facades/versioning.facade';

@Module({
  providers: [VersioningFacade],
  exports: [VersioningFacade],
})
export class VersioningModule {}
