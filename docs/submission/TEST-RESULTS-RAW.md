# Test results (raw), task 45

Recorded from commands actually run in this session. Nothing here is estimated.

- Date/time: 2026-12-03, runs between about 16:36 and 16:55 (UTC+01:00)
- Node: v22.23.3
- OS: Windows (win32), PowerShell
- Workspace: c:\Users\USER\Downloads\ghostroute

## Changes made for this task

1. Root `package.json` `test` script is now real and sequential:
   `npm run test --workspace @ghostroute/core && ... @ghostroute/api && ... @ghostroute/web && npm run test:integration`.
   `test:e2e` is unchanged (`playwright test`). Other root scripts untouched (task 48).
2. Added `tests/e2e/tsconfig.json` (extends `tsconfig.base.json`, DOM lib, includes `tests/e2e/**/*.ts` and `playwright.config.ts`) so the e2e specs can be type-checked. Without it there was no project to check.

## Results

| # | Command (cwd) | Result | Duration |
|---|---|---|---|
| 1 | `npx vitest --run` (packages/core) | 15 files passed, 115 tests passed | 7.86 s (vitest), 10.6 s wall |
| 2 | `npx vitest --run` (apps/api) | 12 files passed, 186 tests passed | 21.93 s (vitest), 24.2 s wall |
| 3 | `npx vitest --run` (apps/web) | 35 files passed, 295 tests passed | 82.47 s (vitest), 85.5 s wall |
| 4 | `npm run test:integration` (root) | 3 files passed, 12 tests passed | 16.35 s (vitest), 19.4 s wall |
| 5 | `npx playwright test` (root) | 23 passed, 0 failed (chromium, 1 worker) | 4.6 min, 4 m 41.8 s wall |
| 6 | `npx tsc --noEmit -p .` packages/core | exit 0, no errors | 5 s |
| 7 | `npx tsc --noEmit -p .` apps/api | exit 0, no errors | 7 s |
| 8 | `npx tsc --noEmit -p .` apps/web | exit 0, no errors | 10 s |
| 9 | `npx tsc --noEmit -p .` apps/web/src/service-worker | exit 0, no errors | 14 s |
| 10 | `npx tsc --noEmit -p tests/e2e` | exit 0, no errors (`--listFiles` confirmed the 5 specs, helpers.ts and playwright.config.ts are checked) | not timed |
| 11 | `npm run test` (root, aggregate) | exit 0. core 15/15 files, api 12/12 files, web 35/35 files, integration 3/3 files passed | 2 m 40.8 s wall |

Notes:
- The aggregate run (11) printed file counts and "passed" for every stage. Per-test totals were taken from runs 1 to 4; the aggregate output was filtered to file counts, so I did not re-read its test totals.
- Playwright specs: a11y (6 tests incl. 2 axe viewport runs), lifecycle (1), multi-context (6), offline (7 incl. 2 viewport runs), responsive (3). Total 23.
- Playwright printed a Vite build warning (idb dynamically and statically imported in `apps/web/src/idb/db.ts`). It is a warning only and does not affect results.

## Failures found and fixes

No test failed in any run, so no code fixes, skipped tests, retries or numRuns changes were needed. No Windows port-pressure failure was seen; the sequential root script is kept as the guard for it.

## npm audit

### `npm audit --omit=dev` (exit 1): 3 vulnerabilities (1 moderate, 2 high)

| Package | Installed | Severity | Issue | Fix |
|---|---|---|---|---|
| react-router (and react-router-dom) | 6.30.6 | high | Open redirect via backslash or tab in `<Link>`/`useNavigate`/`redirect()`, `deserializeErrors()` constructor injection (SSR hydration), ReDoS in `matchPath`/`matchRoutes` | Only via 7.x (`react-router-dom@7.18.7`, breaking). 6.30.6 is the latest 6.x, so no safe minor/patch upgrade exists. |
| zod | 3.25.76 | high | Memory exhaustion validating oversized constrained collections | Only via 4.6.7 (breaking). 3.25.76 is the latest 3.x, so no safe minor/patch upgrade exists. |

Production dependency findings were not upgraded because every available fix is a major-version change across the shared schema layer (zod 4) and the router (react-router 7). I did not make those without your decision. Context, not verified by tests: the app is a client-side SPA (no SSR hydration), and the API caps request body size, which limits the zod memory issue. Whether any `<Link>` target is user-controlled was not audited.

### `npm audit` (full, exit 1): 12 vulnerabilities (7 moderate, 3 high, 2 critical)

The three production findings above are included. The rest are dev-only:

| Package | Severity | Scope | Fix |
|---|---|---|---|
| tinypool (<=2.1.1) | critical | dev-only (vitest worker) | vitest 5.1.2 (breaking) |
| vitest, @vitest/mocker, vite-node | moderate | dev-only | vitest 5.1.2 (breaking) |
| esbuild (<=0.24.2), vite (<=6.4.3) | moderate | dev-only (dev server) | vite 8.4.1 (breaking) |
| glob (via workbox-build), minimatch | moderate | build-time only (vite-plugin-pwa), not shipped | `npm audit fix` (non-breaking), not applied |

I did not run `npm audit fix` because the task limited fixes to production dependencies.

---

# Test results (raw), task 54 checkpoint, 2026-12-03

Environment: Windows, Node v22.23.3, Vitest 2.1.9, fast-check 3.23.2. Suites run one at a time. `apps/web` unit tests and Playwright were **not run** in this step (another agent owns them).

## Changes made for this task

- `apps/worker/test/tsconfig.json` (new): extends the base config with `@cloudflare/workers-types` and `node` types and includes `test/**/*.ts` plus `../src`, so `npx tsc --noEmit -p apps/worker/test` typechecks the worker tests. No type errors were found in the 3 test files.
- `apps/worker/test/adapters.property.test.ts`: added one fixed `COVERAGE_EXAMPLES` sequence (report, duplicate report, two same-day reserves over the 0.40 cap, publish, stale publish, rotate) passed via fast-check `examples`, with `numRuns: 100 + COVERAGE_EXAMPLES.length`. fast-check counts examples inside `numRuns`, so this keeps 100 random runs.

## Results

| Command | Result | Duration |
|---|---|---|
| `npx vitest --run` in `packages/core` | 19/19 files, 138/138 tests passed | 21.70 s |
| `npx vitest --run` in `apps/api` | 17 files passed, 1 skipped; 216 passed, 1 skipped (217) | 38.16 s |
| `npx vitest --run` in `apps/worker` (run 1, before fix) | 1 failed, 24 passed (25) | 150.96 s |
| `npx vitest --run` in `apps/worker` (run 2, interim fix) | 1 failed, 24 passed (25) | 155.94 s |
| `npx vitest --run` in `apps/worker` (run 3, final) | 2/2 files, 25/25 tests passed | 168.41 s |
| `npx tsc --noEmit -p packages/core` | exit 0 | 6.1 s |
| `npx tsc --noEmit -p apps/api` | exit 0 | 16.8 s |
| `npx tsc --noEmit -p apps/worker` | exit 0 | 18.7 s |
| `npx tsc --noEmit -p apps/worker/test` | exit 0 (3 test files included) | not timed |
| `npm run test:integration` | 4/4 files, 13/13 tests passed | 18.11 s |

The skipped API test is `apps/api/src/services/ai/openai.live.test.ts`. It uses `describe.skipIf` and runs only with `RUN_LIVE_OPENAI=1` and `OPENAI_API_KEY` set. The integration run printed jsdom stderr `Not implemented: HTMLCanvasElement.prototype.getContext`. This is noise from jsdom's missing canvas and did not fail any test.

## Failures found and fixes

**Property 41 (D1 and SQLite adapter equivalence), coverage guard.** In run 1 the equivalence assertions held in all 100 runs: results and table snapshots were identical on both adapters. The post-run guard then failed with `AssertionError: denied: expected [ 'inserted', 'conflict', …(4) ] to include 'denied'` (adapters.property.test.ts:465), because no random sequence produced a ledger denial. Reserves go up to 0.40 and the daily cap is 0.40, so a denial needs two same-day reserves within 8 steps. As an interim fix I widened the reserve range to 0.80. Run 2 then failed the same guard on a different marker: `AssertionError: dedup: expected [ 'rotated', 'inserted', …(4) ] to include 'dedup'`. The root cause is that the guard relied on rare random paths appearing in 100 runs, so it passed or failed depending on the seed. I reverted the range change and added the deterministic coverage example described above. Run 3 passed. Adapter, repository and ledger code were not changed.

## Property tag inventory (Properties 1 to 41)

The inventory comes from a grep of tracked and untracked `*.ts`/`*.tsx` test files, excluding `docs/` and `.kiro/`. Every property from 1 to 41 has at least one tagged test. No property is missing a test. No `numRuns` below 100 was found in core, api, worker or integration tests.

| Property | File | Ran in this step |
|---|---|---|
| 1 | packages/core/src/utils/compileGate.test.ts | yes (core) |
| 2 | packages/core/src/compiler/index.test.ts | yes (core) |
| 3 | packages/core/src/compiler/landmarkExtractor.test.ts | yes (core) |
| 4 | packages/core/src/compiler/clarificationGenerator.test.ts | yes (core) |
| 5 | packages/core/src/utils/publishGate.test.ts | yes (core) |
| 6 | packages/core/src/compiler/answerGate.property.test.ts | yes (core) |
| 7 | packages/core/src/utils/checkpointEditor.test.ts | yes (core) |
| 8 | packages/core/src/utils/checkpointReorder.property.test.ts | yes (core) |
| 9 | packages/core/src/utils/preview.test.ts | yes (core) |
| 10 | packages/core/src/utils/versioning.test.ts; apps/api/src/routes/routes.test.ts | yes (core, api) |
| 11 | apps/api/src/routes/routes.test.ts | yes (api) |
| 12 | apps/api/src/services/token.service.test.ts | yes (api) |
| 13 | apps/api/src/routes/routes.retrieval.test.ts | yes (api) |
| 14 | apps/api/src/routes/routes.retrieval.test.ts | yes (api) |
| 15 | apps/web/src/idb/offlineStore.property.test.ts | no (web suite) |
| 16 | packages/core/src/state-machine/index.test.ts | yes (core) |
| 17 | apps/web/src/idb/journeys.test.ts | no (web suite) |
| 18 | packages/core/src/state-machine/singleCheckpoint.property.test.ts | yes (core) |
| 19 | apps/web/src/flows/navigate/ProgressIndicator.test.tsx | no (web suite) |
| 20 | apps/web/src/flows/navigate/RecoveryView.test.tsx | no (web suite) |
| 21 | apps/web/src/idb/offlineStore.property.test.ts | no (web suite) |
| 22 | apps/web/src/flows/navigate/offlineReport.property.test.tsx | no (web suite) |
| 23 | apps/web/src/idb/syncManager.property.test.ts | no (web suite) |
| 24 | apps/api/src/handlers/reports.property.test.ts | yes (api) |
| 25 | apps/api/src/handlers/reports.property.test.ts | yes (api) |
| 26 | apps/api/src/routes/routes.retrieval.test.ts | yes (api) |
| 27 | apps/web/src/flows/saved/SavedRoutesPage.property.test.tsx | no (web suite) |
| 28 | apps/web/src/flows/saved/SavedRoutesPage.property.test.tsx | no (web suite) |
| 29 | apps/web/src/idb/offlineStore.property.test.ts | no (web suite) |
| 30 | apps/api/src/routes/validationGate.property.test.ts | yes (api) |
| 31 | apps/api/src/routes/responseConformance.property.test.ts | yes (api) |
| 32 | packages/core/src/geo/gpsAssist.property.test.ts | yes (core) |
| 33 | packages/core/src/geo/haversine.property.test.ts | yes (core) |
| 34 | packages/core/src/geo/proximity.property.test.ts | yes (core) |
| 35 | apps/api/src/services/ai/aiGrounding.property.test.ts | yes (api) |
| 36 | apps/api/src/services/ai/ledger.property.test.ts | yes (api) |
| 37 | apps/api/src/handlers/compile.fallback.property.test.ts | yes (api) |
| 38 | apps/web/src/components/maps/RouteMapPanel.property.test.tsx | no (web suite) |
| 39 | apps/web/src/flows/navigate/noCoordinates.property.test.tsx | no (web suite) |
| 40 | tests/integration/queuedPublication.property.test.ts | yes (integration) |
| 41 | apps/worker/test/adapters.property.test.ts | yes (worker, run 3) |

## npm audit

`npm audit --omit=dev` (exit 1): 3 vulnerabilities (1 moderate, 2 high). Nothing was changed. Upgrades are left to a later step.

| Package | Severity | Vulnerable range | Direct | Note |
|---|---|---|---|---|
| react-router | high | 6.0.0 - 7.18.2 | no (via react-router-dom) | open redirects, SSR deserializeErrors injection, matchPath ReDoS |
| react-router-dom | moderate | 6.0.0-alpha.0 - 7.17.0 | yes | depends on vulnerable react-router; fix is 7.18.7 (breaking) |
| zod | high | < 4.6.6 | yes | GHSA-mrhx-c7xc-m3w5, memory exhaustion on oversized constrained collections; fix is zod 4.6.7 (breaking) |
