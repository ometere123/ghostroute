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
