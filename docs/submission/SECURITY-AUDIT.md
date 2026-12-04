# Security audit

Run after the `react-router` 7 and `zod` 4 upgrades. All numbers below come from commands run in this workspace.

## Audit results

| | Before | After |
|---|---|---|
| `npm audit --omit=dev` (production) | 3 vulnerabilities (1 moderate, 2 high) | **0** |
| `npm audit` (full) | 12 (7 moderate, 3 high, 2 critical) | 13 (6 moderate, 5 high, 2 critical), all dev or build time |

"Before" figures come from the earlier recorded run (see TEST-REPORT.md). The full count rose from 12 to 13; the cause was not investigated (likely advisory database changes or re-resolution). None of the 13 is in a production dependency.

## Upgrades applied

| Package | From | To | Fixes |
|---|---|---|---|
| `react-router` (replaces `react-router-dom`) | 6.x | 7.18.7 | Production advisories in 6.x. `react-router-dom` is gone from every package, `tests/e2e` and `tests/integration`. |
| `zod` (core, api, worker) | 3.25.76 | 4.6.7 | GHSA-mrhx-c7xc-m3w5. It no longer appears in the audit. |

`npm ls react-router zod` shows one version of each with no invalid or extraneous entries. `apps/web` has no direct `zod` dependency.

Zod 4 migration: a search of `apps/`, `packages/` and tests found none of the Zod 3-only APIs that changed (`errorMap`, `required_error`, `invalid_type_error`, `ctx.addIssue` code types, `.nonempty`, `.flatten`, `.format`, `.passthrough`, `.strict`, single-argument `z.record`, `ZodIssueCode`). Error handling already used `error.issues`. No code change was needed beyond the version bump. The per-field 422 messages and the redaction in `apps/api/src/handlers/http.ts` and `middleware/validate.ts` pass their tests unchanged.

React Router 7 migration: imports now come from `react-router`. No `v7_` future flags remain. The app uses it as a plain SPA router with no loaders or actions.

## Remaining findings (all dev or build time)

`npm audit fix` without `--force` changed nothing. Every fix npm offers is a semver-major bump.

| Package | Severity | Pulled in by | Applies to production? | Mitigation |
|---|---|---|---|---|
| `vitest`, `@vitest/mocker`, `tinypool`, `vite-node` | critical, moderate | test runner (direct dev dependency) | No. Not in any built artifact. Exploits need the test runner to execute attacker-controlled mocks or worker options. | Run tests only on trusted code. Upgrade to vitest 5 as a separate change. |
| `vite`, `esbuild` | high, moderate | web build and dev server | No. The advisories concern the dev server answering requests from other websites. The deployed site is static files. | Do not expose `vite dev` to untrusted networks. Upgrade to vite 8 separately. |
| `miniflare`, `sharp`, `undici`, `ws` | high | `wrangler` local emulation (`apps/worker/node_modules/miniflare`) | No. Used only by `wrangler dev` and the dry run. The deployed Worker runs on Cloudflare's runtime, not these packages. | Use `wrangler dev` locally only. Upgrade wrangler when a compatible release exists. |
| `workbox-build`, `glob`, `minimatch` | moderate | `vite-plugin-pwa` at build time | No. Runs once during the build to generate the service worker precache list, on trusted input. | Accept. npm reports a non-breaking fix, but `npm audit fix` does not apply it because `workbox-build` pins `glob` 11. |

## Production redeploy

**The production Worker must be redeployed.** Server dependencies changed: `zod` 3 to 4 in `packages/core`, `apps/api` and `apps/worker` all end up in the Worker bundle. `wrangler deploy --dry-run` succeeds with the new bundle. No deploy was run in this step. The web app also changed (`react-router` 7), so the Vercel build must be rebuilt as well.

## Git history secret scan

Scanned all 9 commits (every ref) with `git grep` for: OpenAI-style `sk-` keys, `CLOUDFLARE_API_TOKEN=` and `VERCEL_TOKEN=` assignments, `OPENAI_API_KEY=` assignments, PEM private key headers, GitHub tokens and AWS access key ids. **0 matches.** Values were never printed.

No commit has ever contained `.env.local`, `.dev.vars`, `.wrangler/`, `.vercel/`, `*.db`, `*.sqlite`, `*.pem` or `*.key`. The only `.env*` file in history is `.env.example`. `.env.local` is ignored by `.gitignore` line 8 (`.env*`).

Scope: this covers committed history, not the working tree. The built web bundle is checked separately by `npm run check:secrets` (22 files in `apps/web/dist`, no secrets found; the value check was skipped because `OPENAI_API_KEY` was not set in that shell).

## CSP and token handling

- CSP (`apps/api/src/middleware/securityPolicy.ts`, shared by Express and the Worker): `default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self' data:`, `connect-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`. No inline scripts. HSTS is `max-age=63072000; includeSubDomains`.
- Capability tokens: 32 random bytes as base64url (43 characters). Only the SHA-256 hash is stored. Invalid, expired and revoked tokens all get the same 403.
- Redaction: tokens, share URLs and `Authorization` values are replaced with `[REDACTED]` in logs. Zod error bodies pass through `redactString` and never echo submitted values.
- The web app removes the `token` query parameter from the address bar after load. Capabilities are stored only in IndexedDB.
