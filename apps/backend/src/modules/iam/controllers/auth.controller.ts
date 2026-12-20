import { RbacScope } from '@dmgw/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { type Response } from 'express';
import { z } from 'zod';
import { type RequestWithContext } from '../../../core/common/correlation-id.middleware';
import { ZodValidationPipe } from '../../../core/common/zod-validation.pipe';
import { getEnv } from '../../../core/config/env';
import { Public } from '../../../core/security/security.decorators';
import { IamFacade } from '../facades/iam.facade';
import {
  AuthService,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
} from '../services/auth.service';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const rolesQuerySchema = z.object({
  scope: z.enum([RbacScope.SYSTEM, RbacScope.ORGANIZATION, RbacScope.PROJECT]).optional(),
});

@ApiTags('Auth & RBAC Catalog')
@Controller()
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly iamFacade: IamFacade,
  ) {}

  @Public()
  @Post('auth/login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) dto: z.infer<typeof loginSchema>,
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login({
      email: dto.email,
      password: dto.password,
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
      correlationId: req.correlationId,
    });

    this.setRefreshCookie(res, result.refreshToken, result.refreshMaxAgeMs);
    return result.body;
  }

  @Public()
  @Post('auth/refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    try {
      const result = await this.authService.refresh({
        rawRefreshToken: cookies[REFRESH_COOKIE_NAME],
        userAgent: req.headers['user-agent'],
        ipAddress: req.ip,
        correlationId: req.correlationId,
      });
      this.setRefreshCookie(res, result.refreshToken, result.refreshMaxAgeMs);
      return result.body;
    } catch (err) {
      this.clearRefreshCookie(res);
      throw err;
    }
  }

  @ApiBearerAuth()
  @Post('auth/logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() req: RequestWithContext,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    await this.authService.logout({
      userId: req.actor!.userId,
      rawRefreshToken: cookies[REFRESH_COOKIE_NAME],
      correlationId: req.correlationId,
    });
    this.clearRefreshCookie(res);
  }

  @ApiBearerAuth()
  @Get('auth/me')
  async me(@Req() req: RequestWithContext) {
    return this.authService.getMe(req.actor!.userId);
  }

  @ApiBearerAuth()
  @Get('permissions')
  async listPermissions() {
    return this.iamFacade.listPermissions();
  }

  @ApiBearerAuth()
  @Get('roles')
  async listRoles(
    @Query(new ZodValidationPipe(rolesQuerySchema)) query: z.infer<typeof rolesQuerySchema>,
  ) {
    return this.iamFacade.listRoles(query.scope);
  }

  private setRefreshCookie(res: Response, token: string, maxAgeMs: number): void {
    res.cookie(REFRESH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: getEnv().COOKIE_SECURE,
      path: REFRESH_COOKIE_PATH,
      maxAge: maxAgeMs,
    });
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: getEnv().COOKIE_SECURE,
      path: REFRESH_COOKIE_PATH,
    });
  }
}
