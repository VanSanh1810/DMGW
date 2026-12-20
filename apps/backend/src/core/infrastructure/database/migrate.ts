import * as path from 'path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { getEnv } from '../../config/env';

export async function runMigrations(databaseUrl?: string): Promise<void> {
  const url = databaseUrl ?? getEnv().DATABASE_URL;
  const migrationsFolder = path.resolve(__dirname, '../../../../drizzle');
  const pool = new Pool({ connectionString: url });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  runMigrations()
    .then(() => {
      console.log('[db:migrate] Migrations applied successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[db:migrate] Migration failed:', err);
      process.exit(1);
    });
}
