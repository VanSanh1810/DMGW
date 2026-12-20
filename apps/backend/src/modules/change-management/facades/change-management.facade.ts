/**
 * Module ownership: change-management (6 tables — Database Design §2)
 * Owned tables:
 *   - change_requests
 *   - change_request_items
 *   - cr_delete_decisions
 *   - change_sets
 *   - change_set_members
 *   - approvals
 *
 * STRICT FACADE BOUNDARY: Other modules MUST NOT import tables from change-management.schema.ts directly.
 * All cross-module reads/writes go through ChangeManagementFacade with optional TransactionContext.
 */
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';

@Injectable()
export class ChangeManagementFacade {
  constructor(readonly database: DatabaseService) {}
}
