import { DatasetVersionStatus, ErrorCode } from '@dmgw/shared';
import { AppError } from '../common/app-error';
import { type RequestWithContext } from '../common/correlation-id.middleware';
import { hashRequestPayload } from '../infrastructure/idempotency/idempotency.module';
import { VersioningFacade } from '../../modules/versioning/facades/versioning.facade';
import { AntiSelfApprovalPolicy, DraftPublishPolicy } from './domain-policy.guard';

describe('Domain Policies, SM-3C Guard & Idempotency Hash', () => {
  it('AntiSelfApprovalPolicy blocks self-approval with 403 SELF_APPROVAL_FORBIDDEN', () => {
    const policy = new AntiSelfApprovalPolicy();
    const dummyReq = {} as RequestWithContext;

    expect(() =>
      policy.evaluate({
        actorUserId: '42',
        request: dummyReq,
        data: { requesterId: '42' },
      }),
    ).toThrow(AppError);

    try {
      policy.evaluate({
        actorUserId: '42',
        request: dummyReq,
        data: { requesterIds: ['10', '42'] },
      });
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ErrorCode.SELF_APPROVAL_FORBIDDEN);
    }

    expect(() =>
      policy.evaluate({
        actorUserId: '99',
        request: dummyReq,
        data: { requesterIds: ['10', '42'] },
      }),
    ).not.toThrow();
  });

  it('DraftPublishPolicy allows MVP self-publish', () => {
    const policy = new DraftPublishPolicy();
    expect(() =>
      policy.evaluate({ actorUserId: '42', request: {} as RequestWithContext }),
    ).not.toThrow();
  });

  it('VersioningFacade enforces SM-3C guard against DRAFT and VALIDATING', () => {
    const facade = new VersioningFacade({} as never);
    expect(() => facade.assertMvpDatasetVersionStatus(DatasetVersionStatus.DRAFT)).toThrow(AppError);
    expect(() => facade.assertMvpDatasetVersionStatus(DatasetVersionStatus.VALIDATING)).toThrow(
      AppError,
    );
    expect(() => facade.assertMvpDatasetVersionStatus(DatasetVersionStatus.PUBLISHED)).not.toThrow();
    expect(() =>
      facade.assertMvpDatasetVersionStatus(DatasetVersionStatus.SUPERSEDED),
    ).not.toThrow();
  });

  it('hashRequestPayload canonicalizes nested JSON key order deterministically', () => {
    const h1 = hashRequestPayload({ b: 2, a: { y: 1, x: [3, 4] } });
    const h2 = hashRequestPayload({ a: { x: [3, 4], y: 1 }, b: 2 });
    const h3 = hashRequestPayload({ a: { x: [3, 5], y: 1 }, b: 2 });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});
