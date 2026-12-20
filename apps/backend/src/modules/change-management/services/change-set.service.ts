import { randomUUID } from 'crypto';
import { type Readable } from 'stream';
import {
  type ApprovalDecision,
  type ApprovalDto,
  ApprovalTargetType,
  AuditActorType,
  CS_APPLY_JOB,
  CS_VALIDATE_JOB,
  type ChangeRequestSourceType,
  ChangeRequestStatus,
  type ChangeSetApproveAcceptedDto,
  type ChangeSetDto,
  type ChangeSetMemberDto,
  ChangeSetMemberStatus,
  ChangeSetStatus,
  type ChangeSetValidateAcceptedDto,
  type CsApplyJobPayload,
  type CsValidateJobPayload,
  DatasetStatus,
  ErrorCode,
  type MissingEligibleChangeRequestDto,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { type SQL, and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  approvals,
  changeRequests,
  changeSetMembers,
  changeSets,
} from '../../../core/infrastructure/database/schema/change-management.schema';
import { IdempotencyService } from '../../../core/infrastructure/idempotency/idempotency.module';
import { QueueProducerService } from '../../../core/infrastructure/queue/queue.module';
import { S3Service } from '../../../core/infrastructure/s3/s3.module';
import { DomainPolicyGuard } from '../../../core/security/domain-policy.guard';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { DatasetFacade } from '../../dataset/facades/dataset.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import { IntakeFacade } from '../../intake/facades/intake.facade';
import { VersioningFacade } from '../../versioning/facades/versioning.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import { ChangeRequestService } from './change-request.service';

const COMMIT_LOCK_LEASE_MS = 120_000;

const MUTABLE_CS_STATUSES: ReadonlySet<string> = new Set([
  ChangeSetStatus.DRAFT,
  ChangeSetStatus.PENDING,
  ChangeSetStatus.READY_FOR_APPROVAL,
]);

const REJECTABLE_CS_STATUSES: ReadonlySet<string> = new Set([
  ChangeSetStatus.DRAFT,
  ChangeSetStatus.PENDING,
  ChangeSetStatus.VALIDATING,
  ChangeSetStatus.READY_FOR_APPROVAL,
]);

@Injectable()
export class ChangeSetService {
  constructor(
    private readonly database: DatabaseService,
    private readonly s3Service: S3Service,
    private readonly idempotencyService: IdempotencyService,
    private readonly queueProducer: QueueProducerService,
    private readonly domainPolicyGuard: DomainPolicyGuard,
    private readonly auditFacade: AuditFacade,
    @Inject(forwardRef(() => IamFacade))
    private readonly iamFacade: IamFacade,
    private readonly versioningFacade: VersioningFacade,
    private readonly changeRequestService: ChangeRequestService,
    @Inject(forwardRef(() => DatasetFacade))
    private readonly datasetFacade: DatasetFacade,
    @Inject(forwardRef(() => IntakeFacade))
    private readonly intakeFacade: IntakeFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  async list(query: {
    datasetId: string;
    baseDatasetVersionId?: string;
    status?: ChangeSetStatus;
    page: number;
    limit: number;
  }): Promise<{ items: ChangeSetDto[]; total: number }> {
    const conditions: SQL[] = [eq(changeSets.datasetId, query.datasetId)];
    if (query.baseDatasetVersionId === 'null') {
      conditions.push(isNull(changeSets.baseDatasetVersionId));
    } else if (query.baseDatasetVersionId !== undefined) {
      conditions.push(eq(changeSets.baseDatasetVersionId, query.baseDatasetVersionId));
    }
    if (query.status) {
      conditions.push(eq(changeSets.status, query.status));
    }

    const where = and(...conditions)!;
    const offset = (query.page - 1) * query.limit;

    const [countRows, rows] = await Promise.all([
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(changeSets)
        .where(where),
      this.database.db
        .select()
        .from(changeSets)
        .where(where)
        .orderBy(desc(changeSets.createdAt), desc(changeSets.id))
        .limit(query.limit)
        .offset(offset),
    ]);

    const items = await this.hydrateChangeSetDtos(rows);
    return { items, total: countRows[0]?.count ?? 0 };
  }

  async create(params: {
    datasetId: string;
    baseDatasetVersionId?: string | null;
    changeRequestIds?: string[];
    bundleAllEligible?: boolean;
    actorId: string;
    correlationId?: string;
  }): Promise<ChangeSetDto> {
    const createdId = await this.database.withTransaction(async (tx) => {
      const [locked] = await this.database.lockDatasetsForUpdate([params.datasetId], tx);
      if (!locked) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
      }

      const dataset = await this.datasetFacade.getDatasetById(params.datasetId, tx);
      if (!dataset) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
      }
      if (dataset.status !== DatasetStatus.ACTIVE) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Change sets can only be created on ACTIVE datasets.',
        );
      }
      if (!locked.activeSchemaVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.SCHEMA_MISMATCH,
          'Dataset has no ACTIVE schema version.',
        );
      }

      const baseVersionId =
        params.baseDatasetVersionId !== undefined
          ? params.baseDatasetVersionId
          : locked.currentVersionId;

      if (baseVersionId !== locked.currentVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.STALE_BASE_VERSION,
          'Specified baseDatasetVersionId does not match the dataset current published version.',
        );
      }

      let selectedCrRows: Array<typeof changeRequests.$inferSelect>;
      if (params.bundleAllEligible === true) {
        selectedCrRows = await tx.db
          .select()
          .from(changeRequests)
          .where(
            and(
              eq(changeRequests.datasetId, params.datasetId),
              baseVersionId === null
                ? isNull(changeRequests.baseDatasetVersionId)
                : eq(changeRequests.baseDatasetVersionId, baseVersionId),
              eq(changeRequests.schemaVersionId, locked.activeSchemaVersionId),
              eq(changeRequests.status, ChangeRequestStatus.SUBMITTED),
            ),
          )
          .orderBy(asc(changeRequests.createdAt), asc(changeRequests.id));
      } else {
        const uniqueIds = Array.from(new Set(params.changeRequestIds ?? []));
        if (uniqueIds.length === 0) {
          throw new AppError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            ErrorCode.EMPTY_CHANGE_REQUEST,
            'At least one SUBMITTED change request is required to create a change set.',
          );
        }
        selectedCrRows = await this.loadAndValidateEligibleCrs(
          {
            changeRequestIds: uniqueIds,
            datasetId: params.datasetId,
            baseDatasetVersionId: baseVersionId,
            schemaVersionId: locked.activeSchemaVersionId,
          },
          tx,
        );
      }

      if (selectedCrRows.length === 0) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.EMPTY_CHANGE_REQUEST,
          'No eligible SUBMITTED change requests found for this change set.',
        );
      }

      const now = new Date();
      const [insertedCs] = await tx.db
        .insert(changeSets)
        .values({
          datasetId: params.datasetId,
          baseDatasetVersionId: baseVersionId,
          schemaVersionId: locked.activeSchemaVersionId,
          status: ChangeSetStatus.DRAFT,
          createdBy: params.actorId,
        })
        .returning();

      if (!insertedCs) {
        throw new AppError(
          HttpStatus.INTERNAL_SERVER_ERROR,
          ErrorCode.INTERNAL_SERVER_ERROR,
          'Failed to create change set.',
        );
      }

      const crIds = selectedCrRows.map((c) => c.id);
      await tx.db.insert(changeSetMembers).values(
        crIds.map((crId) => ({
          changeSetId: insertedCs.id,
          changeRequestId: crId,
          membershipStatus: ChangeSetMemberStatus.ACTIVE,
          addedBy: params.actorId,
          addedAt: now,
        })),
      );

      await tx.db
        .update(changeRequests)
        .set({ status: ChangeRequestStatus.IN_CHANGE_SET, updatedAt: now })
        .where(inArray(changeRequests.id, crIds));

      const scope = await this.resolveDatasetScope(params.datasetId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CS_CREATED',
          resourceType: 'change_set',
          resourceId: insertedCs.id,
          afterValue: {
            datasetId: params.datasetId,
            baseDatasetVersionId: baseVersionId,
            schemaVersionId: locked.activeSchemaVersionId,
            status: ChangeSetStatus.DRAFT,
            changeRequestIds: crIds,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return insertedCs.id;
    });

    return this.getById(createdId);
  }

  async getById(csId: string, tx?: TransactionContext): Promise<ChangeSetDto> {
    const row = await this.getRawByIdOrThrow(csId, tx);
    const [dto] = await this.hydrateChangeSetDtos([row], { includeDetails: true }, tx);
    return dto!;
  }

  async listMembers(csId: string): Promise<ChangeSetMemberDto[]> {
    await this.getRawByIdOrThrow(csId);
    const rows = await this.database.db
      .select()
      .from(changeSetMembers)
      .where(eq(changeSetMembers.changeSetId, csId))
      .orderBy(asc(changeSetMembers.addedAt), asc(changeSetMembers.id));
    return this.hydrateMemberDtos(rows);
  }

  async addMembers(params: {
    csId: string;
    changeRequestIds: string[];
    actorId: string;
    correlationId?: string;
  }): Promise<ChangeSetDto> {
    const initial = await this.getRawByIdOrThrow(params.csId);
    const uniqueIds = Array.from(new Set(params.changeRequestIds));

    await this.database.withTransaction(async (tx) => {
      await this.database.lockDatasetsForUpdate([initial.datasetId], tx);
      const cs = await this.getRawByIdOrThrow(params.csId, tx);

      if (!MUTABLE_CS_STATUSES.has(cs.status)) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Members can only be added while Change Set is in DRAFT, PENDING, or READY_FOR_APPROVAL status.',
        );
      }

      const eligibleCrs = await this.loadAndValidateEligibleCrs(
        {
          changeRequestIds: uniqueIds,
          datasetId: cs.datasetId,
          baseDatasetVersionId: cs.baseDatasetVersionId,
          schemaVersionId: cs.schemaVersionId,
        },
        tx,
      );

      const now = new Date();
      const crIds = eligibleCrs.map((c) => c.id);

      await tx.db.insert(changeSetMembers).values(
        crIds.map((crId) => ({
          changeSetId: cs.id,
          changeRequestId: crId,
          membershipStatus: ChangeSetMemberStatus.ACTIVE,
          addedBy: params.actorId,
          addedAt: now,
        })),
      );

      await tx.db
        .update(changeRequests)
        .set({ status: ChangeRequestStatus.IN_CHANGE_SET, updatedAt: now })
        .where(inArray(changeRequests.id, crIds));

      const nextStatus =
        cs.status === ChangeSetStatus.READY_FOR_APPROVAL
          ? ChangeSetStatus.PENDING
          : (cs.status as ChangeSetStatus);

      await tx.db
        .update(changeSets)
        .set({ status: nextStatus, updatedAt: now })
        .where(eq(changeSets.id, cs.id));

      const scope = await this.resolveDatasetScope(cs.datasetId, tx);
      for (const crId of crIds) {
        await this.auditFacade.recordEvent(
          {
            organizationId: scope.organizationId,
            projectId: scope.projectId,
            actorType: AuditActorType.USER,
            actorId: params.actorId,
            action: 'CS_MEMBER_ADDED',
            resourceType: 'change_set',
            resourceId: cs.id,
            beforeValue: { status: cs.status },
            afterValue: { changeRequestId: crId, status: nextStatus },
            correlationId: params.correlationId ?? null,
          },
          tx,
        );
      }
    });

    return this.getById(params.csId);
  }

  async removeMember(params: {
    csId: string;
    crId: string;
    actorId: string;
    correlationId?: string;
  }): Promise<ChangeSetDto> {
    const initial = await this.getRawByIdOrThrow(params.csId);

    await this.database.withTransaction(async (tx) => {
      await this.database.lockDatasetsForUpdate([initial.datasetId], tx);
      const cs = await this.getRawByIdOrThrow(params.csId, tx);

      if (!MUTABLE_CS_STATUSES.has(cs.status)) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Members can only be removed while Change Set is in DRAFT, PENDING, or READY_FOR_APPROVAL status.',
        );
      }

      const [activeMember] = await tx.db
        .select()
        .from(changeSetMembers)
        .where(
          and(
            eq(changeSetMembers.changeSetId, cs.id),
            eq(changeSetMembers.changeRequestId, params.crId),
            eq(changeSetMembers.membershipStatus, ChangeSetMemberStatus.ACTIVE),
          ),
        )
        .limit(1);

      if (!activeMember) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Active change set member not found.',
        );
      }

      const now = new Date();
      await tx.db
        .update(changeSetMembers)
        .set({
          membershipStatus: ChangeSetMemberStatus.REMOVED,
          removedBy: params.actorId,
          removedAt: now,
        })
        .where(eq(changeSetMembers.id, activeMember.id));

      await tx.db
        .update(changeRequests)
        .set({ status: ChangeRequestStatus.SUBMITTED, updatedAt: now })
        .where(eq(changeRequests.id, params.crId));

      const nextStatus =
        cs.status === ChangeSetStatus.READY_FOR_APPROVAL
          ? ChangeSetStatus.PENDING
          : (cs.status as ChangeSetStatus);

      await tx.db
        .update(changeSets)
        .set({ status: nextStatus, updatedAt: now })
        .where(eq(changeSets.id, cs.id));

      const scope = await this.resolveDatasetScope(cs.datasetId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CS_MEMBER_REMOVED',
          resourceType: 'change_set',
          resourceId: cs.id,
          beforeValue: { status: cs.status, changeRequestId: params.crId },
          afterValue: { status: nextStatus, changeRequestId: params.crId },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );
    });

    return this.getById(params.csId);
  }

  async validate(params: {
    csId: string;
    actorId: string;
    correlationId?: string;
  }): Promise<ChangeSetValidateAcceptedDto> {
    const initial = await this.getRawByIdOrThrow(params.csId);

    const { acceptedDto, jobId, jobPayload } = await this.database.withTransaction(async (tx) => {
      const [locked] = await this.database.lockDatasetsForUpdate([initial.datasetId], tx);
      if (!locked) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
      }

      const cs = await this.getRawByIdOrThrow(params.csId, tx);
      if (!MUTABLE_CS_STATUSES.has(cs.status)) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Change Set can only be validated from DRAFT, PENDING, or READY_FOR_APPROVAL status.',
        );
      }
      if (locked.pendingCommitId !== null) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DATASET_LOCKED,
          'Dataset currently has a commit in progress.',
        );
      }
      if (locked.currentVersionId !== cs.baseDatasetVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.STALE_BASE_VERSION,
          'Change Set base dataset version is stale.',
        );
      }
      if (locked.activeSchemaVersionId !== cs.schemaVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.SCHEMA_MISMATCH,
          'Change Set schema version does not match the dataset active schema.',
        );
      }

      const activeCountRows = await tx.db
        .select({ count: sql<number>`count(*)::int` })
        .from(changeSetMembers)
        .where(
          and(
            eq(changeSetMembers.changeSetId, cs.id),
            eq(changeSetMembers.membershipStatus, ChangeSetMemberStatus.ACTIVE),
          ),
        );
      if ((activeCountRows[0]?.count ?? 0) < 1) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.EMPTY_CHANGE_REQUEST,
          'Change Set must have at least one ACTIVE member before validation.',
        );
      }

      const validationRun = await this.intakeFacade.createChangeSetValidationRun(
        {
          datasetId: cs.datasetId,
          schemaVersionId: cs.schemaVersionId,
          changeSetId: cs.id,
        },
        tx,
      );

      const now = new Date();
      const [updatedCs] = await tx.db
        .update(changeSets)
        .set({
          status: ChangeSetStatus.VALIDATING,
          latestValidationRunId: validationRun.id,
          updatedAt: now,
        })
        .where(eq(changeSets.id, cs.id))
        .returning();

      const scope = await this.resolveDatasetScope(cs.datasetId, tx);
      const createdJobId = `cs-validate-${validationRun.id}`;

      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CS_VALIDATION_STARTED',
          resourceType: 'change_set',
          resourceId: cs.id,
          beforeValue: { status: cs.status },
          afterValue: {
            status: ChangeSetStatus.VALIDATING,
            validationRunId: validationRun.id,
            jobId: createdJobId,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      const [hydratedCs] = await this.hydrateChangeSetDtos(
        [updatedCs!],
        { includeDetails: true },
        tx,
      );

      const dto: ChangeSetValidateAcceptedDto = {
        jobId: createdJobId,
        resourceId: cs.id,
        status: 'QUEUED',
        validationRunId: validationRun.id,
        changeSet: hydratedCs!,
      };

      const payload: CsValidateJobPayload = {
        changeSetId: cs.id,
        validationRunId: validationRun.id,
        datasetId: cs.datasetId,
        projectId: scope.projectId,
        organizationId: scope.organizationId,
        actorId: params.actorId,
        correlationId: params.correlationId ?? null,
      };

      return { acceptedDto: dto, jobId: createdJobId, jobPayload: payload };
    });

    await this.queueProducer.enqueueDataHeavy(CS_VALIDATE_JOB, jobPayload, {
      jobId,
      attempts: 3,
      backoff: { type: 'dmgw-cs-validate' },
    });

    return acceptedDto;
  }

  async getValidationErrorReportStream(
    csId: string,
  ): Promise<{ stream: Readable; filename: string }> {
    const cs = await this.getRawByIdOrThrow(csId);
    if (!cs.latestValidationRunId) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'No validation error report is available for this change set.',
      );
    }

    const runResult = await this.intakeFacade.getValidationRunById(cs.latestValidationRunId);
    if (!runResult?.errorReportS3Key) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Validation error report file not found.',
      );
    }

    const stream = await this.s3Service.downloadStream(runResult.errorReportS3Key);
    return { stream, filename: `cs-${cs.id}-validation-errors.csv` };
  }

  async rejectMember(params: {
    csId: string;
    changeRequestId: string;
    reason: string;
    actorId: string;
    correlationId?: string;
  }): Promise<ChangeSetDto> {
    const initial = await this.getRawByIdOrThrow(params.csId);

    await this.database.withTransaction(async (tx) => {
      await this.database.lockDatasetsForUpdate([initial.datasetId], tx);
      const cs = await this.getRawByIdOrThrow(params.csId, tx);

      if (!MUTABLE_CS_STATUSES.has(cs.status)) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Members can only be rejected while Change Set is in DRAFT, PENDING, or READY_FOR_APPROVAL status.',
        );
      }

      const [activeMember] = await tx.db
        .select()
        .from(changeSetMembers)
        .where(
          and(
            eq(changeSetMembers.changeSetId, cs.id),
            eq(changeSetMembers.changeRequestId, params.changeRequestId),
            eq(changeSetMembers.membershipStatus, ChangeSetMemberStatus.ACTIVE),
          ),
        )
        .limit(1);

      if (!activeMember) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Active change set member not found.',
        );
      }

      const now = new Date();
      await tx.db
        .update(changeSetMembers)
        .set({
          membershipStatus: ChangeSetMemberStatus.REJECTED,
          rejectedBy: params.actorId,
          rejectedAt: now,
          rejectionReason: params.reason,
        })
        .where(eq(changeSetMembers.id, activeMember.id));

      await tx.db
        .update(changeRequests)
        .set({ status: ChangeRequestStatus.REJECTED, updatedAt: now })
        .where(eq(changeRequests.id, params.changeRequestId));

      await tx.db.insert(approvals).values({
        targetType: ApprovalTargetType.CHANGE_SET_MEMBER,
        changeSetId: cs.id,
        changeRequestId: params.changeRequestId,
        decision: 'REJECTED' as ApprovalDecision,
        actorId: params.actorId,
        reason: params.reason,
        decidedAt: now,
      });

      const scope = await this.resolveDatasetScope(cs.datasetId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CS_MEMBER_REJECTED',
          resourceType: 'change_set',
          resourceId: cs.id,
          afterValue: {
            changeRequestId: params.changeRequestId,
            reason: params.reason,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      const remainingRows = await tx.db
        .select({ count: sql<number>`count(*)::int` })
        .from(changeSetMembers)
        .where(
          and(
            eq(changeSetMembers.changeSetId, cs.id),
            eq(changeSetMembers.membershipStatus, ChangeSetMemberStatus.ACTIVE),
          ),
        );
      const remainingActive = remainingRows[0]?.count ?? 0;

      if (remainingActive === 0) {
        // SM-2B: auto-reject empty Change Set
        const autoReason = 'Auto-rejected: all member change requests were rejected.';
        await tx.db
          .update(changeSets)
          .set({ status: ChangeSetStatus.REJECTED, updatedAt: now })
          .where(eq(changeSets.id, cs.id));

        await tx.db.insert(approvals).values({
          targetType: ApprovalTargetType.CHANGE_SET,
          changeSetId: cs.id,
          changeRequestId: null,
          decision: 'REJECTED' as ApprovalDecision,
          actorId: params.actorId,
          reason: autoReason,
          decidedAt: now,
        });

        await this.auditFacade.recordEvent(
          {
            organizationId: scope.organizationId,
            projectId: scope.projectId,
            actorType: AuditActorType.SYSTEM,
            actorId: null,
            systemActorName: 'CHANGE_MANAGEMENT_API',
            action: 'CS_AUTO_REJECTED_EMPTY',
            resourceType: 'change_set',
            resourceId: cs.id,
            beforeValue: { status: cs.status },
            afterValue: {
              status: ChangeSetStatus.REJECTED,
              reason: autoReason,
              triggeredByActorId: params.actorId,
            },
            correlationId: params.correlationId ?? null,
          },
          tx,
        );
      } else if (cs.status === ChangeSetStatus.READY_FOR_APPROVAL) {
        // SM-2C: downgrade READY_FOR_APPROVAL -> PENDING
        await tx.db
          .update(changeSets)
          .set({ status: ChangeSetStatus.PENDING, updatedAt: now })
          .where(eq(changeSets.id, cs.id));
      } else {
        await tx.db
          .update(changeSets)
          .set({ updatedAt: now })
          .where(eq(changeSets.id, cs.id));
      }
    });

    return this.getById(params.csId);
  }

  async approve(params: {
    csId: string;
    reason?: string | null;
    actorId: string;
    request: RequestWithContext;
    correlationId?: string;
    idempotencyRecordId?: string;
  }): Promise<ChangeSetApproveAcceptedDto> {
    const initial = await this.getRawByIdOrThrow(params.csId);

    const txResult = await this.database.withTransaction(async (tx) => {
      const [locked] = await this.database.lockDatasetsForUpdate([initial.datasetId], tx);
      if (!locked) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
      }

      const cs = await this.getRawByIdOrThrow(params.csId, tx);
      if (cs.status !== ChangeSetStatus.READY_FOR_APPROVAL) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Change Set can only be approved while in READY_FOR_APPROVAL status.',
        );
      }
      if (locked.pendingCommitId !== null) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DATASET_LOCKED,
          'Dataset currently has a commit in progress.',
        );
      }
      if (locked.currentVersionId !== cs.baseDatasetVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.STALE_BASE_VERSION,
          'Change Set base dataset version is stale.',
        );
      }
      if (locked.activeSchemaVersionId !== cs.schemaVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.SCHEMA_MISMATCH,
          'Change Set schema version does not match the dataset active schema.',
        );
      }

      const activeMembers = await tx.db
        .select({ changeRequestId: changeSetMembers.changeRequestId })
        .from(changeSetMembers)
        .where(
          and(
            eq(changeSetMembers.changeSetId, cs.id),
            eq(changeSetMembers.membershipStatus, ChangeSetMemberStatus.ACTIVE),
          ),
        );

      if (activeMembers.length === 0) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          ErrorCode.EMPTY_CHANGE_REQUEST,
          'Change Set has no ACTIVE member change requests.',
        );
      }

      const activeCrs = await tx.db
        .select({ id: changeRequests.id, requesterId: changeRequests.requesterId })
        .from(changeRequests)
        .where(
          inArray(
            changeRequests.id,
            activeMembers.map((m) => m.changeRequestId),
          ),
        );

      await this.domainPolicyGuard.enforce('ANTI_SELF_APPROVAL', {
        actorUserId: params.actorId,
        request: params.request,
        data: { requesterIds: activeCrs.map((c) => c.requesterId) },
      });

      const scope = await this.resolveDatasetScope(cs.datasetId, tx);

      // 100% Completeness Check (CONFLICT-18: commit audit event BEFORE throwing 409)
      const missingSubmitted = await tx.db
        .select({ id: changeRequests.id })
        .from(changeRequests)
        .where(
          and(
            eq(changeRequests.datasetId, cs.datasetId),
            cs.baseDatasetVersionId === null
              ? isNull(changeRequests.baseDatasetVersionId)
              : eq(changeRequests.baseDatasetVersionId, cs.baseDatasetVersionId),
            eq(changeRequests.status, ChangeRequestStatus.SUBMITTED),
          ),
        )
        .orderBy(asc(changeRequests.id));

      if (missingSubmitted.length > 0) {
        const missingIds = missingSubmitted.map((m) => m.id);
        await this.auditFacade.recordEvent(
          {
            organizationId: scope.organizationId,
            projectId: scope.projectId,
            actorType: AuditActorType.USER,
            actorId: params.actorId,
            action: 'CS_APPROVE_BLOCKED_INCOMPLETE',
            resourceType: 'change_set',
            resourceId: cs.id,
            afterValue: {
              datasetId: cs.datasetId,
              baseDatasetVersionId: cs.baseDatasetVersionId,
              missingCount: missingIds.length,
              missingChangeRequestIds: missingIds,
            },
            correlationId: params.correlationId ?? null,
          },
          tx,
        );

        return {
          blocked: true as const,
          datasetId: cs.datasetId,
          baseDatasetVersionId: cs.baseDatasetVersionId,
          missingChangeRequestIds: missingIds,
        };
      }

      const commitId = randomUUID();
      const now = new Date();
      const lockExpiresAt = new Date(now.getTime() + COMMIT_LOCK_LEASE_MS);

      await this.datasetFacade.acquireCommitLock(
        { datasetId: cs.datasetId, commitId, lockExpiresAt },
        tx,
      );

      // SM-2A: CS transitions to APPLYING while member CRs stay IN_CHANGE_SET
      const [updatedCs] = await tx.db
        .update(changeSets)
        .set({ status: ChangeSetStatus.APPLYING, updatedAt: now })
        .where(eq(changeSets.id, cs.id))
        .returning();

      const createdJobId = `cs-apply-${cs.id}-${commitId.slice(0, 8)}`;

      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CS_APPROVE_ACCEPTED',
          resourceType: 'change_set',
          resourceId: cs.id,
          beforeValue: { status: cs.status },
          afterValue: {
            status: ChangeSetStatus.APPLYING,
            commitId,
            jobId: createdJobId,
            reason: params.reason ?? null,
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      const [hydratedCs] = await this.hydrateChangeSetDtos(
        [updatedCs!],
        { includeDetails: true },
        tx,
      );

      const dto: ChangeSetApproveAcceptedDto = {
        jobId: createdJobId,
        resourceId: cs.id,
        status: 'APPLYING',
        commitId,
        changeSet: hydratedCs!,
      };

      if (params.idempotencyRecordId) {
        await this.idempotencyService.markCompleted(
          params.idempotencyRecordId,
          HttpStatus.ACCEPTED,
          { data: dto },
          tx,
        );
      }

      const payload: CsApplyJobPayload = {
        changeSetId: cs.id,
        datasetId: cs.datasetId,
        projectId: scope.projectId,
        organizationId: scope.organizationId,
        commitId,
        approverId: params.actorId,
        approvalReason: params.reason ?? null,
        correlationId: params.correlationId ?? null,
      };

      return {
        blocked: false as const,
        acceptedDto: dto,
        jobId: createdJobId,
        jobPayload: payload,
      };
    });

    if (txResult.blocked) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.COMPLETENESS_CHECK_FAILED,
        'Change Set is incomplete: all SUBMITTED change requests for this dataset base version must be included before approval.',
        {
          datasetId: txResult.datasetId,
          baseDatasetVersionId: txResult.baseDatasetVersionId,
          missingCount: txResult.missingChangeRequestIds.length,
          missingChangeRequestIds: txResult.missingChangeRequestIds,
        },
      );
    }

    // Never auto-retry Pha 2 (attempts: 1)
    await this.queueProducer.enqueueDataHeavy(CS_APPLY_JOB, txResult.jobPayload, {
      jobId: txResult.jobId,
      attempts: 1,
    });

    return txResult.acceptedDto;
  }

  async reject(params: {
    csId: string;
    reason: string;
    actorId: string;
    correlationId?: string;
  }): Promise<ChangeSetDto> {
    const initial = await this.getRawByIdOrThrow(params.csId);

    await this.database.withTransaction(async (tx) => {
      await this.database.lockDatasetsForUpdate([initial.datasetId], tx);
      const cs = await this.getRawByIdOrThrow(params.csId, tx);

      if (!REJECTABLE_CS_STATUSES.has(cs.status)) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          'Change Set cannot be rejected in its current status.',
        );
      }

      const now = new Date();
      await tx.db
        .update(changeSets)
        .set({ status: ChangeSetStatus.REJECTED, updatedAt: now })
        .where(eq(changeSets.id, cs.id));

      const activeMembers = await tx.db
        .select({
          id: changeSetMembers.id,
          changeRequestId: changeSetMembers.changeRequestId,
        })
        .from(changeSetMembers)
        .where(
          and(
            eq(changeSetMembers.changeSetId, cs.id),
            eq(changeSetMembers.membershipStatus, ChangeSetMemberStatus.ACTIVE),
          ),
        );

      if (activeMembers.length > 0) {
        await tx.db
          .update(changeSetMembers)
          .set({
            membershipStatus: ChangeSetMemberStatus.REJECTED,
            rejectedBy: params.actorId,
            rejectedAt: now,
            rejectionReason: params.reason,
          })
          .where(
            inArray(
              changeSetMembers.id,
              activeMembers.map((m) => m.id),
            ),
          );

        await tx.db
          .update(changeRequests)
          .set({ status: ChangeRequestStatus.REJECTED, updatedAt: now })
          .where(
            inArray(
              changeRequests.id,
              activeMembers.map((m) => m.changeRequestId),
            ),
          );
      }

      await tx.db.insert(approvals).values({
        targetType: ApprovalTargetType.CHANGE_SET,
        changeSetId: cs.id,
        changeRequestId: null,
        decision: 'REJECTED' as ApprovalDecision,
        actorId: params.actorId,
        reason: params.reason,
        decidedAt: now,
      });

      const scope = await this.resolveDatasetScope(cs.datasetId, tx);
      await this.auditFacade.recordEvent(
        {
          organizationId: scope.organizationId,
          projectId: scope.projectId,
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'CS_REJECTED',
          resourceType: 'change_set',
          resourceId: cs.id,
          beforeValue: { status: cs.status },
          afterValue: {
            status: ChangeSetStatus.REJECTED,
            reason: params.reason,
            rejectedMemberCrIds: activeMembers.map((m) => m.changeRequestId),
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );
    });

    return this.getById(params.csId);
  }

  private async loadAndValidateEligibleCrs(
    params: {
      changeRequestIds: string[];
      datasetId: string;
      baseDatasetVersionId: string | null;
      schemaVersionId: string;
    },
    tx: TransactionContext,
  ): Promise<Array<typeof changeRequests.$inferSelect>> {
    const rows = await tx.db
      .select()
      .from(changeRequests)
      .where(inArray(changeRequests.id, params.changeRequestIds));

    if (rows.length !== params.changeRequestIds.length) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'One or more specified change requests do not exist.',
      );
    }

    for (const cr of rows) {
      if (cr.datasetId !== params.datasetId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          `Change request '${cr.id}' does not belong to dataset '${params.datasetId}'.`,
        );
      }
      if (cr.status !== ChangeRequestStatus.SUBMITTED) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.INVALID_STATE_TRANSITION,
          `Change request '${cr.id}' must be in SUBMITTED status.`,
        );
      }
      if (cr.baseDatasetVersionId !== params.baseDatasetVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.STALE_BASE_VERSION,
          `Change request '${cr.id}' base dataset version does not match the change set.`,
        );
      }
      if (cr.schemaVersionId !== params.schemaVersionId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.SCHEMA_MISMATCH,
          `Change request '${cr.id}' schema version does not match the change set.`,
        );
      }
    }

    return rows;
  }

  private async hydrateChangeSetDtos(
    rows: Array<typeof changeSets.$inferSelect>,
    opts?: { includeDetails?: boolean },
    tx?: TransactionContext,
  ): Promise<ChangeSetDto[]> {
    if (rows.length === 0) return [];

    const db = this.database.executor(tx);
    const csIds = rows.map((r) => r.id);
    const creatorIds = Array.from(new Set(rows.map((r) => r.createdBy)));
    const versionIds = Array.from(
      new Set(
        rows
          .flatMap((r) => [r.baseDatasetVersionId, r.appliedDatasetVersionId])
          .filter((id): id is string => id !== null),
      ),
    );
    const schemaIds = Array.from(new Set(rows.map((r) => r.schemaVersionId)));
    const runIds = Array.from(
      new Set(
        rows
          .map((r) => r.latestValidationRunId)
          .filter((id): id is string => id !== null),
      ),
    );

    const uniqueScopeKeys = new Map<
      string,
      { datasetId: string; baseDatasetVersionId: string | null }
    >();
    for (const r of rows) {
      uniqueScopeKeys.set(`${r.datasetId}:${r.baseDatasetVersionId ?? 'null'}`, {
        datasetId: r.datasetId,
        baseDatasetVersionId: r.baseDatasetVersionId,
      });
    }

    const [userMap, versionMap, schemaMap, runMap, memberCounts, submittedByScopePairs] =
      await Promise.all([
        this.iamFacade.getUsersByIds(creatorIds, tx),
        this.versioningFacade.getVersionSummariesByIds(versionIds, tx),
        this.datasetFacade.getSchemaVersionSummariesByIds(schemaIds, tx),
        this.intakeFacade.getValidationRunsByIds(runIds, tx),
        db
          .select({
            changeSetId: changeSetMembers.changeSetId,
            totalCount: sql<number>`count(*)::int`,
            activeCount: sql<number>`count(*) FILTER (WHERE ${changeSetMembers.membershipStatus} = ${ChangeSetMemberStatus.ACTIVE})::int`,
          })
          .from(changeSetMembers)
          .where(inArray(changeSetMembers.changeSetId, csIds))
          .groupBy(changeSetMembers.changeSetId),
        Promise.all(
          Array.from(uniqueScopeKeys.entries()).map(async ([key, scope]) => {
            const submitted = await db
              .select({
                id: changeRequests.id,
                sourceType: changeRequests.sourceType,
                requesterId: changeRequests.requesterId,
                requestReason: changeRequests.requestReason,
                submittedAt: changeRequests.submittedAt,
              })
              .from(changeRequests)
              .where(
                and(
                  eq(changeRequests.datasetId, scope.datasetId),
                  scope.baseDatasetVersionId === null
                    ? isNull(changeRequests.baseDatasetVersionId)
                    : eq(changeRequests.baseDatasetVersionId, scope.baseDatasetVersionId),
                  eq(changeRequests.status, ChangeRequestStatus.SUBMITTED),
                ),
              )
              .orderBy(asc(changeRequests.submittedAt), asc(changeRequests.id));
            return [key, submitted] as const;
          }),
        ),
      ]);

    const memberCountMap = new Map(
      memberCounts.map((c) => [
        c.changeSetId,
        { activeCount: c.activeCount, totalCount: c.totalCount },
      ]),
    );
    const submittedByScope = new Map(submittedByScopePairs);

    let membersByCs: Map<string, ChangeSetMemberDto[]> | undefined;
    let approvalsByCs: Map<string, ApprovalDto[]> | undefined;
    let missingRequesterMap: Map<string, { fullName: string }> | undefined;

    if (opts?.includeDetails) {
      const missingRequesterIds = Array.from(
        new Set(
          Array.from(submittedByScope.values())
            .flat()
            .map((c) => c.requesterId),
        ),
      );

      const [memberRows, approvalRows, missingUsers] = await Promise.all([
        db
          .select()
          .from(changeSetMembers)
          .where(inArray(changeSetMembers.changeSetId, csIds))
          .orderBy(asc(changeSetMembers.addedAt), asc(changeSetMembers.id)),
        db
          .select()
          .from(approvals)
          .where(inArray(approvals.changeSetId, csIds))
          .orderBy(asc(approvals.decidedAt), asc(approvals.id)),
        this.iamFacade.getUsersByIds(missingRequesterIds, tx),
      ]);

      missingRequesterMap = missingUsers;
      const hydratedMembers = await this.hydrateMemberDtos(memberRows, tx);
      membersByCs = new Map();
      for (const m of hydratedMembers) {
        const list = membersByCs.get(m.changeSetId) ?? [];
        list.push(m);
        membersByCs.set(m.changeSetId, list);
      }

      const actorIds = Array.from(new Set(approvalRows.map((a) => a.actorId)));
      const actorMap = await this.iamFacade.getUsersByIds(actorIds, tx);
      approvalsByCs = new Map();
      for (const a of approvalRows) {
        if (!a.changeSetId) continue;
        const actor = actorMap.get(a.actorId);
        const list = approvalsByCs.get(a.changeSetId) ?? [];
        list.push({
          id: a.id,
          targetType: a.targetType as ApprovalTargetType,
          changeRequestId: a.changeRequestId,
          changeSetId: a.changeSetId,
          decision: a.decision as ApprovalDecision,
          actorId: a.actorId,
          actorName: actor?.fullName,
          actorEmail: actor?.email,
          reason: a.reason,
          decidedAt: a.decidedAt.toISOString(),
        });
        approvalsByCs.set(a.changeSetId, list);
      }
    }

    return rows.map((row) => {
      const creator = userMap.get(row.createdBy);
      const baseVer = row.baseDatasetVersionId
        ? (versionMap.get(row.baseDatasetVersionId) ?? null)
        : null;
      const appliedVer = row.appliedDatasetVersionId
        ? (versionMap.get(row.appliedDatasetVersionId) ?? null)
        : null;
      const schemaSummary = schemaMap.get(row.schemaVersionId);
      const counts = memberCountMap.get(row.id) ?? { activeCount: 0, totalCount: 0 };
      const scopeKey = `${row.datasetId}:${row.baseDatasetVersionId ?? 'null'}`;
      const missingList = submittedByScope.get(scopeKey) ?? [];

      const dto: ChangeSetDto = {
        id: row.id,
        datasetId: row.datasetId,
        baseDatasetVersionId: row.baseDatasetVersionId,
        baseDatasetVersionNumber: baseVer ? baseVer.versionNumber : null,
        schemaVersionId: row.schemaVersionId,
        schemaVersionNumber: schemaSummary?.versionNumber,
        status: row.status as ChangeSetStatus,
        latestValidationRunId: row.latestValidationRunId,
        latestValidationRun: row.latestValidationRunId
          ? (runMap.get(row.latestValidationRunId) ?? null)
          : null,
        appliedDatasetVersionId: row.appliedDatasetVersionId,
        appliedDatasetVersionNumber: appliedVer ? appliedVer.versionNumber : null,
        unavailableReason: row.unavailableReason,
        unavailableAt: row.unavailableAt ? row.unavailableAt.toISOString() : null,
        unavailableByVersionId: row.unavailableByVersionId,
        unavailableBySchemaVersionId: row.unavailableBySchemaVersionId,
        createdBy: row.createdBy,
        createdByName: creator?.fullName,
        submittedAt: row.submittedAt ? row.submittedAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        activeMemberCount: counts.activeCount,
        totalMemberCount: counts.totalCount,
        isComplete: missingList.length === 0,
        missingSubmittedCount: missingList.length,
      };

      if (opts?.includeDetails) {
        dto.missingSubmittedChangeRequests = missingList.map(
          (m): MissingEligibleChangeRequestDto => ({
            id: m.id,
            sourceType: m.sourceType as ChangeRequestSourceType,
            requesterId: m.requesterId,
            requesterName: missingRequesterMap?.get(m.requesterId)?.fullName,
            requestReason: m.requestReason,
            submittedAt: m.submittedAt ? m.submittedAt.toISOString() : null,
          }),
        );
        dto.members = membersByCs?.get(row.id) ?? [];
        dto.approvals = approvalsByCs?.get(row.id) ?? [];
      }

      return dto;
    });
  }

  private async hydrateMemberDtos(
    rows: Array<typeof changeSetMembers.$inferSelect>,
    tx?: TransactionContext,
  ): Promise<ChangeSetMemberDto[]> {
    if (rows.length === 0) return [];

    const db = this.database.executor(tx);
    const addedByIds = Array.from(new Set(rows.map((r) => r.addedBy)));
    const crIds = Array.from(new Set(rows.map((r) => r.changeRequestId)));

    const [addedByMap, crRows] = await Promise.all([
      this.iamFacade.getUsersByIds(addedByIds, tx),
      db.select().from(changeRequests).where(inArray(changeRequests.id, crIds)),
    ]);

    const hydratedCrs = await this.changeRequestService.hydrateChangeRequestDtos(
      crRows,
      undefined,
      tx,
    );
    const crMap = new Map(hydratedCrs.map((c) => [c.id, c]));

    return rows.map((row) => ({
      id: row.id,
      changeSetId: row.changeSetId,
      changeRequestId: row.changeRequestId,
      membershipStatus: row.membershipStatus as ChangeSetMemberStatus,
      addedBy: row.addedBy,
      addedByName: addedByMap.get(row.addedBy)?.fullName,
      addedAt: row.addedAt.toISOString(),
      removedBy: row.removedBy,
      removedAt: row.removedAt ? row.removedAt.toISOString() : null,
      rejectedBy: row.rejectedBy,
      rejectedAt: row.rejectedAt ? row.rejectedAt.toISOString() : null,
      rejectionReason: row.rejectionReason,
      changeRequest: crMap.get(row.changeRequestId),
    }));
  }

  private async getRawByIdOrThrow(
    csId: string,
    tx?: TransactionContext,
  ): Promise<typeof changeSets.$inferSelect> {
    const db = this.database.executor(tx);
    const rows = await db
      .select()
      .from(changeSets)
      .where(eq(changeSets.id, csId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Change set not found.',
      );
    }
    return row;
  }

  private async resolveDatasetScope(
    datasetId: string,
    tx?: TransactionContext,
  ): Promise<{ projectId: string; organizationId: string }> {
    const projectId = await this.datasetFacade.resolveProjectIdForDataset(datasetId, tx);
    if (!projectId) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Dataset not found.');
    }
    const project = await this.workspaceFacade.getProjectById(projectId, tx);
    if (!project) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
    }
    return { projectId: project.id, organizationId: project.organizationId };
  }
}
