import { Permission, RbacScope, UserStatus } from '@dmgw/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { RequirePermission } from '../../../core/security/security.decorators';
import { UsersService } from '../services/users.service';

const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum([UserStatus.ACTIVE, UserStatus.SUSPENDED, UserStatus.INACTIVE]).optional(),
  search: z.string().max(255).optional(),
});

const createUserSchema = z.object({
  email: z.string().email().max(255),
  fullName: z.string().min(1).max(255),
  password: z.string().min(8).max(128),
  systemRoleIds: z.array(z.string().regex(/^\d+$/)).optional(),
});

const updateUserSchema = z.object({
  fullName: z.string().min(1).max(255).optional(),
  status: z.enum([UserStatus.ACTIVE, UserStatus.SUSPENDED, UserStatus.INACTIVE]).optional(),
  systemRoleIds: z.array(z.string().regex(/^\d+$/)).optional(),
});

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @RequirePermission({ permission: Permission.USER_MANAGE, scope: RbacScope.SYSTEM })
  async listUsers(
    @Query(new ZodValidationPipe(listUsersQuerySchema)) query: z.infer<typeof listUsersQuerySchema>,
  ) {
    const { items, total } = await this.usersService.listUsers(query);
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

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission({ permission: Permission.USER_MANAGE, scope: RbacScope.SYSTEM })
  async createUser(
    @Body(new ZodValidationPipe(createUserSchema)) dto: z.infer<typeof createUserSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.usersService.createUser({
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }

  @Patch(':userId')
  @RequirePermission({ permission: Permission.USER_MANAGE, scope: RbacScope.SYSTEM })
  async updateUser(
    @Param('userId') userId: string,
    @Body(new ZodValidationPipe(updateUserSchema)) dto: z.infer<typeof updateUserSchema>,
    @Req() req: RequestWithContext,
  ) {
    return this.usersService.updateUser({
      userId,
      dto,
      actorId: req.actor!.userId,
      correlationId: req.correlationId,
    });
  }
}
