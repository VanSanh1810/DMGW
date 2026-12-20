/**
 * PROTECTED CORE FILE — PostgreSQL BIGINT <-> TypeScript string column types (DB-1A, API-1A).
 * Preserves full 64-bit integer precision across Drizzle ORM and JSON API responses without
 * falling back to JavaScript Number (53-bit) or BigInt JSON serialization failures.
 */
import { customType } from 'drizzle-orm/pg-core';

export const bigintId = customType<{
  data: string;
  driverData: string;
}>({
  dataType() {
    return 'bigint';
  },
  toDriver(value: string): string {
    return String(value);
  },
  fromDriver(value: string): string {
    return String(value);
  },
});

export const bigintIdentityPk = customType<{
  data: string;
  driverData: string;
  notNull: true;
  default: true;
}>({
  dataType() {
    return 'bigint generated always as identity';
  },
  toDriver(value: string): string {
    return String(value);
  },
  fromDriver(value: string): string {
    return String(value);
  },
});
