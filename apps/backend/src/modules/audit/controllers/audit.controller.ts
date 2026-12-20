import {
  AuditActorType,
  type AuditEventDto,
  ErrorCode,
  Permission,
  SystemConfigKey,
} from '@dmgw/shared';
import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Param,
  Query,
  Req,
  forwardRef,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AppError } from '../../../core/common/app-error';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { ConfigFacade } from '../../config/facades/config.facade';
import { IamFacade } from '../../iam/facades/iam.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import {
  type AuditQueryDto,
  auditEventIdParamSchema,
  auditQuerySchema,
  parseAuditDateParam,
} from '../dto/audit.dto';
import { AuditFacade } from '../facades/audit.facade';

@ApiTags('Audit')
@ApiBearerAuth()
@Controller('audit-events')
export class AuditController {
  constructor(
    private readonly auditFacade: AuditFacade,
    @Inject(forwardRef(() => ConfigFacade))
    private readonly configFacade: ConfigFacade,
    @Inject(forwardRef(() => IamFacade))
    private readonly iamFacade: IamFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  @Get()
  async listAuditEvents(
    @Req() req: RequestWithContext,
    @Query(new ZodValidationPipe(auditQuerySchema)) query: AuditQueryDto,
  ) {
    const [defaultLimitRaw, maxLimitRaw] = await Promise.all([
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_DEFAULT_LIMIT),
      this.configFacade.getSystemConfigValue<number>(SystemConfigKey.PAGINATION_MAX_LIMIT),
    ]);
    const defaultLimit =
      typeof defaultLimitRaw === 'number' && defaultLimitRaw > 0 ? defaultLimitRaw : 20;
    const maxLimit = typeof maxLimitRaw === 'number' && maxLimitRaw > 0 ? maxLimitRaw : 100;
    const limit = query.limit ?? defaultLimit;

    if (limit > maxLimit) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `limit must not exceed ${maxLimit}.`,
      );
    }

    const userId = req.actor!.userId;
    const sysRoleIds = await this.iamFacade.getUserSystemRoleIds(userId);
    const hasSystemAudit = await this.iamFacade.hasPermissionForRoleIds(
      sysRoleIds,
      Permission.AUDIT_READ_SYSTEM,
    );

    if (query.projectId) {
      const project = await this.workspaceFacade.getProjectById(query.projectId);
      if (!project) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'Project not found.');
      }
      if (!hasSystemAudit) {
        const orgRoleIds = await this.workspaceFacade.getActiveOrgRoleIds(
          userId,
          project.organizationId,
        );
        const hasOrgAudit = await this.iamFacade.hasPermissionForRoleIds(
          orgRoleIds,
          Permission.AUDIT_READ_ORG,
        );
        const projectRoleIds = await this.workspaceFacade.getActiveProjectRoleIds(
          userId,
          project.id,
        );
        const hasProjectAudit = await this.iamFacade.hasPermissionForRoleIds(
          projectRoleIds,
          Permission.AUDIT_READ,
        );
        if (!hasOrgAudit && !hasProjectAudit) {
          throw new AppError(
            HttpStatus.FORBIDDEN,
            ErrorCode.FORBIDDEN,
            'Missing permission to read audit events for this project.',
          );
        }
      }
    } else if (query.organizationId) {
      const org = await this.workspaceFacade.getOrganizationById(query.organizationId);
      if (!org) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ErrorCode.RESOURCE_NOT_FOUND,
          'Organization not found.',
        );
      }
      if (!hasSystemAudit) {
        const orgRoleIds = await this.workspaceFacade.getActiveOrgRoleIds(userId, org.id);
        const hasOrgAudit = await this.iamFacade.hasPermissionForRoleIds(
          orgRoleIds,
          Permission.AUDIT_READ_ORG,
        );
        if (!hasOrgAudit) {
          throw new AppError(
            HttpStatus.FORBIDDEN,
            ErrorCode.FORBIDDEN,
            'Missing permission to read audit events for this organization.',
          );
        }
      }
    } else if (!hasSystemAudit) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'System-wide audit query requires audit:read_system permission.',
      );
    }

    const fromRaw = query.from ?? query.fromDate;
    const toRaw = query.to ?? query.toDate;

    const { items, total } = await this.auditFacade.queryEvents({
      organizationId: query.organizationId,
      projectId: query.projectId,
      resourceType: query.resourceType ?? query.entityType,
      resourceId: query.resourceId ?? query.entityId,
      actorType: query.actorType,
      actorId: query.actorId,
      systemActorName: query.systemActorName,
      action: query.action,
      correlationId: query.correlationId,
      from: fromRaw ? (parseAuditDateParam(fromRaw, 'from') ?? undefined) : undefined,
      to: toRaw ? (parseAuditDateParam(toRaw, 'to') ?? undefined) : undefined,
      page: query.page,
      limit,
    });

    const hydratedItems = await this.hydrateActors(items);

    return {
      data: hydratedItems,
      meta: {
        page: query.page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  @Get(':eventId')
  async getAuditEvent(
    @Req() req: RequestWithContext,
    @Param('eventId', new ZodValidationPipe(auditEventIdParamSchema)) eventId: string,
  ) {
    const event = await this.auditFacade.getEventById(eventId);
    if (!event) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ErrorCode.RESOURCE_NOT_FOUND,
        'Audit event not found.',
      );
    }

    const userId = req.actor!.userId;
    const sysRoleIds = await this.iamFacade.getUserSystemRoleIds(userId);
    const hasSystemAudit = await this.iamFacade.hasPermissionForRoleIds(
      sysRoleIds,
      Permission.AUDIT_READ_SYSTEM,
    );

    if (!hasSystemAudit) {
      if (event.projectId) {
        const projectRoleIds = await this.workspaceFacade.getActiveProjectRoleIds(
          userId,
          event.projectId,
        );
        const hasProjectAudit = await this.iamFacade.hasPermissionForRoleIds(
          projectRoleIds,
          Permission.AUDIT_READ,
        );
        let hasOrgAudit = false;
        if (!hasProjectAudit) {
          const orgId =
            event.organizationId ??
            (await this.workspaceFacade.getProjectById(event.projectId))?.organizationId;
          if (orgId) {
            const orgRoleIds = await this.workspaceFacade.getActiveOrgRoleIds(userId, orgId);
            hasOrgAudit = await this.iamFacade.hasPermissionForRoleIds(
              orgRoleIds,
              Permission.AUDIT_READ_ORG,
            );
          }
        }
        if (!hasProjectAudit && !hasOrgAudit) {
          throw new AppError(
            HttpStatus.FORBIDDEN,
            ErrorCode.FORBIDDEN,
            'Missing permission to read this audit event.',
          );
        }
      } else if (event.organizationId) {
        const orgRoleIds = await this.workspaceFacade.getActiveOrgRoleIds(
          userId,
          event.organizationId,
        );
        const hasOrgAudit = await this.iamFacade.hasPermissionForRoleIds(
          orgRoleIds,
          Permission.AUDIT_READ_ORG,
        );
        if (!hasOrgAudit) {
          throw new AppError(
            HttpStatus.FORBIDDEN,
            ErrorCode.FORBIDDEN,
            'Missing permission to read this audit event.',
          );
        }
      } else {
        throw new AppError(
          HttpStatus.FORBIDDEN,
          ErrorCode.FORBIDDEN,
          'System-scope audit event requires audit:read_system permission.',
        );
      }
    }

    const [hydratedEvent] = await this.hydrateActors([event]);
    return { data: hydratedEvent };
  }

  private async hydrateActors(events: AuditEventDto[]): Promise<AuditEventDto[]> {
    const actorIds = events
      .filter((event) => event.actorType === AuditActorType.USER && event.actorId !== null)
      .map((event) => event.actorId!);

    const usersById =
      actorIds.length > 0 ? await this.iamFacade.getUsersByIds(actorIds) : new Map();

    return events.map((event) => {
      if (event.actorType === AuditActorType.SYSTEM || !event.actorId) {
        return { ...event, actorName: null, actorEmail: null };
      }
      const user = usersById.get(event.actorId);
      return {
        ...event,
        actorName: user?.fullName ?? null,
        actorEmail: user?.email ?? null,
      };
    });
  }
}
