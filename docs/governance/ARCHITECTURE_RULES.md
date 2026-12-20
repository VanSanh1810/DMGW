# DMGW Architecture Rules & Swarm Governance

These rules are **mandatory** for all Coding Sub-agents and Test Agents operating in Phase 1+.

---

## 1. Strict Service Facade & Shared DB Transaction (HLD-2B)

1. **No Cross-Module Schema Imports:** Module `A` MUST NEVER import Drizzle tables from `core/infrastructure/database/schema/<B>.schema.ts`.
   - Allowed: `modules/workspace/*` imports `workspace.schema.ts`.
   - Forbidden: `modules/change-management/*` importing `datasets` from `dataset.schema.ts` directly.
2. **Facade-Only Communication:** All cross-module reads and writes go through the owning module's exported `<Module>Facade`.
3. **Unit of Work (`TransactionContext`):** Every multi-module write (e.g., Approve CR/CS, Activate Schema, Publish Draft, User/Workspace/Config updates) MUST run inside `DatabaseService.withTransaction(async (tx) => ...)` and forward `tx` to every Facade call (including `AuditFacade.recordEvent(..., tx)` and `IdempotencyService.markCompleted(..., tx)`).
4. **Dataset Row-Level Locking (HLD-4A):** Never run DuckDB or S3 uploads inside a `SELECT ... FOR UPDATE` transaction. Always lock datasets via `DatabaseService.lockDatasetsForUpdate(datasetIds, tx)` (`ORDER BY id ASC FOR UPDATE`).
5. **Process Topology Separation (HLD-2C):**
   - `main.api.ts` (`AppModule`) MUST NEVER register BullMQ `@Processor` workers.
   - `main.worker.ts` (`WorkerAppModule`) MUST NEVER mount HTTP controllers or open an HTTP port.
6. **SM-3C Guard (`dataset_versions`):** Never insert `dataset_versions` with `status IN ('DRAFT', 'VALIDATING')` in MVP; always validate via `VersioningFacade.assertMvpDatasetVersionStatus()`.

---

## 2. Protected Core Files

Sub-agents MUST NOT modify any file listed below without explicit instruction from the Orchestrator or Human:

- `docs/baseline/**` (Permanent SSOT — NEVER modify)
- `apps/backend/src/core/infrastructure/database/schema/**` (53-table Drizzle schema)
- `apps/backend/drizzle/0000_dmgw_baseline_v1_0.sql` & `meta/_journal.json` (Baseline migration)
- `apps/backend/src/core/infrastructure/**` (`database`, `redis`, `s3`, `duckdb`, `queue`, `idempotency`, `sandbox`)
- `apps/backend/src/core/security/**` (`JwtAuthGuard`, `PermissionGuard`, `DomainPolicyGuard`)
- `apps/backend/src/core/common/**` (`AppError`, `HttpExceptionFilter`, `TransformInterceptor`, `CorrelationIdMiddleware`)
- `packages/shared/src/**` (Shared enums, permission constants, error codes, base envelopes)
- `docker-compose.dev.yml`, `pnpm-workspace.yaml`, `turbo.json`, `.gitattributes`, `.editorconfig`
- `e2e/playwright.config.ts`

---

## 3. Windows Native Compatibility Rules

1. **Line Endings:** Enforce `LF` everywhere (`.gitattributes` + `.editorconfig`). Never commit `CRLF` files.
2. **Cross-Platform Scripts Only:** Never use bash-only syntax in `package.json` (`rm -rf`, `VAR=val cmd`, Unix `&&` subshells). Use `rimraf`, `cross-env`, or Node.js scripts.
3. **No Hardcoded `/tmp/` Paths:** Always resolve temporary job directories via `path.join(os.tmpdir(), 'dmgw-jobs', jobId)` and delete them inside a `finally` block.
4. **No Stacktraces in PostgreSQL:** Write technical stacktraces exclusively to `JsonLoggerService` (stdout/stderr), never into `audit_events` or workflow tables.

---

## 4. Versioned Conflict Escalation Rule

When a baseline contradiction or missing specification is encountered:
1. Create a **new versioned file** `docs/governance/conflicts/CONFLICTS_v<X.Y>_<phase-or-topic>.md` (never overwrite previous conflict versions).
2. Add a row to the Master Index table in `docs/governance/CONFLICTS.md`.
3. **STOP** implementing the affected scope until the Human approves an option and updates the conflict status to `RESOLVED`.

---

## 5. Definition of Done (DoD) Checklist

Before marking ANY Swarm task complete, verify ALL items:

- [ ] Implementation matches `docs/baseline/` and resolved decisions in `docs/governance/CONFLICTS.md`.
- [ ] Strict Service Facade respected (zero cross-module schema imports).
- [ ] Input validated via `ZodValidationPipe`; errors thrown as `AppError` using standard `@dmgw/shared` `ErrorCode`.
- [ ] Layer 1 `@RequirePermission` (and Layer 2 `@RequireDomainPolicy` where applicable) applied on every controller endpoint; anti-IDOR scope resolved from DB.
- [ ] `@Idempotent()` applied on required write endpoints (Import, Approve CR/CS, Execute, Publish).
- [ ] Significant state changes record `AuditEvent` via `AuditFacade.recordEvent(..., tx)` inside the same `TransactionContext`.
- [ ] Unit tests (`*.spec.ts`) and Integration tests (`*.int-spec.ts` using `createIsolatedTestDb()`) added and passing.
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm test`, `pnpm test:int` (and `pnpm test:e2e` for UI changes) all exit with code `0`.
