import { createHash, randomBytes, randomUUID } from 'crypto';
import {
  AuditActorType,
  type AuthMeResponseDto,
  type AuthTokenResponseDto,
  ErrorCode,
  UserStatus,
} from '@dmgw/shared';
import { HttpStatus, Inject, Injectable, forwardRef } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import { getEnv } from '../../../core/config/env';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';
import { refreshTokens, users } from '../../../core/infrastructure/database/schema/iam.schema';
import { type AccessTokenPayload } from '../../../core/security/jwt-auth.guard';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { WorkspaceFacade } from '../../workspace/facades/workspace.facade';
import { IamFacade } from '../facades/iam.facade';

export const REFRESH_COOKIE_NAME = 'dmgw_refresh_token';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function parseExpiresInSeconds(spec: string): number {
  const match = /^(\d+)([smhd])$/.exec(spec.trim());
  if (!match) return 900;
  const n = Number(match[1]);
  switch (match[2]) {
    case 's':
      return n;
    case 'm':
      return n * 60;
    case 'h':
      return n * 3600;
    case 'd':
      return n * 86400;
    default:
      return 900;
  }
}

export interface AuthSessionResult {
  body: AuthTokenResponseDto;
  refreshToken: string;
  refreshMaxAgeMs: number;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly database: DatabaseService,
    private readonly jwtService: JwtService,
    private readonly iamFacade: IamFacade,
    private readonly auditFacade: AuditFacade,
    @Inject(forwardRef(() => WorkspaceFacade))
    private readonly workspaceFacade: WorkspaceFacade,
  ) {}

  async login(params: {
    email: string;
    password: string;
    userAgent?: string;
    ipAddress?: string;
    correlationId?: string;
  }): Promise<AuthSessionResult> {
    const emailNormalized = params.email.trim().toLowerCase();
    const env = getEnv();

    const rows = await this.database.db
      .select()
      .from(users)
      .where(sql`LOWER(${users.email}) = ${emailNormalized}`)
      .limit(1);

    const user = rows[0];
    if (!user) {
      throw new AppError(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.UNAUTHORIZED,
        'Invalid email or password.',
      );
    }

    const validPassword = await bcrypt.compare(params.password, user.passwordHash);
    if (!validPassword) {
      throw new AppError(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.UNAUTHORIZED,
        'Invalid email or password.',
      );
    }

    if (user.status === UserStatus.SUSPENDED) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        ErrorCode.USER_SUSPENDED,
        'User account is suspended.',
      );
    }
    if (user.status !== UserStatus.ACTIVE) {
      throw new AppError(HttpStatus.FORBIDDEN, ErrorCode.FORBIDDEN, 'User account is inactive.');
    }

    const rawRefreshToken = randomBytes(48).toString('base64url');
    const tokenHash = hashToken(rawRefreshToken);
    const tokenFamilyId = randomUUID();
    const refreshMaxAgeMs = env.REFRESH_TOKEN_TTL_DAYS * 86400 * 1000;
    const expiresAt = new Date(Date.now() + refreshMaxAgeMs);
    const now = new Date();

    const updatedUser = await this.database.withTransaction(async (tx) => {
      await tx.db.insert(refreshTokens).values({
        userId: user.id,
        tokenHash,
        tokenFamilyId,
        expiresAt,
        userAgent: params.userAgent ?? null,
        ipAddress: params.ipAddress ?? null,
      });

      const updated = await tx.db
        .update(users)
        .set({ lastLoginAt: now, updatedAt: now })
        .where(eq(users.id, user.id))
        .returning();

      await this.auditFacade.recordEvent(
        {
          actorType: AuditActorType.USER,
          actorId: user.id,
          action: 'USER_LOGIN',
          resourceType: 'user',
          resourceId: user.id,
          afterValue: { email: user.email, ipAddress: params.ipAddress ?? null },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      return updated[0]!;
    });

    const expiresInSeconds = parseExpiresInSeconds(env.JWT_ACCESS_EXPIRES_IN);
    const accessToken = await this.signAccessToken(updatedUser.id, updatedUser.email, expiresInSeconds);

    return {
      body: {
        accessToken,
        expiresInSeconds,
        user: this.iamFacade.toUserSummary(updatedUser),
      },
      refreshToken: rawRefreshToken,
      refreshMaxAgeMs,
    };
  }

  /**
   * Refresh Token Rotation + Reuse Attack Detection (HLD-6C, API-1E).
   * If a previously revoked token is presented again, the entire token_family_id is revoked immediately.
   */
  async refresh(params: {
    rawRefreshToken?: string;
    userAgent?: string;
    ipAddress?: string;
    correlationId?: string;
  }): Promise<AuthSessionResult> {
    if (!params.rawRefreshToken) {
      throw new AppError(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.INVALID_REFRESH_TOKEN,
        'Refresh token cookie is missing.',
      );
    }

    const env = getEnv();
    const incomingHash = hashToken(params.rawRefreshToken);

    const outcome = await this.database.withTransaction(async (tx) => {
      const locked = await tx.db.execute<{
        id: string;
        user_id: string;
        token_family_id: string;
        expires_at: Date;
        revoked_at: Date | null;
      }>(sql`
        SELECT id::text, user_id::text, token_family_id, expires_at, revoked_at
        FROM refresh_tokens
        WHERE token_hash = ${incomingHash}
        FOR UPDATE
      `);

      const existing = locked.rows[0];
      if (!existing) {
        return { kind: 'INVALID' as const };
      }

      // REUSE DETECTION: token was already rotated/revoked -> revoke entire token family!
      if (existing.revoked_at !== null) {
        const now = new Date();
        await tx.db
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(
            and(
              eq(refreshTokens.tokenFamilyId, existing.token_family_id),
              isNull(refreshTokens.revokedAt),
            ),
          );

        await this.auditFacade.recordEvent(
          {
            actorType: AuditActorType.SYSTEM,
            systemActorName: 'AUTH_SECURITY',
            action: 'REFRESH_TOKEN_REUSE_DETECTED',
            resourceType: 'user',
            resourceId: existing.user_id,
            afterValue: {
              tokenFamilyId: existing.token_family_id,
              reusedTokenId: existing.id,
            },
            correlationId: params.correlationId ?? null,
          },
          tx,
        );
        return { kind: 'REUSE' as const };
      }

      const now = new Date();
      if (new Date(existing.expires_at) <= now) {
        await tx.db
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(eq(refreshTokens.id, existing.id));
        return { kind: 'EXPIRED' as const };
      }

      const userRows = await tx.db
        .select()
        .from(users)
        .where(eq(users.id, existing.user_id))
        .limit(1);
      const user = userRows[0];
      if (!user || user.status !== UserStatus.ACTIVE) {
        await tx.db
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(
            and(
              eq(refreshTokens.tokenFamilyId, existing.token_family_id),
              isNull(refreshTokens.revokedAt),
            ),
          );
        return {
          kind: user?.status === UserStatus.SUSPENDED ? ('SUSPENDED' as const) : ('INACTIVE' as const),
        };
      }

      const nextRawToken = randomBytes(48).toString('base64url');
      const nextHash = hashToken(nextRawToken);
      const refreshMaxAgeMs = env.REFRESH_TOKEN_TTL_DAYS * 86400 * 1000;
      const nextExpiresAt = new Date(Date.now() + refreshMaxAgeMs);

      const inserted = await tx.db
        .insert(refreshTokens)
        .values({
          userId: user.id,
          tokenHash: nextHash,
          tokenFamilyId: existing.token_family_id,
          expiresAt: nextExpiresAt,
          userAgent: params.userAgent ?? null,
          ipAddress: params.ipAddress ?? null,
        })
        .returning({ id: refreshTokens.id });

      const newTokenId = inserted[0]!.id;

      await tx.db
        .update(refreshTokens)
        .set({
          revokedAt: now,
          replacedByTokenId: newTokenId,
        })
        .where(eq(refreshTokens.id, existing.id));

      return {
        kind: 'OK' as const,
        user,
        nextRawToken,
        refreshMaxAgeMs,
      };
    });

    if (outcome.kind === 'REUSE') {
      throw new AppError(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.REFRESH_TOKEN_REUSE_DETECTED,
        'Refresh token reuse detected. Session family has been revoked.',
      );
    }
    if (outcome.kind === 'INVALID' || outcome.kind === 'EXPIRED') {
      throw new AppError(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.INVALID_REFRESH_TOKEN,
        'Refresh token is invalid or expired.',
      );
    }
    if (outcome.kind === 'SUSPENDED') {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        ErrorCode.USER_SUSPENDED,
        'User account is suspended.',
      );
    }
    if (outcome.kind !== 'OK') {
      throw new AppError(HttpStatus.FORBIDDEN, ErrorCode.FORBIDDEN, 'User account is inactive.');
    }

    const expiresInSeconds = parseExpiresInSeconds(env.JWT_ACCESS_EXPIRES_IN);
    const accessToken = await this.signAccessToken(
      outcome.user.id,
      outcome.user.email,
      expiresInSeconds,
    );

    return {
      body: {
        accessToken,
        expiresInSeconds,
        user: this.iamFacade.toUserSummary(outcome.user),
      },
      refreshToken: outcome.nextRawToken,
      refreshMaxAgeMs: outcome.refreshMaxAgeMs,
    };
  }

  async logout(params: {
    userId: string;
    rawRefreshToken?: string;
    correlationId?: string;
  }): Promise<void> {
    await this.database.withTransaction(async (tx) => {
      if (params.rawRefreshToken) {
        const tokenHash = hashToken(params.rawRefreshToken);
        await tx.db
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(refreshTokens.tokenHash, tokenHash),
              eq(refreshTokens.userId, params.userId),
              isNull(refreshTokens.revokedAt),
            ),
          );
      }

      await this.auditFacade.recordEvent(
        {
          actorType: AuditActorType.USER,
          actorId: params.userId,
          action: 'USER_LOGOUT',
          resourceType: 'user',
          resourceId: params.userId,
          correlationId: params.correlationId ?? null,
        },
        tx,
      );
    });
  }

  async getMe(userId: string): Promise<AuthMeResponseDto> {
    const user = await this.iamFacade.getUserById(userId);
    if (!user) {
      throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'User not found.');
    }

    const [sysRoleIds, memberships] = await Promise.all([
      this.iamFacade.getUserSystemRoleIds(userId),
      this.workspaceFacade.getUserMemberships(userId),
    ]);

    const allRoleIds = new Set<string>(sysRoleIds);
    for (const org of memberships.organizations) {
      for (const rId of org.roleIds) allRoleIds.add(rId);
    }
    for (const proj of memberships.projects) {
      for (const rId of proj.roleIds) allRoleIds.add(rId);
    }

    const [rolesMap, systemPermissions] = await Promise.all([
      this.iamFacade.getRolesByIds(Array.from(allRoleIds)),
      this.iamFacade.getPermissionsForRoleIds(sysRoleIds),
    ]);

    const organizations = await Promise.all(
      memberships.organizations.map(async (org) => ({
        id: org.id,
        code: org.code,
        name: org.name,
        status: org.status,
        roles: org.roleIds
          .map((id) => rolesMap.get(id))
          .filter((r): r is NonNullable<typeof r> => Boolean(r))
          .map((r) => ({ id: r.id, code: r.code, name: r.name })),
        permissions: await this.iamFacade.getPermissionsForRoleIds(org.roleIds),
      })),
    );

    const projects = await Promise.all(
      memberships.projects.map(async (proj) => ({
        id: proj.id,
        organizationId: proj.organizationId,
        code: proj.code,
        name: proj.name,
        status: proj.status,
        roles: proj.roleIds
          .map((id) => rolesMap.get(id))
          .filter((r): r is NonNullable<typeof r> => Boolean(r))
          .map((r) => ({ id: r.id, code: r.code, name: r.name })),
        permissions: await this.iamFacade.getPermissionsForRoleIds(proj.roleIds),
      })),
    );

    return {
      user,
      systemRoles: sysRoleIds
        .map((id) => rolesMap.get(id))
        .filter((r): r is NonNullable<typeof r> => Boolean(r))
        .map((r) => ({ id: r.id, code: r.code, name: r.name })),
      systemPermissions,
      organizations,
      projects,
    };
  }

  private async signAccessToken(
    userId: string,
    email: string,
    expiresInSeconds: number,
  ): Promise<string> {
    const payload: AccessTokenPayload = {
      sub: userId,
      email,
      type: 'access',
    };
    return this.jwtService.signAsync(payload, {
      secret: getEnv().JWT_ACCESS_SECRET,
      expiresIn: expiresInSeconds,
    });
  }
}
