/**
 * PROTECTED CORE FILE — Database connection & Unit of Work (TransactionContext).
 * Supports sharing a single PostgreSQL transaction across Domain Service Facades
 * and native SELECT ... FOR UPDATE row-level locking (HLD-2B, HLD-4A).
 */
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import { getEnv } from '../../config/env';
import * as schema from './schema';

export type DrizzleDb = NodePgDatabase<typeof schema>;
export type TransactionClient = Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];
export type DbExecutor = DrizzleDb | TransactionClient;

/**
 * Unit of Work handle passed through Facades (`tx?: TransactionContext`).
 * Modules use `tx ? tx.db : this.database.db` so multi-module operations commit or rollback atomically.
 */
export interface TransactionContext {
  readonly db: TransactionClient;
}

export const DATABASE_URL_OVERRIDE = Symbol('DATABASE_URL_OVERRIDE');

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  readonly pool: Pool;
  readonly db: DrizzleDb;

  constructor(poolConfig?: PoolConfig) {
    const connectionString = poolConfig?.connectionString ?? getEnv().DATABASE_URL;
    this.pool = new Pool({
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ...poolConfig,
      connectionString,
    });
    this.db = drizzle(this.pool, { schema });
  }

  executor(tx?: TransactionContext): DbExecutor {
    return tx ? tx.db : this.db;
  }

  /**
   * Executes `fn` inside a PostgreSQL transaction.
   * If `existingTx` is already provided, reuses it so nested Facade calls stay in one transaction.
   */
  async withTransaction<T>(
    fn: (tx: TransactionContext) => Promise<T>,
    existingTx?: TransactionContext,
  ): Promise<T> {
    if (existingTx) {
      return fn(existingTx);
    }
    return this.db.transaction(async (trx) => fn({ db: trx }));
  }

  /**
   * Native PostgreSQL row-level lock on `datasets` ordered by `id ASC` to prevent deadlocks (HLD-4A).
   */
  async lockDatasetsForUpdate(
    datasetIds: string[],
    tx: TransactionContext,
  ): Promise<
    Array<{
      id: string;
      currentVersionId: string | null;
      activeSchemaVersionId: string | null;
      pendingCommitId: string | null;
      lockExpiresAt: Date | null;
    }>
  > {
    if (datasetIds.length === 0) return [];
    const sortedUnique = Array.from(new Set(datasetIds)).sort((a, b) =>
      BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0,
    );
    const idArrayParam = `{${sortedUnique.join(',')}}`;
    const result = await tx.db.execute<{
      id: string;
      current_version_id: string | null;
      active_schema_version_id: string | null;
      pending_commit_id: string | null;
      lock_expires_at: Date | null;
    }>(sql`
      SELECT id::text, current_version_id::text, active_schema_version_id::text, pending_commit_id, lock_expires_at
      FROM datasets
      WHERE id = ANY(${idArrayParam}::bigint[])
      ORDER BY id ASC
      FOR UPDATE
    `);

    return result.rows.map((r) => ({
      id: r.id,
      currentVersionId: r.current_version_id,
      activeSchemaVersionId: r.active_schema_version_id,
      pendingCommitId: r.pending_commit_id,
      lockExpiresAt: r.lock_expires_at,
    }));
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs: number; message?: string }> {
    const start = Date.now();
    try {
      await this.pool.query('SELECT 1');
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'PostgreSQL connection failed',
      };
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
