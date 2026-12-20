import { Global, Module, forwardRef } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { IamModule } from '../../modules/iam/iam.module';
import { WorkspaceModule } from '../../modules/workspace/workspace.module';
import { getEnv } from '../config/env';
import {
  AntiSelfApprovalPolicy,
  DomainPolicyGuard,
  DraftPublishPolicy,
} from './domain-policy.guard';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PermissionGuard, ResourceScopeRegistry } from './permission.guard';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => ({
        secret: getEnv().JWT_ACCESS_SECRET,
      }),
    }),
    forwardRef(() => IamModule),
    forwardRef(() => WorkspaceModule),
  ],
  providers: [
    ResourceScopeRegistry,
    AntiSelfApprovalPolicy,
    DraftPublishPolicy,
    JwtAuthGuard,
    PermissionGuard,
    DomainPolicyGuard,
    { provide: APP_GUARD, useExisting: JwtAuthGuard },
    { provide: APP_GUARD, useExisting: PermissionGuard },
    { provide: APP_GUARD, useExisting: DomainPolicyGuard },
  ],
  exports: [
    JwtModule,
    ResourceScopeRegistry,
    AntiSelfApprovalPolicy,
    DraftPublishPolicy,
    DomainPolicyGuard,
    PermissionGuard,
    JwtAuthGuard,
  ],
})
export class SecurityModule {}
