/**
 * Module ownership: versioning (3 tables — Database Design §2)
 * Owned tables:
 *   - dataset_versions
 *   - deliveries
 *   - delivery_artifacts
 *
 * STRICT FACADE BOUNDARY: Other modules MUST NOT import tables from versioning.schema.ts directly.
 * SM-3C MVP GUARD: Never insert dataset_versions with status IN ('DRAFT', 'VALIDATING') in MVP;
 * every DatasetVersion is created directly as PUBLISHED inside an atomic commit transaction.
 */
import { DatasetVersionStatus, ErrorCode } from '@dmgw/shared';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppError } from '../../../core/common/app-error';
import { DatabaseService } from '../../../core/infrastructure/database/database.service';

@Injectable()
export class VersioningFacade {
  constructor(readonly database: DatabaseService) {}

  /** Enforces SM-3C: MVP forbids creating DatasetVersion rows in DRAFT or VALIDATING status. */
  assertMvpDatasetVersionStatus(status: DatasetVersionStatus): void {
    if (status === DatasetVersionStatus.DRAFT || status === DatasetVersionStatus.VALIDATING) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ErrorCode.INVALID_STATE_TRANSITION,
        `SM-3C guard: status '${status}' is reserved and cannot be persisted on dataset_versions in MVP.`,
      );
    }
  }
}
