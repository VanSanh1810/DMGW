import { AuditActorType, EntityStatus } from '@dmgw/shared';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../src/core/infrastructure/database/database.service';
import { auditEvents } from '../../src/core/infrastructure/database/schema/audit.schema';
import { organizations } from '../../src/core/infrastructure/database/schema/workspace.schema';
import { AuditFacade } from '../../src/modules/audit/facades/audit.facade';
import { createIsolatedTestDb, type IsolatedTestDb } from './test-db.helper';

describe('Database TransactionContext Atomic Rollback (Integration)', () => {
  let testDb: IsolatedTestDb;
  let dbService: DatabaseService;
  let auditFacade: AuditFacade;

  beforeAll(async () => {
    testDb = await createIsolatedTestDb();
    dbService = new DatabaseService({ connectionString: testDb.databaseUrl });
    auditFacade = new AuditFacade(dbService);
  });

  afterAll(async () => {
    await dbService.onModuleDestroy();
    await testDb.cleanup();
  });

  it('rolls back both domain write and audit event atomically when a later step fails', async () => {
    await expect(
      dbService.withTransaction(async (tx) => {
        const [org] = await tx.db
          .insert(organizations)
          .values({
            code: 'ROLLBACK_ORG',
            name: 'Should Rollback',
            status: EntityStatus.ACTIVE,
            createdBy: testDb.bootstrapAdminId,
          })
          .returning();

        await auditFacade.recordEvent(
          {
            organizationId: org!.id,
            actorType: AuditActorType.USER,
            actorId: testDb.bootstrapAdminId,
            action: 'ORG_ROLLBACK_TEST',
            resourceType: 'organization',
            resourceId: org!.id,
          },
          tx,
        );

        throw new Error('Simulated downstream failure');
      }),
    ).rejects.toThrow('Simulated downstream failure');

    const orgRows = await dbService.db
      .select()
      .from(organizations)
      .where(eq(organizations.code, 'ROLLBACK_ORG'));
    expect(orgRows).toHaveLength(0);

    const auditRows = await dbService.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'ORG_ROLLBACK_TEST'));
    expect(auditRows).toHaveLength(0);
  });
});
