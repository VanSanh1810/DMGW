/**
 * Module ownership: dataset (6 tables — Database Design §2)
 * Owned tables:
 *   - datasets
 *   - data_sources
 *   - dataset_schema_versions
 *   - validation_rules
 *   - validation_rule_versions
 *   - schema_version_validation_rules
 *
 * STRICT FACADE BOUNDARY: Other modules MUST NOT import tables from dataset.schema.ts directly.
 * All cross-module reads/writes go through DatasetFacade with optional TransactionContext.
 */
import { Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import {
  DatabaseService,
  type TransactionContext,
} from '../../../core/infrastructure/database/database.service';
import {
  dataSources,
  datasets,
} from '../../../core/infrastructure/database/schema/dataset.schema';

@Injectable()
export class DatasetFacade {
  constructor(private readonly database: DatabaseService) {}

  async countByProject(projectId: string, tx?: TransactionContext): Promise<number> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(datasets)
      .where(eq(datasets.projectId, projectId));
    return rows[0]?.count ?? 0;
  }

  async resolveProjectIdForDataset(
    datasetId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ projectId: datasets.projectId })
      .from(datasets)
      .where(eq(datasets.id, datasetId))
      .limit(1);
    return rows[0]?.projectId ?? null;
  }

  async resolveProjectIdForDataSource(
    dataSourceId: string,
    tx?: TransactionContext,
  ): Promise<string | null> {
    const db = this.database.executor(tx);
    const rows = await db
      .select({ projectId: dataSources.projectId })
      .from(dataSources)
      .where(eq(dataSources.id, dataSourceId))
      .limit(1);
    return rows[0]?.projectId ?? null;
  }
}
