/**
 * Module ownership: intake (3 tables — Database Design §2)
 * Owned tables:
 *   - data_batches
 *   - data_batch_profiles
 *   - validation_runs
 *
 * STRICT FACADE BOUNDARY: Other modules MUST NOT import tables from intake.schema.ts directly.
 * All cross-module reads/writes go through IntakeFacade with optional TransactionContext.
 */
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';

@Injectable()
export class IntakeFacade {
  constructor(readonly database: DatabaseService) {}
}
