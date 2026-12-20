/**
 * Module ownership: reconciliation (2 tables — Database Design §2)
 * Owned tables:
 *   - reconciliations
 *   - reconciliation_conflicts
 *
 * STRICT FACADE BOUNDARY: Other modules MUST NOT import tables from reconciliation.schema.ts directly.
 * All cross-module reads/writes go through ReconciliationFacade with optional TransactionContext.
 */
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';

@Injectable()
export class ReconciliationFacade {
  constructor(readonly database: DatabaseService) {}
}
