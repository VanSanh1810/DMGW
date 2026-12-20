import { createHash } from 'crypto';
import { ErrorCode, IdempotencyStatus } from '@dmgw/shared';
import {
  CallHandler,
  ExecutionContext,
  Global,
  HttpStatus,
  Inject,
  Injectable,
  Module,
  NestInterceptor,
  Optional,
  SetMetadata,
  UseInterceptors,
  applyDecorators,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq, lte } from 'drizzle-orm';
import { type Response } from 'express';
import { Observable, from, of } from 'rxjs';
import { catchError, mergeMap } from 'rxjs/operators';
import { AppError } from '../../common/app-error';
import { type RequestWithContext } from '../../common/correlation-id.middleware';
import { DatabaseService, type TransactionContext } from '../database/database.service';
import { idempotencyKeys } from '../database/schema/infra.schema';

export const IDEMPOTENCY_TTL_RESOLVER = Symbol('IDEMPOTENCY_TTL_RESOLVER');
export const IDEMPOTENT_META_KEY = 'dmgw:idempotent';

export interface IdempotencyTtlResolver {
  getIdempotencyTtlHours(): Promise<number>;
}

export interface IdempotentOptions {
  required?: boolean;
}

export function Idempotent(options: IdempotentOptions = { required: true }) {
  return applyDecorators(
    SetMetadata(IDEMPOTENT_META_KEY, options),
    UseInterceptors(IdempotencyInterceptor),
  );
}

export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalizeJson(v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeJson(v)}`).join(',')}}`;
}

export function hashRequestPayload(payload: unknown): string {
  return createHash('sha256').update(canonicalizeJson(payload)).digest('hex');
}

export type BeginIdempotencyResult =
  | { kind: 'PROCEED'; recordId: string }
  | { kind: 'REPLAY'; responseStatus: number; responseBody: unknown };

@Injectable()
export class IdempotencyService {
  constructor(
    private readonly database: DatabaseService,
    @Optional()
    @Inject(IDEMPOTENCY_TTL_RESOLVER)
    private ttlResolver?: IdempotencyTtlResolver,
  ) {}

  registerTtlResolver(resolver: IdempotencyTtlResolver): void {
    this.ttlResolver = resolver;
  }

  async begin(params: {
    idempotencyKey: string;
    actorId: string;
    method: string;
    endpoint: string;
    payload: unknown;
  }): Promise<BeginIdempotencyResult> {
    if (!params.idempotencyKey || params.idempotencyKey.length > 128) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Idempotency-Key must be between 1 and 128 characters.',
      );
    }

    const requestHash = hashRequestPayload(params.payload);
    const ttlHours = this.ttlResolver ? await this.ttlResolver.getIdempotencyTtlHours() : 24;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000);

    return this.database.withTransaction(async (tx) => {
      const existing = await tx.db
        .select()
        .from(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.idempotencyKey, params.idempotencyKey),
            eq(idempotencyKeys.actorId, params.actorId),
            eq(idempotencyKeys.method, params.method),
            eq(idempotencyKeys.endpoint, params.endpoint),
          ),
        )
        .limit(1);

      const found = existing[0];
      if (found) {
        if (found.expiresAt <= now) {
          await tx.db.delete(idempotencyKeys).where(eq(idempotencyKeys.id, found.id));
        } else {
          if (found.requestHash !== requestHash) {
            throw new AppError(
              HttpStatus.CONFLICT,
              ErrorCode.IDEMPOTENCY_PAYLOAD_MISMATCH,
              'Idempotency-Key was already used with a different request payload.',
            );
          }
          if (found.status === IdempotencyStatus.IN_PROGRESS) {
            throw new AppError(
              HttpStatus.CONFLICT,
              ErrorCode.IDEMPOTENCY_IN_PROGRESS,
              'A request with this Idempotency-Key is currently in progress.',
            );
          }
          return {
            kind: 'REPLAY',
            responseStatus: found.responseStatus ?? HttpStatus.OK,
            responseBody: found.responseBody,
          };
        }
      }

      const inserted = await tx.db
        .insert(idempotencyKeys)
        .values({
          idempotencyKey: params.idempotencyKey,
          actorId: params.actorId,
          method: params.method,
          endpoint: params.endpoint,
          requestHash,
          status: IdempotencyStatus.IN_PROGRESS,
          expiresAt,
        })
        .returning({ id: idempotencyKeys.id });

      return { kind: 'PROCEED', recordId: inserted[0]!.id };
    });
  }

  /**
   * Marks an idempotency record COMPLETED inside the caller's DB transaction (atomic dual-write elimination).
   */
  async markCompleted(
    recordId: string,
    responseStatus: number,
    responseBody: unknown,
    tx?: TransactionContext,
  ): Promise<void> {
    const db = this.database.executor(tx);
    await db
      .update(idempotencyKeys)
      .set({
        status: IdempotencyStatus.COMPLETED,
        responseStatus,
        responseBody: responseBody ?? null,
        updatedAt: new Date(),
      })
      .where(eq(idempotencyKeys.id, recordId));
  }

  /**
   * Releases IN_PROGRESS lock when a 5xx infrastructure error occurs so client can retry safely.
   */
  async releaseInProgress(recordId: string): Promise<void> {
    await this.database.db
      .delete(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.id, recordId),
          eq(idempotencyKeys.status, IdempotencyStatus.IN_PROGRESS),
        ),
      );
  }

  async cleanupExpiredKeys(now = new Date()): Promise<number> {
    const deleted = await this.database.db
      .delete(idempotencyKeys)
      .where(lte(idempotencyKeys.expiresAt, now))
      .returning({ id: idempotencyKeys.id });
    return deleted.length;
  }
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly idempotencyService: IdempotencyService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const opts = this.reflector.getAllAndOverride<IdempotentOptions>(IDEMPOTENT_META_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!opts) {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req = http.getRequest<RequestWithContext>();
    const res = http.getResponse<Response>();

    const rawHeader = req.headers['idempotency-key'];
    const idempotencyKey = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (!idempotencyKey) {
      if (opts.required !== false) {
        throw new AppError(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Idempotency-Key header is required for this endpoint.',
        );
      }
      return next.handle();
    }

    if (!req.actor?.userId) {
      throw new AppError(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'Authentication required');
    }

    const endpoint = req.originalUrl.split('?')[0] ?? req.url;

    return from(
      this.idempotencyService.begin({
        idempotencyKey,
        actorId: req.actor.userId,
        method: req.method.toUpperCase(),
        endpoint,
        payload: req.body ?? null,
      }),
    ).pipe(
      mergeMap((result) => {
        if (result.kind === 'REPLAY') {
          res.status(result.responseStatus);
          return of(result.responseBody);
        }

        req.idempotencyRecordId = result.recordId;
        req.idempotencyFinalized = false;

        return next.handle().pipe(
          mergeMap((data) => {
            if (req.idempotencyFinalized) {
              return of(data);
            }
            const envelope =
              typeof data === 'object' &&
              data !== null &&
              'data' in data &&
              Object.keys(data as Record<string, unknown>).every((k) => k === 'data' || k === 'meta')
                ? data
                : { data };
            return from(
              this.idempotencyService.markCompleted(result.recordId, res.statusCode, envelope),
            ).pipe(mergeMap(() => of(data)));
          }),
          catchError((err: unknown) => {
            const status =
              err instanceof AppError
                ? err.getStatus()
                : typeof (err as { getStatus?: () => number })?.getStatus === 'function'
                  ? (err as { getStatus: () => number }).getStatus()
                  : HttpStatus.INTERNAL_SERVER_ERROR;

            // Release IN_PROGRESS on 5xx or client validation failure so client isn't stuck
            return from(
              status >= 500 || status >= 400
                ? this.idempotencyService.releaseInProgress(result.recordId)
                : Promise.resolve(),
            ).pipe(
              mergeMap(() => {
                throw err;
              }),
            );
          }),
        );
      }),
    );
  }
}

@Global()
@Module({
  providers: [IdempotencyService, IdempotencyInterceptor],
  exports: [IdempotencyService, IdempotencyInterceptor],
})
export class IdempotencyModule {}
