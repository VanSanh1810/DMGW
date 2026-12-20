import { ErrorCode } from '@dmgw/shared';
import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../common/app-error';
import { type RequestWithContext } from '../common/correlation-id.middleware';
import {
  type DomainPolicyName,
  type DomainPolicyRequirement,
  REQUIRE_DOMAIN_POLICY_KEY,
} from './security.decorators';

export interface DomainPolicyContext {
  actorUserId: string;
  request: RequestWithContext;
  /** Optional explicit payload for programmatic service-layer invocation */
  data?: Record<string, unknown>;
}

export interface DomainPolicy {
  readonly name: DomainPolicyName;
  evaluate(ctx: DomainPolicyContext): Promise<void> | void;
}

/**
 * Layer 2 ABAC Policy: Prevents a Requester from approving their own CR
 * or any Change Set that contains an ACTIVE CR they requested (SRS §3.3, HLD-6B).
 */
@Injectable()
export class AntiSelfApprovalPolicy implements DomainPolicy {
  readonly name: DomainPolicyName = 'ANTI_SELF_APPROVAL';

  evaluate(ctx: DomainPolicyContext): void {
    const requesterIds = (ctx.data?.requesterIds as string[] | undefined) ?? [];
    const singleRequesterId = ctx.data?.requesterId as string | undefined;
    const allRequesters = singleRequesterId ? [...requesterIds, singleRequesterId] : requesterIds;

    if (allRequesters.includes(ctx.actorUserId)) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        ErrorCode.SELF_APPROVAL_FORBIDDEN,
        'Requester is forbidden from approving their own Change Request or a Change Set containing it.',
      );
    }
  }
}

/**
 * Layer 2 ABAC Policy: Controls Transformation Draft publication.
 * In MVP, self-publish is permitted for any actor holding `transform:publish` (SRS §3.3, HLD-6B).
 * Designed as an authorization boundary to enable multi-level approval post-MVP without refactoring controllers.
 */
@Injectable()
export class DraftPublishPolicy implements DomainPolicy {
  readonly name: DomainPolicyName = 'DRAFT_PUBLISH';

  evaluate(_ctx: DomainPolicyContext): void {
    // MVP rule (SRS §3.3): self-publish allowed once Layer 1 PermissionGuard verifies `transform:publish`.
  }
}

@Injectable()
export class DomainPolicyGuard implements CanActivate {
  private readonly policies = new Map<DomainPolicyName, DomainPolicy>();

  constructor(
    private readonly reflector: Reflector,
    antiSelfApprovalPolicy: AntiSelfApprovalPolicy,
    draftPublishPolicy: DraftPublishPolicy,
  ) {
    this.register(antiSelfApprovalPolicy);
    this.register(draftPublishPolicy);
  }

  register(policy: DomainPolicy): void {
    this.policies.set(policy.name, policy);
  }

  async enforce(name: DomainPolicyName, ctx: DomainPolicyContext): Promise<void> {
    const policy = this.policies.get(name);
    if (!policy) {
      throw new Error(`Unknown DomainPolicy: ${name}`);
    }
    await policy.evaluate(ctx);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const reqMeta = this.reflector.getAllAndOverride<DomainPolicyRequirement>(
      REQUIRE_DOMAIN_POLICY_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!reqMeta) {
      return true;
    }

    const req = context.switchToHttp().getRequest<RequestWithContext>();
    if (!req.actor?.userId) {
      throw new AppError(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'Authentication required');
    }

    await this.enforce(reqMeta.policy, {
      actorUserId: req.actor.userId,
      request: req,
    });
    return true;
  }
}
