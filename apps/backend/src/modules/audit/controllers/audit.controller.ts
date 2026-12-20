import { ErrorCode, Permission } from '@dmgw/shared';
import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Query,
  Req,
  forwardRef,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AppError } from '../../../core/common/app-error';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { IamFacade } from '../../iam/facades/iam.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import { AuditFacade } from '../facades/audit.facade';

const auditQuerySchema = z.object({
  projectId: z.string().regex(/^\d+$/).optional(),
  organizationId: z.string().regex(/^\d+$/).optional(),
  resourceType: z.string().max(64).optional(),
  resourceId: z.string().regex(/^\d+$/).optional(),
  actorId: z.string().regex(/^\d+$/).optional(),
  action: z.string().max(100).optional(),
  correlationId: z.string().uuid().optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

type AuditQueryDto = z.infer<typeof auditQuerySchema>;

@ApiTags('Audit')
@ApiBearerAuth()
@Controller('audit-events')
export class AuditController {
  constructor(
    private readonly auditFacade: AuditFacade,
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

    const { items, total } = await this.auditFacade.queryEvents({
      organizationId: query.organizationId,
      projectId: query.projectId,
      resourceType: query.resourceType,
      resourceId: query.resourceId,
      actorId: query.actorId,
      action: query.action,
      correlationId: query.correlationId,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      page: query.page,
      limit: query.limit,
    });

    return {
      data: items,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }
}
