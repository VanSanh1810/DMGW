/**
 * PROTECTED CORE FILE — DuckDB isolation adapters (HLD-1B).
 * - DuckDbHttpfsService: Stateless in-memory DuckDB + httpfs for API Server Parquet reads.
 * - DuckDbEphemeralFactory: Isolated per-job in-memory DuckDB for Worker with OS-native temp_directory
 *   using path.join(os.tmpdir(), 'dmgw-jobs', jobId) and guaranteed cleanup in finally.
 */
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { type DuckDBConnection, DuckDBInstance } from '@duckdb/node-api';
import { Global, Injectable, Module } from '@nestjs/common';
import { getEnv } from '../../config/env';

function escapeSqlLiteral(val: string): string {
  return val.replace(/'/g, "''");
}

@Injectable()
export class DuckDbHttpfsService {
  private httpfsInitialized = false;

  /**
   * Opens a stateless in-memory DuckDB connection configured for S3/MinIO httpfs access.
   * Caller executes query inside `fn` and connection + instance are always closed in `finally`.
   */
  async withHttpfsConnection<T>(
    fn: (conn: DuckDBConnection) => Promise<T>,
    options: { loadHttpfs?: boolean } = { loadHttpfs: true },
  ): Promise<T> {
    const env = getEnv();
    const instance = await DuckDBInstance.create(':memory:');
    const conn = await instance.connect();
    try {
      if (options.loadHttpfs) {
        await this.configureS3(conn, env);
      }
      return await fn(conn);
    } finally {
      conn.closeSync();
      instance.closeSync();
    }
  }

  private async configureS3(
    conn: DuckDBConnection,
    env: ReturnType<typeof getEnv>,
  ): Promise<void> {
    const endpointUrl = new URL(env.S3_ENDPOINT);
    const endpointHostPort = endpointUrl.host;
    const useSsl = endpointUrl.protocol === 'https:';

    if (!this.httpfsInitialized) {
      try {
        await conn.run('LOAD httpfs;');
      } catch {
        await conn.run('INSTALL httpfs; LOAD httpfs;');
      }
      this.httpfsInitialized = true;
    } else {
      await conn.run('LOAD httpfs;');
    }

    await conn.run(`SET s3_endpoint='${escapeSqlLiteral(endpointHostPort)}';`);
    await conn.run(`SET s3_region='${escapeSqlLiteral(env.S3_REGION)}';`);
    await conn.run(`SET s3_access_key_id='${escapeSqlLiteral(env.S3_ACCESS_KEY)}';`);
    await conn.run(`SET s3_secret_access_key='${escapeSqlLiteral(env.S3_SECRET_KEY)}';`);
    await conn.run(`SET s3_url_style='${env.S3_FORCE_PATH_STYLE ? 'path' : 'vhost'}';`);
    await conn.run(`SET s3_use_ssl=${useSsl ? 'true' : 'false'};`);
  }

  async queryRows(sqlText: string, options: { loadHttpfs?: boolean } = { loadHttpfs: false }) {
    return this.withHttpfsConnection(async (conn) => {
      const reader = await conn.runAndReadAll(sqlText);
      return reader.getRowObjectsJson();
    }, options);
  }

  async healthCheck(): Promise<{ ok: boolean; latencyMs: number; message?: string }> {
    const start = Date.now();
    try {
      const rows = await this.queryRows('SELECT 1 AS ok', { loadHttpfs: false });
      const ok = Array.isArray(rows) && rows.length === 1;
      return { ok, latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'DuckDB check failed',
      };
    }
  }
}

export interface EphemeralDuckDbContext {
  conn: DuckDBConnection;
  jobDir: string;
  tempDir: string;
}

@Injectable()
export class DuckDbEphemeralFactory {
  getJobDir(jobId: string): string {
    const safeId = jobId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(os.tmpdir(), 'dmgw-jobs', safeId);
  }

  /**
   * Creates an isolated per-job in-memory DuckDB instance with memory_limit & OS-native temp_directory.
   * Guarantees closing DuckDB and recursively removing the job temp directory inside `finally`.
   */
  async runWithEphemeralDb<T>(
    jobId: string,
    fn: (ctx: EphemeralDuckDbContext) => Promise<T>,
    memoryLimit?: string,
  ): Promise<T> {
    const env = getEnv();
    const jobDir = this.getJobDir(jobId);
    const tempDir = path.join(jobDir, 'duckdb');
    await fs.mkdir(tempDir, { recursive: true });

    const limit = memoryLimit ?? env.DUCKDB_WORKER_MEMORY_LIMIT;
    const instance = await DuckDBInstance.create(':memory:');
    const conn = await instance.connect();
    try {
      await conn.run(`SET memory_limit='${escapeSqlLiteral(limit)}';`);
      await conn.run(`SET temp_directory='${escapeSqlLiteral(tempDir.replace(/\\/g, '/'))}';`);
      return await fn({ conn, jobDir, tempDir });
    } finally {
      conn.closeSync();
      instance.closeSync();
      await fs.rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

@Global()
@Module({
  providers: [DuckDbHttpfsService, DuckDbEphemeralFactory],
  exports: [DuckDbHttpfsService, DuckDbEphemeralFactory],
})
export class DuckDbModule {}
