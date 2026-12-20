import { AuditActorType } from '@dmgw/shared';
import { Pool } from 'pg';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

describe('Audit Events Append-Only Trigger (Integration)', () => {
  let testDb: IsolatedTestDb;
  let pool: Pool;

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    pool = new Pool({ connectionString: testDb.databaseUrl });
  });

  afterAll(async () => {
    await pool.end();
    await testDb.cleanup();
  });

  it('blocks UPDATE and DELETE on audit_events via PostgreSQL trigger trg_audit_events_append_only', async () => {
    const insertRes = await pool.query<{ id: string }>(
      `INSERT INTO audit_events (actor_type, system_actor_name, action, resource_type)
       VALUES ($1, $2, $3, $4)
       RETURNING id::text`,
      [AuditActorType.SYSTEM, 'TEST_HARNESS', 'TEST_APPEND_ONLY', 'system'],
    );
    const eventId = insertRes.rows[0]!.id;

    await expect(
      pool.query(`UPDATE audit_events SET action = 'TAMPERED' WHERE id = $1`, [eventId]),
    ).rejects.toThrow(/append-only/i);

    await expect(pool.query(`DELETE FROM audit_events WHERE id = $1`, [eventId])).rejects.toThrow(
      /append-only/i,
    );

    const checkRes = await pool.query<{ action: string }>(
      `SELECT action FROM audit_events WHERE id = $1`,
      [eventId],
    );
    expect(checkRes.rows[0]?.action).toBe('TEST_APPEND_ONLY');
  });
});
