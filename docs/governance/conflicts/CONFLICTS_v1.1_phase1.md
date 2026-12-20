# Baseline Conflicts Archive — v1.1 (Phase 1)

- **Version:** `v1.1`
- **Phase / Scope:** Phase 1 — Foundation Completion (`dataset` module, `@dmgw/shared` Phase 1 contracts, Foundation Admin/Dataset/Schema/DataSource UI)
- **Status:** APPROVED
- **Logged Date:** 2026-12-20
- **Approved Date:** 2026-12-20
- **Approved By:** Human (Product / Architecture Owner)

---

## Phase 1 Baseline Audit Summary

Audited all 6 read-only SSOT files in `docs/baseline/` alongside the Phase 0 implementation (`AGENTS.md`, `PHASE_0_HANDOFF.md`, `CONFLICTS_v1.0_phase0.md`, `dataset.schema.ts`, `security.decorators.ts`, `idempotency.module.ts`):
- Physical schema for the 6 `dataset` tables (`datasets`, `data_sources`, `dataset_schema_versions`, `validation_rules`, `validation_rule_versions`, `schema_version_validation_rules`) matches `DMGW_PostgreSQL_Schema_v1.0_Final.sql` 100%.
- Partial Unique Indexes (`uq_datasets_project_code_active`, `uq_data_sources_project_code_active`, `uq_dataset_schema_versions_active`) and RBAC permissions (`dataset:read/manage`, `schema:read/manage`, `data_source:read/manage`) align across SRS, Database Design, State Machines, and API Spec.
- All 3 conflicts (`CONFLICT-05`..`07`) and 3 traceability notes (`INFO-05`..`07`) were approved with **Option A** plus binding constraints recorded below.

---

## Approved Conflicts

### CONFLICT-05: Missing `PATCH` Endpoints for Editing DRAFT Schema Versions & Updating/Archiving Validation Rules
- **Status:** APPROVED
- **Affected Scope:** `apps/backend` (`dataset` module), `packages/shared`, `apps/web` (Screen 6 — Schema Management)
- **Baseline References:**
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.3
  - `docs/baseline/DMGW_PostgreSQL_Schema_v1.0_Final.sql` (`dataset_schema_versions`, `validation_rules`)
  - `docs/baseline/DMGW_State_Machines_v1.0_Final.md` §4.4
- **Description:**
  API Spec §3.3 does not list a `PATCH` endpoint to edit an existing `DRAFT` schema version (or re-attach `validationRuleVersionIds` before activation) nor a `PATCH` endpoint to update/archive `validation_rules`, even though `validation_rules` has `status ('ACTIVE'|'ARCHIVED')` + `updated_at` and Phase 1 requires editing DRAFT schemas and Validation Rule CRUD.
- **Proposed Options:**
  - **Option A (Recommended):** Add 2 strictly additive endpoints aligned with `API-2A`/`API-2C`:
    1. `PATCH /api/v1/datasets/:datasetId/schemas/:schemaVersionId` (`schema:manage`): allowed only while `status === 'DRAFT'` (otherwise `409 INVALID_STATE_TRANSITION`); updates `fieldsDefinition`, `businessKeyColumns`, `validationRuleVersionIds`, and/or `changeNote`; enforces Business Key Lock (`409 BUSINESS_KEY_LOCKED`); records Audit `SCHEMA_VERSION_UPDATED`.
    2. `PATCH /api/v1/datasets/:datasetId/validation-rules/:ruleId` (`schema:manage`): updates `name`, `fieldName`, and/or `status` (`ACTIVE` | `ARCHIVED`); records Audit `VALIDATION_RULE_UPDATED`. (`validation_rule_versions` remains strictly immutable; `validation_rules.code` stays immutable per `UNIQUE (dataset_id, code)`.)
  - **Option B:** Strictly adhere to the 14 endpoints in API Spec §3.3 with no `PATCH` endpoints.
- **Approved Decision:** **Option A — APPROVED (2026-12-20)** with additional binding constraint:
  - **Field-name immutability guard:** Lock `validation_rules.fieldName` against modification (return `409 INVALID_STATE_TRANSITION`) whenever the rule has any `validation_rule_versions` attached via `schema_version_validation_rules` to any `dataset_schema_versions` with `status IN ('ACTIVE', 'ARCHIVED')`. In that case, only `name` and `status` may be updated to preserve historical immutability.

---

### CONFLICT-06: Canonical JSON Contract for `fieldsDefinition` & `validation_rule_versions.ruleConfig`
- **Status:** APPROVED
- **Affected Scope:** `packages/shared`, `apps/backend` (`dataset` module), `apps/web` (Screen 6 — Schema Management)
- **Baseline References:**
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §4.2
  - `docs/baseline/DMGW_PostgreSQL_Schema_v1.0_Final.sql` (`fields_definition JSONB NOT NULL`, `business_key_columns JSONB NOT NULL`, `rule_config JSONB NOT NULL`)
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.3
- **Description:**
  Baseline documents specify `fields_definition` and `rule_config` as `JSONB NOT NULL` without fixing exact property names or the allowed `dataType` enum strings. Leaving these untyped risks breaking Phase 2 (DuckDB validation) and Phase 6 (Pandas contracts).
- **Proposed Options:**
  - **Option A (Recommended):** Define a canonical, DuckDB/Pandas-compatible contract in `@dmgw/shared`:
    - `SchemaFieldDataType`: `'STRING' | 'INTEGER' | 'DECIMAL' | 'BOOLEAN' | 'DATE' | 'TIMESTAMP' | 'JSON'`.
    - `SchemaFieldDefinitionDto`: `{ name: string, dataType: SchemaFieldDataType, required: boolean, nullable: boolean, defaultValue?: string | number | boolean | null, description?: string | null, referenceConstraint?: { targetDatasetId?: string, targetDatasetCode?: string, targetField: string } | null }`.
    - Invariants on `POST/PATCH` schema: non-empty `fieldsDefinition`, unique valid identifier `name`s (`^[a-zA-Z_][a-zA-Z0-9_]*$`), non-empty deduplicated `businessKeyColumns` where every BK column exists in `fieldsDefinition` with `required: true` and `nullable: false`.
    - `ruleConfig`: validated JSON object (`Record<string, unknown>`) with documented standard keys per `ValidationRuleType`.
    - `datasets.domainType` and `data_sources.sourceType`: non-empty trimmed strings, with SRS §4.1 preset suggestions in UI.
  - **Option B:** Keep `fieldsDefinition` and `ruleConfig` as opaque untyped JSON.
- **Approved Decision:** **Option A — APPROVED (2026-12-20)** with additional binding constraints:
  - **No JSON Business Key:** Reject (`400 VALIDATION_ERROR`) any column with `dataType === 'JSON'` listed in `businessKeyColumns`.
  - **Explicit JSDoc Semantics in `@dmgw/shared`:** Document clearly on `SchemaFieldDefinitionDto` the distinct semantics of `required` (the column must exist in the incoming file/schema) vs `nullable` (cell values for that column are permitted to be `null` / empty) to guarantee consistent Phase 2 DuckDB validation.

---

### CONFLICT-07: `Idempotency-Key` Enforcement Mode on `dataset` Write Endpoints
- **Status:** APPROVED
- **Affected Scope:** `apps/backend` (`dataset` module), `apps/web`, Phase 1 integration tests
- **Baseline References:**
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §1 & §3.3
  - `docs/baseline/DMGW High-Level Architecture Design (HLD) v1.0.md` §5.3
- **Description:**
  API Spec §3.3 marks all `dataset` endpoints as `Idemp. = —` (mandatory `Idempotency-Key` reserved for Import, Approve CR/CS, Execute, Publish), while Phase 1 requires `@Idempotent()` support and integration testing on critical `dataset` write endpoints.
- **Proposed Options:**
  - **Option A (Recommended):** Apply `@Idempotent({ required: false })` on `dataset` POST write endpoints (`POST /datasets`, `POST /data-sources`, `POST /datasets/:datasetId/validation-rules`, `POST /datasets/:datasetId/validation-rules/:ruleId/versions`, `POST /datasets/:datasetId/schemas`, `POST /datasets/:datasetId/schemas/:schemaVersionId/activate`) with atomic `markCompleted(..., tx)` inside the same `TransactionContext`. When `Idempotency-Key` is supplied, full replay / `409 IDEMPOTENCY_PAYLOAD_MISMATCH` / `409 IDEMPOTENCY_IN_PROGRESS` protection executes; when omitted, callers following API Spec §3.3 still succeed. Frontend proactively sends `Idempotency-Key` on create/activate actions.
  - **Option B:** Apply `@Idempotent({ required: true })` on `POST .../schemas/:schemaVersionId/activate` and `required: false` on other POST endpoints.
- **Approved Decision:** **Option A — APPROVED (2026-12-20)**.

---

## Approved Traceability & Protected Core Amendments (INFO-05..07)

1. **INFO-05 — APPROVED (2026-12-20):**
   - `packages/shared/src/{enums,contracts}.ts`: strictly additive Phase 1 DTOs (with JSDoc on `required` vs `nullable`) and optional `systemRoles?` on `UserSummaryDto`.
   - `apps/backend/src/core/security/security.decorators.ts`: 2-line additive union extension adding `'schemaVersion' | 'validationRule'` to `ResourceScopeType` for `ResourceScopeRegistry`.
2. **INFO-06 — APPROVED (2026-12-20):**
   - `VersioningFacade.getVersionSummariesByIds(versionIds, tx?)` supplies `currentVersion` and `isOutdated` to `DatasetService` without cross-module schema imports.
   - `ChangeManagementFacade.markOpenItemsUnavailableBySchemaChange(..., tx)` MUST have a **full real implementation** (not a stub) transitioning open `change_requests` (`DRAFT`, `SUBMITTED`, `IN_CHANGE_SET`) and open `change_sets` (`DRAFT`, `PENDING`, `VALIDATING`, `READY_FOR_APPROVAL`) referencing older schemas to `UNAVAILABLE` (setting all 4 `unavailable_*` columns, preserving terminal states `APPLIED`/`REJECTED`/`CANCELLED`/`UNAVAILABLE`, recording `AuditEvent`s inside the same `TransactionContext`), verified by integration tests.
3. **INFO-07 — APPROVED (2026-12-20):**
   - `/` preserves Phase 0 `data-testid` attributes (`user-fullname`, `user-email`, `logout-button`, `health-overall-status`, `health-service-*`) inside the unified App Shell so `e2e/tests/smoke-auth.spec.ts` remains 100% passing unmodified.
