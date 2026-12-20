import { Permission, RbacScope, RuntimeImageStatus } from '@dmgw/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  forwardRef,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { RequirePermission } from '../../../core/security/security.decorators';
import { IamFacade } from '../../iam/facades/iam.facade';
import { ConfigService } from '../services/config.service';

const patchSystemConfigSchema = z.object({
  configs: z
    .array(
      z.object({
        configKey: z.string().min(1).max(100),
        configValue: z.union([z.number(), z.string(), z.boolean()]),
        maxCeilingValue: z.union([z.number(), z.null()]).optional(),
        isOverridableByProject: z.boolean().optional(),
      }),
    )
    .min(1),
});

const patchProjectConfigSchema = z.object({
  configs: z
    .array(
      z.object({
        configKey: z.string().min(1).max(100),
        configValue: z.union([z.number(), z.string(), z.boolean()]),
      }),
    )
    .min(1),
});

const createRuntimeImageSchema = z.object({
  imageTag: z.string().min(1).max(128),
  pythonVersion: z.string().min(1).max(32),
  allowedPackages: z.record(z.string().min(1), z.string().min(1)),
  isDefault: z.boolean().optional(),
});

// Strict schema rejects any attempt to modify allowedPackages on an existing immutable image (API Spec §3.2)
const updateRuntimeImageSchema = z
  .object({
    status: z
      .enum([
        RuntimeImageStatus.ACTIVE,
        RuntimeImageStatus.DEPRECATED,
        RuntimeImageStatus.DISABLED,
      ])
      .optional(),
    isDefault: z.boolean().optional(),
  })
  .strict();

@ApiTags('Config & Runtime Images')
@ApiBearerAuth()
@Controller()
export class ConfigController {
  constructor(
    private readonly configService: ConfigService,
    @Inject(forwardRef(() => IamFacade))
    private readonly iamFacade: IamFacade,
  ) {}

  @Get('system/config')
  @RequirePermission({ permission: Permission.SYSTEM_CONFIG_READ, scope: RbacScope.SYSTEM })
  async getSystemConfig() {
    return this.configService.listSystemConfigs();
  }

  @Patch('system/config')
  @RequirePermission({ permission: Permission.SYSTEM_CONFIG_UPDATE, scope: RbacScope.SYSTEM })
  async patchSystemConfig(
    @Body(new ZodValidationPipe(patchSystemConfigSchema))
    dto: z.infer<typeof patchSystemConfigSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.configService.patchSystemConfigs({
      items: dto.configs,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Get('projects/:projectId/config')
  @RequirePermission({
    permission: Permission.PROJECT_READ,
    scope: RbacScope.PROJECT,
    orOrgPermission: Permission.PROJECT_MANAGE,
    paramKey: 'projectId',
  })
  async getProjectConfig(@Param('projectId') projectId: string) {
    return this.configService.getEffectiveProjectConfigs(projectId);
  }

  @Patch('projects/:projectId/config')
  @RequirePermission({
    permission: Permission.PROJECT_CONFIG_UPDATE,
    scope: RbacScope.PROJECT,
    paramKey: 'projectId',
  })
  async patchProjectConfig(
    @Param('projectId') projectId: string,
    @Body(new ZodValidationPipe(patchProjectConfigSchema))
    dto: z.infer<typeof patchProjectConfigSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.configService.patchProjectConfigs({
      projectId,
      items: dto.configs,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Get('runtime-images')
  async listRuntimeImages(@Req() req: RequestWithContext) {
    const sysRoleIds = await this.iamFacade.getUserSystemRoleIds(req.actor!.userId);
    const isAdmin = await this.iamFacade.hasPermissionForRoleIds(
      sysRoleIds,
      Permission.RUNTIME_IMAGE_MANAGE,
    );
    return this.configService.listRuntimeImages(isAdmin);
  }

  @Post('system/runtime-images')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission({ permission: Permission.RUNTIME_IMAGE_MANAGE, scope: RbacScope.SYSTEM })
  async createRuntimeImage(
    @Body(new ZodValidationPipe(createRuntimeImageSchema))
    dto: z.infer<typeof createRuntimeImageSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.configService.createRuntimeImage({
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Patch('system/runtime-images/:imageId')
  @RequirePermission({ permission: Permission.RUNTIME_IMAGE_MANAGE, scope: RbacScope.SYSTEM })
  async updateRuntimeImage(
    @Param('imageId') imageId: string,
    @Body(new ZodValidationPipe(updateRuntimeImageSchema))
    dto: z.infer<typeof updateRuntimeImageSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.configService.updateRuntimeImage({
      imageId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }
}
