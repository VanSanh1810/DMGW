import { randomBytes } from 'crypto';
import { type INestApplication, type Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { Pool } from 'pg';
import { AppModule } from '../../src/app.module';
import { getEnv } from '../../src/core/config/env';
import { DatabaseService } from '../../src/core/infrastructure/database/database.service';
import { seedDatabase } from '../../src/core/infrastructure/database/seed';
import { TEMPLATE_DB_NAME, buildTestDbUrl } from './global-setup';

export interface IsolatedTestDb {
  dbName: string;
  databaseUrl: string;
  bootstrapAdminId: string;
  cleanup: () => Promise<void>;
}

/**
 * Clones `dmgw_test_template` on the RAM-backed `postgres-test` instance into a unique DB per suite.
 * Guarantees 100% isolation for parallel Jest workers and Swarm Test Agents.
 */
export async function createIsolatedTestDb(options: { seed?: boolean } = { seed: true }): Promise<IsolatedTestDb> {
  const env = getEnv();
  const adminUrl =
    env.TEST_DATABASE_ADMIN_URL ??
    'postgresql://dmgw_test:dmgw_test_password@localhost:5435/postgres';

  const workerId = process.env.JEST_WORKER_ID ?? '1';
  const uid = randomBytes(4).toString('hex');
  const dbName = `test_w${workerId}_${uid}`;

  const adminPool = new Pool({ connectionString: adminUrl });
  try {
    // Retry briefly on PG 55006 (template locked by concurrent worker cloning)
    for (let attempt = 1; attempt <= 8; attempt += 1) {
      try {
        await adminPool.query(
          `CREATE DATABASE "${dbName}" TEMPLATE "${TEMPLATE_DB_NAME}"`,
        );
        break;
      } catch (err) {
        const pgCode = (err as { code?: string })?.code;
        if (pgCode === '55006' && attempt < 8) {
          await new Promise((r) => setTimeout(r, 150 * attempt));
          continue;
        }
        throw err;
      }
    }
  } finally {
    await adminPool.end();
  }

  const databaseUrl = buildTestDbUrl(adminUrl, dbName);

  // Offset transformation_runs.id per cloned DB so parallel Jest workers never collide on shared Redis `dmgw:exec-test:{runId}` keys.
  const runSeqStart = (Number(BigInt(`0x${uid}`) % 500_000n) + 1) * 1000;
  const seqPool = new Pool({ connectionString: databaseUrl });
  try {
    await seqPool.query(
      `SELECT setval(pg_get_serial_sequence('transformation_runs', 'id'), $1, false)`,
      [runSeqStart],
    );
  } finally {
    await seqPool.end();
  }

  let bootstrapAdminId = '';
  if (options.seed !== false) {
    const seedRes = await seedDatabase({ databaseUrl });
    bootstrapAdminId = seedRes.bootstrapAdminId;
  }

  return {
    dbName,
    databaseUrl,
    bootstrapAdminId,
    cleanup: async () => {
      const dropPool = new Pool({ connectionString: adminUrl });
      try {
        await dropPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      } finally {
        await dropPool.end();
      }
    },
  };
}

export async function createTestApiApp(
  databaseUrl: string,
  extraControllers: Type<unknown>[] = [],
): Promise<INestApplication> {
  const moduleBuilder = Test.createTestingModule({
    imports: [AppModule],
    controllers: extraControllers,
  })
    .overrideProvider(DatabaseService)
    .useFactory({
      factory: () => new DatabaseService({ connectionString: databaseUrl }),
    });

  const moduleRef = await moduleBuilder.compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());
  await app.init();
  return app;
}
