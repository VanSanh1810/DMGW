import {
  AuditActorType,
  type CreateUserRequestDto,
  ErrorCode,
  RbacScope,
  type UpdateUserRequestDto,
  UserStatus,
  type UserSummaryDto,
} from '@dmgw/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { type SQL, and, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { AppError } from '../../../core/common/app-error';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  refreshTokens,
  userSystemRoles,
  users,
} from '../../../core/infrastructure/database/schema/iam.schema';
import { AuditFacade } from '../../audit/facades/audit.facade';
import { IamFacade } from '../facades/iam.facade';

@Injectable()
export class UsersService {
  constructor(
    private readonly database: DatabaseService,
    private readonly iamFacade: IamFacade,
    private readonly auditFacade: AuditFacade,
  ) {}

  async listUsers(params: {
    page: number;
    limit: number;
    status?: UserStatus;
    search?: string;
  }): Promise<{ items: UserSummaryDto[]; total: number }> {
    const conditions: SQL[] = [];
    if (params.status) {
      conditions.push(eq(users.status, params.status));
    }
    if (params.search?.trim()) {
      const pattern = `%${params.search.trim()}%`;
      conditions.push(or(ilike(users.email, pattern), ilike(users.fullName, pattern))!);
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const offset = (params.page - 1) * params.limit;

    const [rows, countRows] = await Promise.all([
      this.database.db
        .select()
        .from(users)
        .where(where)
        .orderBy(desc(users.createdAt), desc(users.id))
        .limit(params.limit)
        .offset(offset),
      this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(users)
        .where(where),
    ]);

    const items = await this.attachSystemRoles(
      rows.map((r) => this.iamFacade.toUserSummary(r)),
    );
    return {
      items,
      total: countRows[0]?.count ?? 0,
    };
  }

  async createUser(params: {
    dto: CreateUserRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<UserSummaryDto> {
    const emailNormalized = params.dto.email.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(params.dto.password, 10);

    return this.database.withTransaction(async (tx) => {
      const existing = await tx.db
        .select({ id: users.id })
        .from(users)
        .where(sql`LOWER(${users.email}) = ${emailNormalized}`)
        .limit(1);
      if (existing.length > 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ErrorCode.DUPLICATE_RESOURCE_CODE,
          `A user with email '${emailNormalized}' already exists.`,
        );
      }

      if (params.dto.systemRoleIds && params.dto.systemRoleIds.length > 0) {
        await this.iamFacade.validateRolesForScope(
          params.dto.systemRoleIds,
          RbacScope.SYSTEM,
          tx,
        );
      }

      const inserted = await tx.db
        .insert(users)
        .values({
          email: emailNormalized,
          passwordHash,
          fullName: params.dto.fullName.trim(),
          status: UserStatus.ACTIVE,
        })
        .returning();
      const created = inserted[0]!;

      if (params.dto.systemRoleIds && params.dto.systemRoleIds.length > 0) {
        for (const roleId of Array.from(new Set(params.dto.systemRoleIds))) {
          await tx.db.insert(userSystemRoles).values({
            userId: created.id,
            roleId,
            assignedBy: params.actorId,
          });
        }
      }

      await this.auditFacade.recordEvent(
        {
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'USER_CREATED',
          resourceType: 'user',
          resourceId: created.id,
          afterValue: {
            email: created.email,
            fullName: created.fullName,
            status: created.status,
            systemRoleIds: params.dto.systemRoleIds ?? [],
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      const [withRoles] = await this.attachSystemRoles([this.iamFacade.toUserSummary(created)], tx);
      return withRoles!;
    });
  }

  async updateUser(params: {
    userId: string;
    dto: UpdateUserRequestDto;
    actorId: string;
    correlationId?: string;
  }): Promise<UserSummaryDto> {
    return this.database.withTransaction(async (tx) => {
      const existingRows = await tx.db
        .select()
        .from(users)
        .where(eq(users.id, params.userId))
        .limit(1);
      const existing = existingRows[0];
      if (!existing) {
        throw new AppError(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, 'User not found.');
      }

      if (params.dto.systemRoleIds !== undefined) {
        await this.iamFacade.validateRolesForScope(
          params.dto.systemRoleIds,
          RbacScope.SYSTEM,
          tx,
        );
      }

      const now = new Date();
      const nextStatus = params.dto.status ?? (existing.status as UserStatus);
      const nextFullName = params.dto.fullName?.trim() ?? existing.fullName;

      const updatedRows = await tx.db
        .update(users)
        .set({
          fullName: nextFullName,
          status: nextStatus,
          updatedAt: now,
        })
        .where(eq(users.id, params.userId))
        .returning();
      const updated = updatedRows[0]!;

      // API Spec §3.2: Locking/suspending an account automatically revokes all active refresh tokens
      if (nextStatus !== UserStatus.ACTIVE) {
        await tx.db
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(and(eq(refreshTokens.userId, params.userId), isNull(refreshTokens.revokedAt)));
      }

      if (params.dto.systemRoleIds !== undefined) {
        await tx.db.delete(userSystemRoles).where(eq(userSystemRoles.userId, params.userId));
        for (const roleId of Array.from(new Set(params.dto.systemRoleIds))) {
          await tx.db.insert(userSystemRoles).values({
            userId: params.userId,
            roleId,
            assignedBy: params.actorId,
          });
        }
      }

      await this.auditFacade.recordEvent(
        {
          actorType: AuditActorType.USER,
          actorId: params.actorId,
          action: 'USER_UPDATED',
          resourceType: 'user',
          resourceId: updated.id,
          beforeValue: {
            fullName: existing.fullName,
            status: existing.status,
          },
          afterValue: {
            fullName: updated.fullName,
            status: updated.status,
            ...(params.dto.systemRoleIds !== undefined
              ? { systemRoleIds: params.dto.systemRoleIds }
              : {}),
          },
          correlationId: params.correlationId ?? null,
        },
        tx,
      );

      const [withRoles] = await this.attachSystemRoles([this.iamFacade.toUserSummary(updated)], tx);
      return withRoles!;
    });
  }

  private async attachSystemRoles(
    summaries: UserSummaryDto[],
    tx?: TransactionContext,
  ): Promise<UserSummaryDto[]> {
    if (summaries.length === 0) return summaries;
    const db = this.database.executor(tx);
    const userIds = summaries.map((u) => u.id);
    const assignments = await db
      .select({ userId: userSystemRoles.userId, roleId: userSystemRoles.roleId })
      .from(userSystemRoles)
      .where(inArray(userSystemRoles.userId, userIds));

    const roleMap = await this.iamFacade.getRolesByIds(
      assignments.map((a) => a.roleId),
      tx,
    );
    const byUser = new Map<string, Array<{ id: string; code: string; name: string }>>();
    for (const a of assignments) {
      const role = roleMap.get(a.roleId);
      if (!role) continue;
      const list = byUser.get(a.userId) ?? [];
      list.push({ id: role.id, code: role.code, name: role.name });
      byUser.set(a.userId, list);
    }

    return summaries.map((u) => ({
      ...u,
      systemRoles: byUser.get(u.id) ?? [],
    }));
  }
}
