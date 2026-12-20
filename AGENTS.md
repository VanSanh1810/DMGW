# AGENTS.md — DMGW Multi-Agent Swarm Operating Guide

This repository hosts **Data Migration & Governance Workspace (DMGW)** — a Modular Monolith (`apps/backend` API + Worker), Next.js Web App (`apps/web`), Shared Contract Package (`packages/shared`), and Playwright E2E Suite (`e2e`).

---

## 1. Single Source of Truth (SSOT) — Read Before Coding

Every Orchestrator, Coding Sub-agent, and Test Agent MUST read the relevant baseline documents before modifying code:

1. `docs/baseline/` (**READ-ONLY — NEVER MODIFY**):
   - `DMGW_SRS_v1.0_Final.md` — Business rules, RBAC matrix, NFRs, Acceptance Criteria (AC-01..26).
   - `DMGW High-Level Architecture Design (HLD) v1.0.md` — Modular Monolith, DuckDB isolation, Sandbox, Concurrency, Two-Phase Async Commit, Idempotency, 2-Layer Guards.
   - `DMGW_Database_Design_v1.0_Final.md` & `DMGW_PostgreSQL_Schema_v1.0_Final.sql` — 53 PostgreSQL tables, constraints, partial indexes, deferred FKs, append-only audit trigger.
   - `DMGW_State_Machines_v1.0_Final.md` — 12 lifecycles, guards, retry/rollback, `SM-3C` guard.
   - `DMGW_API_Specification_v1.0_Final.md` — 113 REST endpoints, camelCase JSON, Envelopes, Error Codes, Permissions.
2. `docs/governance/`:
   - `ARCHITECTURE_RULES.md` — Strict Service Facade law, Protected Core Files, Windows Native rules, DoD checklist.
   - `CONFLICTS.md` + `conflicts/CONFLICTS_v*.md` — Approved conflict resolutions & mandatory Stop-and-Escalate protocol.
   - `PHASE_0_HANDOFF.md` — Actual Phase 0 structure, commands, seed credentials, and Swarm readiness boundaries.

> **Stop-and-Escalate Law:** If you find ANY discrepancy between baseline docs or missing business rule, **DO NOT guess**. Log it in a new versioned file `docs/governance/conflicts/CONFLICTS_v<X.Y>_<phase>.md`, register it in `docs/governance/CONFLICTS.md`, and **STOP** for human approval.

---

## 2. Standard Commands (Windows PowerShell / Cross-Platform)

```powershell
# Infrastructure (PostgreSQL Dev :5434, Postgres Test tmpfs :5435, Redis :6379, MinIO :9000/:9001)
docker compose -f docker-compose.dev.yml up -d

# Install, Migrate & Seed (seed is idempotent)
pnpm install
pnpm db:migrate
pnpm db:seed

# Quality & Verification Gates
pnpm typecheck
pnpm lint
pnpm build
pnpm test          # Unit tests (shared + backend)
pnpm test:int      # Backend integration tests (isolated Postgres Template DB cloning)
pnpm test:e2e      # Playwright Chromium E2E tests

# Local Dev Processes (2 separate backend entrypoints + web)
pnpm dev:api       # NestJS HTTP API on http://localhost:3001/api/v1 (Swagger: /api/docs)
pnpm dev:worker    # NestJS BullMQ Worker (no HTTP port; heartbeat in Redis)
pnpm dev:web       # Next.js App Router on http://localhost:3000
```

---

## 3. 10 Domain Modules & Database Table Ownership Map

Each module owns its tables exclusively. **Importing another module's Drizzle schema table is strictly prohibited.** Communicate cross-module exclusively through exported `*.facade.ts` services and pass `tx?: TransactionContext` whenever atomicity is required.

| Module (`apps/backend/src/modules/*`) | Phase 0 Status | Owned Tables (`core/infrastructure/database/schema/*`) | Exported Facade |
| --- | --- | --- | --- |
| `iam` | Complete | `users`, `refresh_tokens`, `roles`, `permissions`, `role_permissions`, `user_system_roles` | `IamFacade` |
| `workspace` | Complete | `organizations`, `organization_members`, `organization_member_roles`, `projects`, `project_members`, `project_member_roles` | `WorkspaceFacade` |
| `config` | Complete | `system_configs`, `project_configs`, `runtime_images` | `ConfigFacade` |
| `audit` | Complete | `audit_events` (+ `trg_audit_events_append_only`) | `AuditFacade` |
| `dataset` | Scaffolded | `datasets`, `data_sources`, `dataset_schema_versions`, `validation_rules`, `validation_rule_versions`, `schema_version_validation_rules` | `DatasetFacade` |
| `intake` | Scaffolded | `data_batches`, `data_batch_profiles`, `validation_runs` | `IntakeFacade` |
| `reconciliation` | Scaffolded | `reconciliations`, `reconciliation_conflicts` | `ReconciliationFacade` |
| `change-management` | Scaffolded | `change_requests`, `change_request_items`, `cr_delete_decisions`, `change_sets`, `change_set_members`, `approvals` | `ChangeManagementFacade` |
| `versioning` | Scaffolded | `dataset_versions`, `deliveries`, `delivery_artifacts` | `VersioningFacade` |
| `pipeline` | Scaffolded | `pipelines`, `pipeline_versions`, `pipeline_nodes`, `transformations`, `transformation_versions`, `pipeline_version_nodes`, `pipeline_version_edges`, `transformation_runs`, `transformation_run_logs`, `transformation_drafts`, `transformation_draft_inputs`, `transformation_draft_outputs`, `executions`, `execution_inputs`, `execution_outputs` | `PipelineFacade` |
| `core/infrastructure` | Complete | `idempotency_keys`, `pending_artifact_cleanups` | `IdempotencyService`, `DatabaseService`, `S3Service`, `RedisService`, `DuckDbHttpfsService`, `DuckDbEphemeralFactory`, `QueueProducerService` |

---

## 4. Parallel Swarm Testing Rules

- **Integration Tests (`*.int-spec.ts`):** Always use `createIsolatedTestDb()` from `apps/backend/test/integration/test-db.helper.ts`. Each suite gets its own cloned database from `dmgw_test_template` on `postgres-test` (`tmpfs`) and drops it in `afterAll`. Never share mutable test state across suites.
- **E2E Tests (`e2e/tests/*.spec.ts`):** Reuse `e2e/fixtures/auth.fixture.ts` and target Chromium only.
