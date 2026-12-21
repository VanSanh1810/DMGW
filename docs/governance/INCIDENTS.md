# Project Incidents & Technical Events Log (Master Index)

## Governance Protocol

This log tracks notable runtime bugs, environment/tooling failures, and operational incidents encountered during development and verification, mirroring the versioned archive pattern of [`CONFLICTS.md`](./CONFLICTS.md):

1. **Append-Only Versioned Archives:** Never overwrite past incident archives. Log each new incident group in a new file under `docs/governance/incidents/` named `INCIDENTS_v<major>.<minor>_<topic>.md` (e.g. `INCIDENTS_v1.0_dev_runtime.md`).
2. **Register in Master Index:** Add a row to the **Versioned Incident Archive Index** table below with status (`OPEN` | `RESOLVED`), root cause summary, and approved fix.
3. **Human-in-the-Loop Approval:** When an incident requires changing tooling, build/dev scripts, or architecture conventions, document the root cause and options before applying edits unless already explicitly approved.

### Incident Entry Template

```markdown
## INCIDENT-XX: <Short Title>
- **Status:** OPEN | RESOLVED
- **Severity:** Low | Medium | High | Critical
- **Affected Scope:** <Scripts / Modules / Environments>
- **Observed Symptoms:** ...
- **Root Cause Analysis:** ...
- **Approved Resolution:** ...
- **Verification:** ...
- **Prevention Guardrails:** ...
```

---

## Versioned Incident Archive Index

| Version | File | Scope | Status | Summary |
| --- | --- | --- | --- | --- |
| `v1.0` | [INCIDENTS_v1.0_dev_runtime.md](incidents/INCIDENTS_v1.0_dev_runtime.md) | Local Dev Runtime (`dev:api`, `dev:worker`, `pnpm dev`) | **RESOLVED** (2026-12-21) | `INCIDENT-01`: `tsx watch` (`esbuild`) omits `emitDecoratorMetadata`, crashing NestJS DI on `dev:api`/`dev:worker`. Resolved with **Option A** (`apps/backend/scripts/dev-watch.mjs` using `tsc --watch` + clean Node restart; single shared `tsc --watch` in `scripts/dev.mjs`). |

---

## Resolved Incident Summaries

### v1.0 — Local Dev Runtime (`2026-12-21`)
- **`INCIDENT-01` — RESOLVED (Option A):** Replaced `tsx watch` with [`apps/backend/scripts/dev-watch.mjs`](../../apps/backend/scripts/dev-watch.mjs) (`tsc -p tsconfig.build.json --watch` + atomic `node dist/main.<api|worker>.js` restart on `Found 0 errors`) for `dev:api`, `dev:worker`, and `dev:backend`, and wired `pnpm dev` ([`scripts/dev.mjs`](../../scripts/dev.mjs)) to run one shared `dev:backend` compiler alongside `dev:web`. Guardrail: never execute NestJS DI entrypoints through `tsx`/`esbuild`; reserve `tsx` strictly for non-DI CLI scripts (`db:migrate`, `db:seed`).
