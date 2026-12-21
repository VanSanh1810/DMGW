# Project Incident & Runtime Event Log (`v1.0` — Dev Runtime)

- **Scope:** Local Development Runtime (`pnpm dev:api`, `pnpm dev:worker`, `pnpm dev`)
- **Date Logged:** `2026-12-21`
- **Status:** **RESOLVED** *(Approved Option A by Human on 2026-12-21)*
- **Master Index:** Registered in [`docs/governance/INCIDENTS.md`](../INCIDENTS.md)

---

## INCIDENT-01: `tsx watch` (`esbuild`) Omits `emitDecoratorMetadata`, Crashing NestJS DI Bootstrap on `dev:api` & `dev:worker`

- **Status:** RESOLVED (`2026-12-21`)
- **Severity:** High (Blocked local watch-mode startup for API, Worker, and `pnpm dev`; Production build & automated tests unaffected)
- **Affected Scope:**
  - `apps/backend/package.json` (`dev:api`, `dev:worker`)
  - `scripts/dev.mjs` (`pnpm dev`)
- **Discovery Context:** Discovered when running `pnpm dev:api` manually after Phase 8 MVP verification.

### 1. Observed Symptoms
Running `pnpm dev:api` immediately failed during NestJS bootstrap (`NestFactory.create(AppModule)`) with repeated `InjectorLogger` warnings across all providers/guards/filters/modules (`HttpExceptionFilter`, `ArtifactCleanupService`, `IdempotencyService`, `JwtAuthGuard`, `PermissionGuard`, `IamFacade`, `DatasetModule`, `VersioningModule`, `ReconciliationService`, etc.):

```text
The <ClassName> has no decorator metadata, so nothing says what to inject as the argument at index [0], and it will be undefined.

Potential solutions:
- Name the dependency with @Inject(), which needs no metadata
- Or run the application with a compiler that emits the metadata, such as the Nest CLI, tsc or SWC, with "emitDecoratorMetadata" enabled in tsconfig.json. tsx and esbuild don't emit it.
...
ExceptionHandler: {}
```

### 2. Root Cause Analysis
1. Both `dev:api` and `dev:worker` in `apps/backend/package.json` originally executed NestJS entrypoints via **`tsx watch`** (`tsx watch src/main.api.ts`, `tsx watch src/main.worker.ts`).
2. `tsx` transpiles TypeScript using **`esbuild`**, which **does not implement TypeScript's `emitDecoratorMetadata: true`** option even though it is enabled in `apps/backend/tsconfig.json`.
3. NestJS DI relies on emitted `Reflect.metadata("design:paramtypes", ...)` to resolve constructor dependencies automatically; without it, constructor arguments resolve to `undefined` and bootstrap fails.
4. **Why CI/Build/Tests Passed Previously:**
   - `pnpm build`, `start:api`, `start:worker`, and `pnpm test:e2e` compile with `tsc -p tsconfig.build.json` and run `node dist/main.api.js` / `node dist/main.worker.js` (full `emitDecoratorMetadata` support).
   - `pnpm test` and `pnpm test:int` run via `ts-jest` (uses `tsc`, full `emitDecoratorMetadata` support).
   - `pnpm db:migrate` and `pnpm db:seed` use `tsx` on standalone Drizzle scripts without NestJS DI, so they were unaffected.

### 3. Evaluated Options & Approved Resolution
- **Option A (Approved — 0 New Dependencies, `tsc --watch` Parity):**
  - Created [`apps/backend/scripts/dev-watch.mjs`](../../../apps/backend/scripts/dev-watch.mjs): spawns TypeScript's own `tsc -p tsconfig.build.json --watch --preserveWatchOutput` directly via `process.execPath` (Windows Native, zero shell quirks) and atomically restarts `node dist/main.api.js` and/or `node dist/main.worker.js` on every `Found 0 errors. Watching for file changes.` emission.
  - Updated [`apps/backend/package.json`](../../../apps/backend/package.json) to point `dev:api`, `dev:worker`, and `dev:backend` (`api worker` sharing one `tsc --watch` compiler) to `node scripts/dev-watch.mjs ...`.
  - Updated [`scripts/dev.mjs`](../../../scripts/dev.mjs) so `pnpm dev` runs a single `dev:backend` watcher (preventing two concurrent `tsc --watch` processes from racing on `apps/backend/dist/`) alongside `dev:web`.
- **Option B (Rejected):** Installing `@swc/core` + `@swc-node/register` or `@nestjs/cli` (extra native Windows dependencies and compiler divergence risk vs `tsc`).

### 4. Verification
- Live smoke test of `pnpm dev:api`: compiles via `tsc --watch` (`Found 0 errors`), boots NestJS API with 0 DI warnings, logs `DMGW API listening on http://localhost:3001/api/v1`, responds `200 OK` on `GET /api/v1/health`, and terminates cleanly.
- Live smoke test of `pnpm dev:worker`: boots `WorkerAppModule` (0 HTTP controllers), logs `DMGW Worker started`, publishes Redis heartbeat, and terminates cleanly.
- `pnpm typecheck`, `pnpm lint`, `pnpm build` all exit `0`.

### 5. Prevention Guardrails
- **Never run NestJS application entrypoints (`src/main.api.ts`, `src/main.worker.ts`) via `tsx` or `esbuild`.** Reserve `tsx` strictly for non-DI utility scripts (`db:migrate`, `db:seed`).
- Any future backend watch-mode tooling change MUST be smoke-tested live with `pnpm dev:api` and `pnpm dev:worker` (not only `pnpm build` / `pnpm test:e2e`).
