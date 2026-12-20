import { Module } from '@nestjs/common';
import { DockerSandboxRunner } from './docker-sandbox.runner';
import { SANDBOX_RUNNER_PORT } from './sandbox-runner.port';

@Module({
  providers: [
    DockerSandboxRunner,
    {
      provide: SANDBOX_RUNNER_PORT,
      useExisting: DockerSandboxRunner,
    },
  ],
  exports: [DockerSandboxRunner, SANDBOX_RUNNER_PORT],
})
export class SandboxModule {}
