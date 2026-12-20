import { ErrorCode, UserStatus } from '@dmgw/shared';
import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  forwardRef,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IamFacade } from '../../modules/iam/facades/iam.facade';
import { AppError } from '../common/app-error';
import { type RequestWithContext } from '../common/correlation-id.middleware';
import { getEnv } from '../config/env';
import { IS_PUBLIC_KEY } from './security.decorators';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  type: 'access';
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    @Inject(forwardRef(() => IamFacade))
    private readonly iamFacade: IamFacade,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const req = context.switchToHttp().getRequest<RequestWithContext>();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.UNAUTHORIZED,
        'Missing or invalid Authorization Bearer token.',
      );
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'Empty access token.');
    }

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<AccessTokenPayload>(token, {
        secret: getEnv().JWT_ACCESS_SECRET,
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'TokenExpiredError') {
        throw new AppError(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.TOKEN_EXPIRED,
          'Access token has expired.',
        );
      }
      throw new AppError(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.UNAUTHORIZED,
        'Invalid access token.',
      );
    }

    if (payload.type !== 'access' || !payload.sub) {
      throw new AppError(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'Invalid token payload.');
    }

    const user = await this.iamFacade.getUserById(payload.sub);
    if (!user) {
      throw new AppError(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'User not found.');
    }
    if (user.status === UserStatus.SUSPENDED) {
      throw new AppError(HttpStatus.FORBIDDEN, ErrorCode.USER_SUSPENDED, 'User account is suspended.');
    }
    if (user.status !== UserStatus.ACTIVE) {
      throw new AppError(HttpStatus.FORBIDDEN, ErrorCode.FORBIDDEN, 'User account is inactive.');
    }

    req.actor = { userId: user.id, email: user.email };
    return true;
  }
}
