# Baseline Conflicts Archive — v1.0 (Phase 0)

- **Version:** `v1.0`
- **Phase / Scope:** Phase 0 — Foundation & Scaffolding (`iam`, `workspace`, `config`, `audit`, `db:seed`, `@dmgw/shared`)
- **Status:** RESOLVED
- **Resolved Date:** 2026-12-20
- **Approved By:** Human (Product / Architecture Owner)

---

## Phase 0 Baseline Audit Summary

Audited all 6 SSOT files in `docs/baseline/`:
- `DMGW_PostgreSQL_Schema_v1.0_Final.sql` (53 tables, 48 CHECK enums/constraints, partial unique indexes, deferred FKs, `trg_audit_events_append_only`) — **100% consistent** with `DMGW_Database_Design_v1.0_Final.md`.
- `DMGW_State_Machines_v1.0_Final.md` (12 lifecycles) — status values **100% consistent** with SQL `CHECK` constraints (`SM-3C` explicitly documents MVP guard on `dataset_versions`).
- `DMGW_SRS_v1.0_Final.md`, `DMGW High-Level Architecture Design (HLD) v1.0.md`, `DMGW_API_Specification_v1.0_Final.md` — 4 conflicts/gaps logged and resolved below.

---

## Resolved Conflicts

### CONFLICT-01: Org/Project Member Bootstrap Deadlock & Unused `project:manage` Permission
- **Status:** RESOLVED
- **Affected Scope:** `apps/backend` (`PermissionGuard`, `workspace` module)
- **Baseline References:**
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §2 & §3.2
- **Description:**
  1. `POST /api/v1/organizations` (`org:create` SYS) creates an org with 0 members, while `/organizations/:orgId/members` only listed `org_member:manage (ORG)`.
  2. `POST /api/v1/projects` (`project:create` ORG) creates a project with 0 members, while `/projects/:projectId` and `/projects/:projectId/members` only listed PROJECT permissions, leaving `project:manage (ORG)` unused.
- **Proposed Options:**
  - **Option A (Recommended):** Hierarchical scope override: `org:manage (SYS)` also authorizes `/organizations/:orgId/members`; `project:manage (ORG)` also authorizes `GET/PATCH /projects/:projectId`, `GET/POST/PATCH /projects/:projectId/members`, and lists all org projects in `GET /projects`.
  - **Option B:** Auto-add creator as initial admin without hierarchical override.
  - **Option C:** Combine A + B.
- **Approved Decision:** **Option A** (Approved 2026-12-20).

---

### CONFLICT-02: Default `role_permissions` Seed Matrix Ambiguities
- **Status:** RESOLVED
- **Affected Scope:** `db:seed` (`role_permissions`), `iam` / `PermissionGuard`
- **Baseline References:**
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §3.1, §3.2, §8.3
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §2, §3.2–3.4
- **Description:**
  SRS §3.2 marked `"Theo quyền"` for `audit:read` on `Data Operator`/`Data Requester`, marked `Approver = Không` on Intake/Reconciliation/CR while §8.3 requires Approver to view Diff/Validation/Conflict, and marked non-admin roles `Không` on Project while API Spec requires `project:read`.
- **Proposed Options:**
  - **Option A (Recommended):** Grant `project:read` to all 4 PROJECT roles; grant `APPROVER` `cr:read`, `cs:read`, `intake:read`, `reconciliation:read`; grant `audit:read` by default only to `PROJECT_ADMIN` and `APPROVER`; omit `cs:read` from `DATA_REQUESTER` by default.
  - **Option B:** Literal SRS §3.2 `"Không"` cells.
  - **Option C:** Option A + `audit:read` for `DATA_OPERATOR` + `cs:read` for `DATA_REQUESTER`.
- **Approved Decision:** **Option A** (Approved 2026-12-20).

---

### CONFLICT-03: Missing System-Scope Audit Permission for `GET /api/v1/audit-events`
- **Status:** RESOLVED
- **Affected Scope:** `packages/shared`, `db:seed`, `audit` module
- **Baseline References:**
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §2 & §3.5
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §3.3
- **Description:**
  `GET /api/v1/audit-events` supports system scope (`SYS`), but API Spec §2 only defined 6 `SYSTEM` permissions without an audit read permission.
- **Proposed Options:**
  - **Option A (Recommended):** Add 7th SYSTEM permission `audit:read_system` (52 total permissions) assigned to `SYSTEM_ADMIN`.
  - **Option B:** Reuse `org:manage` or `system_config:read`.
- **Approved Decision:** **Option A** (Approved 2026-12-20).

---

### CONFLICT-04: Unspecified `system_configs` Keys, Default `max_ceiling_value`, and `PATCH` Payload
- **Status:** RESOLVED
- **Affected Scope:** `packages/shared`, `db:seed`, `config` module
- **Baseline References:**
  - `docs/baseline/DMGW_SRS_v1.0_Final.md` §14.2
  - `docs/baseline/DMGW_Database_Design_v1.0_Final.md` §3.1
  - `docs/baseline/DMGW_API_Specification_v1.0_Final.md` §3.2
- **Description:**
  Baseline specs defined default thresholds without specifying exact `config_key` strings, initial `max_ceiling_value` values, or `PATCH` JSON body structure.
- **Proposed Options:**
  - **Option A (Recommended):**
    - 16 dot-case `config_key` entries:
      - Overridable (`is_overridable_by_project = true`, initial `max_ceiling_value = config_value`): `upload.max_xlsx_size_mb` (50), `upload.max_csv_size_mb` (100), `sandbox.max_vcpu` (2), `sandbox.max_memory_gb` (4), `transform.exec_test_timeout_sec` (60), `transform.execute_timeout_sec` (600), `pipeline.max_dag_nodes` (100), `retention.days` (90).
      - System-only (`is_overridable_by_project = false`, `max_ceiling_value = null`): `dataset.max_records` (500000), `lineage.max_expand_nodes` (50), `lineage.max_depth` (50), `pagination.default_limit` (20), `pagination.max_limit` (100), `pagination.data_default_limit` (50), `pagination.data_max_limit` (200), `idempotency.ttl_hours` (24).
    - `PATCH /api/v1/system/config`: `{ "configs": [{ "configKey": string, "configValue": number, "maxCeilingValue"?: number | null, "isOverridableByProject"?: boolean }] }`.
    - `PATCH /api/v1/projects/:projectId/config`: `{ "configs": [{ "configKey": string, "configValue": number }] }`.
  - **Option B:** Flat map payload and/or different ceilings.
- **Approved Decision:** **Option A** (Approved 2026-12-20).

---

## Confirmed Traceability Notes (INFO-01..04)

1. **INFO-01:** `runtime_image:manage` is strictly `SYSTEM` scope (per HLD §7.1, SQL schema, API Spec §2/§3.2).
2. **INFO-02:** `IDEMPOTENCY_PAYLOAD_MISMATCH` returns `409 Conflict` (per API Spec §1.1).
3. **INFO-03:** Cancel run endpoint is `POST /api/v1/runs/:runId/cancel` (per API Spec §3.5 / API-4B).
4. **INFO-04:** Default `roles.code` are `SYSTEM_ADMIN`, `ORG_ADMIN`, `PROJECT_ADMIN`, `DATA_OPERATOR`, `DATA_REQUESTER`, `APPROVER`; login returns `403 USER_SUSPENDED` for `SUSPENDED` and `403 FORBIDDEN` for `INACTIVE`.
