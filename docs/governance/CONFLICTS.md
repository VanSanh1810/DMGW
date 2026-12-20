# Baseline Conflicts & Human-in-the-Loop Escalation Log (Master Index)

## Mandatory Governance Protocol (Non-Negotiable)

1. **`docs/baseline/` is Read-Only (SSOT).** Never edit any file under `docs/baseline/`.
2. **No Business Logic Guessing.** If any agent discovers a contradiction between baseline documents (column names, enum values, HTTP methods/paths, RBAC permissions, state transitions) or missing business specification:
   - Create a **new versioned conflict file** under `docs/governance/conflicts/` named `CONFLICTS_v<major>.<minor>_<phase-or-topic>.md` (e.g., `CONFLICTS_v1.1_phase1.md`, `CONFLICTS_v1.2_phase2.md`). Never overwrite prior versioned conflict archives.
   - Register the new file in the **Versioned Conflict Archive Index** table below.
   - **STOP** implementing the affected scope immediately.
   - Escalate to the Human / Orchestrator and wait for explicit written approval before proceeding.
3. Once approved, update the entry's `Status` to `RESOLVED` and record `Approved Decision` + date in both the versioned file and the index below.

### Conflict Entry Template

```markdown
### CONFLICT-XX: <Short Title>
- **Status:** OPEN | RESOLVED
- **Affected Scope:** <Modules / Deliverables>
- **Baseline References:** <Exact file paths and sections>
- **Description:** <Exact mismatch or missing specification>
- **Proposed Options:**
  - **Option A (Recommended):** ...
  - **Option B:** ...
- **Approved Decision:** _Pending human approval_
```

---

## Versioned Conflict Archive Index

| Version | File | Scope | Status | Summary |
| --- | --- | --- | --- | --- |
| `v1.0` | [CONFLICTS_v1.0_phase0.md](conflicts/CONFLICTS_v1.0_phase0.md) | Phase 0 (`iam`, `workspace`, `config`, `audit`, `db:seed`) | **RESOLVED** (2026-12-20) | `CONFLICT-01`..`04` approved with **Option A**; `INFO-01`..`04` confirmed. |

---

## Phase 0 Resolved Summary (v1.0 — 2026-12-20)

All 4 Phase 0 baseline conflicts were approved by Human with **Option A** (full details archived in [conflicts/CONFLICTS_v1.0_phase0.md](conflicts/CONFLICTS_v1.0_phase0.md)):

- **CONFLICT-01 — RESOLVED (Option A):** `org:manage (SYS)` also authorizes `/organizations/:orgId/members`; `project:manage (ORG)` also authorizes `GET/PATCH /projects/:projectId`, `GET/POST/PATCH /projects/:projectId/members`, and lists all org projects in `GET /projects`.
- **CONFLICT-02 — RESOLVED (Option A):** All 4 PROJECT roles get `project:read`; `APPROVER` gets `cr:read`, `cs:read`, `intake:read`, `reconciliation:read` (fulfilling SRS §8.3); `audit:read` defaults to `PROJECT_ADMIN` and `APPROVER` only; `DATA_REQUESTER` does not get `cs:read` by default.
- **CONFLICT-03 — RESOLVED (Option A):** Added 7th SYSTEM permission `audit:read_system` (52 total permissions) assigned to `SYSTEM_ADMIN` for system-scope `GET /api/v1/audit-events`.
- **CONFLICT-04 — RESOLVED (Option A):** 16 canonical dot-case `system_configs` keys (8 overridable with initial `max_ceiling_value = config_value`, 8 system-only with `max_ceiling_value = null`); `PATCH /system/config` and `PATCH /projects/:projectId/config` accept `{ configs: [{ configKey, configValue, ... }] }`.
- **INFO-01..04 — CONFIRMED:** `runtime_image:manage` is `SYSTEM`-only; `IDEMPOTENCY_PAYLOAD_MISMATCH` returns `409 Conflict`; cancel run URL is `POST /api/v1/runs/:runId/cancel`; default `roles.code` are `SYSTEM_ADMIN`, `ORG_ADMIN`, `PROJECT_ADMIN`, `DATA_OPERATOR`, `DATA_REQUESTER`, `APPROVER`; login returns `403 USER_SUSPENDED` for `SUSPENDED` and `403 FORBIDDEN` for `INACTIVE`.
