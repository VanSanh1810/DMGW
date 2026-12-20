import { type ArtifactCleanupReason, ArtifactCleanupStatus } from '@dmgw/shared';
import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { and, asc, eq, lte } from 'drizzle-orm';
import { DatabaseService, type TransactionContext } from '../database/database.service';
import { pendingArtifactCleanups } from '../database/schema/infra.schema';
import { S3Service } from './s3.module';

@Injectable()
export class ArtifactCleanupService {
  constructor(
    private readonly database: DatabaseService,
    @Inject(forwardRef(() => S3Service))
    private readonly s3Service: S3Service,
  ) {}

  async recordPendingCleanup(
    params: {
      bucket?: string;
      s3Key: string;
      reasonType: ArtifactCleanupReason;
      lastError?: string | null;
    },
    tx?: TransactionContext,
  ): Promise<string> {
    const db = this.database.executor(tx);
    const [inserted] = await db
      .insert(pendingArtifactCleanups)
      .values({
        bucket: params.bucket ?? this.s3Service.bucket,
        s3Key: params.s3Key,
        reasonType: params.reasonType,
        status: ArtifactCleanupStatus.PENDING,
        lastError: params.lastError ?? null,
      })
      .returning({ id: pendingArtifactCleanups.id });

    if (!inserted) {
      throw new Error(`Failed to record pending artifact cleanup for key: ${params.s3Key}`);
    }
    return inserted.id;
  }

  async sweepPendingCleanups(
    limit = 50,
  ): Promise<{ cleaned: number; failed: number; deadLettered: number }> {
    const now = new Date();
    const dueRows = await this.database.db
      .select()
      .from(pendingArtifactCleanups)
      .where(
        and(
          eq(pendingArtifactCleanups.status, ArtifactCleanupStatus.PENDING),
          lte(pendingArtifactCleanups.nextRetryAt, now),
        ),
      )
      .orderBy(asc(pendingArtifactCleanups.nextRetryAt), asc(pendingArtifactCleanups.id))
      .limit(limit);

    let cleaned = 0;
    let failed = 0;
    let deadLettered = 0;

    for (const row of dueRows) {
      try {
        await this.s3Service.deleteObject(row.s3Key, row.bucket);
        await this.database.db
          .update(pendingArtifactCleanups)
          .set({
            status: ArtifactCleanupStatus.CLEANED,
            cleanedAt: new Date(),
            lastError: null,
          })
          .where(eq(pendingArtifactCleanups.id, row.id));
        cleaned += 1;
      } catch (err) {
        const nextRetryCount = row.retryCount + 1;
        const isDeadLetter = nextRetryCount >= row.maxRetries;
        const backoffMs = Math.min(3_600_000, 60_000 * 2 ** (nextRetryCount - 1));
        const errorMessage = err instanceof Error ? err.message : String(err);

        await this.database.db
          .update(pendingArtifactCleanups)
          .set({
            retryCount: nextRetryCount,
            status: isDeadLetter
              ? ArtifactCleanupStatus.DEAD_LETTER
              : ArtifactCleanupStatus.PENDING,
            nextRetryAt: isDeadLetter ? row.nextRetryAt : new Date(Date.now() + backoffMs),
            lastError: errorMessage.slice(0, 2000),
          })
          .where(eq(pendingArtifactCleanups.id, row.id));

        if (isDeadLetter) {
          deadLettered += 1;
        } else {
          failed += 1;
        }
      }
    }

    return { cleaned, failed, deadLettered };
  }
}
