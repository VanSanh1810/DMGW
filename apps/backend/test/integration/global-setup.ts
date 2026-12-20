import { Pool } from 'pg';
import { getEnv } from '../../src/core/config/env';
import { runMigrations } from '../../src/core/infrastructure/database/migrate';

export const TEMPLATE_DB_NAME = 'dmgw_test_template';

export function buildTestDbUrl(adminUrl: string, dbName: string): string {
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  return url.toString();
}

export default async function globalSetup(): Promise<void> {
  const env = getEnv();
  const adminUrl =
    env.TEST_DATABASE_ADMIN_URL ??
    'postgresql://dmgw_test:dmgw_test_password@localhost:5435/postgres';

  const adminPool = new Pool({ connectionString: adminUrl });
  try {
    await adminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [TEMPLATE_DB_NAME],
    );
    await adminPool.query(`DROP DATABASE IF EXISTS "${TEMPLATE_DB_NAME}" WITH (FORCE)`);
    await adminPool.query(`CREATE DATABASE "${TEMPLATE_DB_NAME}"`);
  } finally {
    await adminPool.end();
  }

  const templateUrl = buildTestDbUrl(adminUrl, TEMPLATE_DB_NAME);
  await runMigrations(templateUrl);

  // Terminate any lingering connections so CREATE DATABASE ... TEMPLATE works cleanly
  const cleanupPool = new Pool({ connectionString: adminUrl });
  try {
    await cleanupPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [TEMPLATE_DB_NAME],
    );
  } finally {
    await cleanupPool.end();
  }
}
