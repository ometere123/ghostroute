# Deployment status

Recorded 2026-12-03 from real command output. Nothing in this file is estimated.

## Cloudflare Worker (API)

| Item | Value |
|---|---|
| Worker | `ghostroute-api` |
| URL | https://ghostroute-api.delealufejoel.workers.dev (from `wrangler deploy` output) |
| Current version ID | `0d96c6f3-87c0-4e61-a9a7-9b49c0b2abda` (the first deploy was `50690080-d579-4b69-9c56-a23c61aedebc`) |
| Wrangler | 4.170.0 |
| Plan | Free tier. Nothing purchased or upgraded. |
| Bindings | `DB` (D1 `ghostroute-db`), rate limits `RL_GENERAL` 300/60 s, `RL_TOKEN_BEARING` 30/60 s, `RL_REPORTS` 20/60 s, `RL_COMPILE` 20/60 s, `RL_CREATE_ROUTE` 10/60 s |
| Vars | `WEB_ORIGIN=https://ghostroute-kiro.vercel.app`, `ALLOWED_ORIGINS=https://ghostroute-kiro.vercel.app,https://ghostroute-kiro-*.vercel.app,http://localhost:5173`, `OPENAI_MODEL=gpt-4o-mini`, `AI_TOTAL_BUDGET_USD=4`, `AI_DAILY_CAP_USD=0.5`, `AI_PRICE_INPUT_PER_MTOK=0.15`, `AI_PRICE_OUTPUT_PER_MTOK=0.6`, `AI_MAX_INPUT_CHARS=10000`, `AI_MAX_OUTPUT_TOKENS=2000`, `AI_TIMEOUT_MS=20000`, `AI_RATE_LIMIT_PER_IP=5` |
| Secrets (names only) | `OPENAI_API_KEY` (type `secret_text`, from `wrangler secret list`) |

Deploy fix: `wrangler.toml` bound D1 as `ghostroute_db`, but the code reads `env.DB`. The binding is now `DB`.

## D1 database

| Item | Value |
|---|---|
| Name | `ghostroute-db` (already existed and was reused) |
| ID | `bab0e42f-880a-4fb8-bd42-e97d75ffa06f` |
| Migrations applied (`--remote`) | `0001_initial_schema.sql`, `0002_idempotency_scope_key_unique.sql`, `0003_reports_dismissed_status_and_resolution_note.sql`, `0004_ai_usage_ledger_and_cache.sql`, `0100_worker_rate_limits.sql` |
| `migrations list --remote` | "No migrations to apply!" |
| Tables | `ai_cache`, `ai_usage`, `capability_tokens`, `d1_migrations`, `idempotency_keys`, `reports`, `route_versions`, `routes`, `worker_rate_limits` (plus the internal `_cf_KV`, `sqlite_sequence`) |

## Production smoke test

Command: `node apps/worker/scripts/smoke.mjs https://ghostroute-api.delealufejoel.workers.dev [--live]`. The script uses synthetic data and revokes every route it creates. It was run against both deployed versions, and every check passed each time.

| Check | Result |
|---|---|
| `GET /api/health` 200 with `db: ok` | PASS |
| CORS echoes `https://ghostroute-kiro.vercel.app` | PASS |
| CSP header present | PASS |
| CORS refuses `https://evil.example` | PASS |
| `POST /api/compile` with `preferLocal` returns `compiler: rules`, `fallbackReason: USER_PREFERS_LOCAL` | PASS |
| `POST /api/routes` 201, share URL on the web origin | PASS |
| GPS anchor on checkpoint 0 round-trips identically; checkpoint 1 stays without an anchor | PASS |
| Recipient-token GET 200 | PASS |
| Bad token GET 403 | PASS |
| Recipient token 403 on list reports, publish and revoke | PASS |
| Two identical reports with different idempotency keys share one `reportId`; the author list shows `occurrenceCount: 2` | PASS |
| Publish with `If-Match` returns version 2; a repeat with the stale `If-Match` returns 409 | PASS |
| Recipient sees v2, anchor kept | PASS |
| Author revoke 200 `REVOKED`; recipient GET afterwards 403 | PASS |

The checks above are 22 in total. A separate manual CORS check gave these results: `https://ghostroute-kiro-git-main-abc.vercel.app` and `http://localhost:5173` are allowed. `https://ghostroute-kiro.vercel.app.evil.example` and `https://evilghostroute-kiro-x.vercel.app` are refused.

## Live OpenAI check (through the deployed Worker)

Input: "From the junction by the Total filling station, go straight reach the yellow church, then branch left before the big mango tree; the house na the one with blue gate"

| Item | Result |
|---|---|
| `GET /api/ai/status` | `available: true`, model `gpt-4o-mini` |
| First compile | `compiler: ai` |
| Landmarks | "Total filling station", "yellow church", "big mango tree", "blue gate". All 4 are verbatim substrings of the input. |
| Ledger row | `SETTLED`, `gpt-4o-mini`, 539 input tokens, 158 output tokens, `actual_usd` 0.000176 (equals 539 × $0.15/M + 158 × $0.60/M) |
| Second compile, same text | `compiler: ai`, same landmarks. `ai_usage` still has exactly 1 row and `ai_cache` has 1 row, so the cache hit added no spend. |
| Total OpenAI-backed requests | 2: one miss, one cache hit. The ledger was empty before the test. |

## Vercel (web)

**Live at https://ghostroute-kiro.vercel.app.** It was first deployed from the dashboard (commit `9f83e1a`) and is now auto-deployed from `main` via Vercel Git. The new build is live: the journey header shows "Version 1 · saved on this device 4 Dec 2026, 08:30".

The Worker's current version is `0d96c6f3-87c0-4e61-a9a7-9b49c0b2abda` (main HEAD 39066fc). The production smoke test after the redeploy: SMOKE OK. Live OpenAI check: `compiler=ai`, all 4 landmarks verbatim ("Total filling station", "yellow church", "big mango tree", "blue gate"), a repeat call served from cache with `compiler=ai`, `/api/ai/status` `available=true`, model `gpt-4o-mini`.

Earlier Vercel build failure and fix: the first Vercel build used Node 26, which tried to compile `better-sqlite3` (an API-only dependency) during `npm ci` and failed. Commit `9f83e1a` pins Node 22 (`.nvmrc`, `package.json`) and changes the install command in `vercel.json` to `npm ci --workspace @ghostroute/web --include-workspace-root`, so only the web workspace is installed. (The CLI attempt before that, `npx vercel whoami`, had timed out and nothing was deployed by CLI.)

### Production verification (against the Vercel deployment)

| Check | Result |
|---|---|
| `/` | 200 |
| SPA deep link `/route/<id>` | 200 |
| `/sw.js` | 200 |
| `/manifest.webmanifest` | 200 |
| CSP header | Served. Allows only `'self'`, `https://ghostroute-api.delealufejoel.workers.dev` and `https://tiles.openfreemap.org` |
| Production JS bundle | Contains the Worker URL. Does not contain `OPENAI_API_KEY` |
| CORS preflight (OPTIONS from the Vercel origin to Worker `/api/compile`) | 204, `Access-Control-Allow-Origin: https://ghostroute-kiro.vercel.app` |
| CORS POST `/api/compile` from the Vercel origin | 200, same ACAO. `compiler=rules` (with `preferLocal`) |

All screenshots in `docs/submission/screenshots/`, including `home-*`, were refreshed at 39066fc. Playwright MCP captured `prod-mcp-hybrid-1280.png` and `prod-mcp-geographic-1280.png` against the live site (details in [KIRO-USAGE.md](KIRO-USAGE.md)).

`vercel.json` (as originally prepared; the install command is now `npm ci --workspace @ghostroute/web --include-workspace-root`): `framework: vite`, `installCommand: npm ci`, `buildCommand: npm run build --workspace @ghostroute/web`, `outputDirectory: apps/web/dist`, SPA rewrite, and this CSP:

```
default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob: https://tiles.openfreemap.org; connect-src 'self' https://ghostroute-api.delealufejoel.workers.dev https://tiles.openfreemap.org; worker-src 'self' blob:; child-src blob:; manifest-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests
```

`style-src` stays `'self'`. MapLibre GL 6.20.0 sets styles only through the CSSOM (`element.style.*`), which CSP does not restrict. Its only `innerHTML` use is `Popup.setHTML`, which the app never calls, and the map components use no inline style attributes.

### Dashboard deployment steps (GitHub)

1. Push the repository to GitHub.
2. At https://vercel.com/new, import the repository and name the project `ghostroute-kiro` so the URL is `https://ghostroute-kiro.vercel.app`, which matches `WEB_ORIGIN` and `ALLOWED_ORIGINS`.
3. Leave Root Directory as the repository root. `vercel.json` supplies the framework, install command, build command and output directory, so do not override them.
4. Under Settings → Environment Variables, add `VITE_API_URL` = `https://ghostroute-api.delealufejoel.workers.dev` for Production (and Preview if wanted). This is the only variable; never add `OPENAI_API_KEY` to Vercel.
5. Deploy. Then check the site: it loads, the response has the `Content-Security-Policy` header, and creating a route in the browser makes requests to the Worker URL without CORS or CSP errors in the console.
6. If Vercel assigns a different production domain, update `WEB_ORIGIN` and `ALLOWED_ORIGINS` in `apps/worker/wrangler.toml` and run `npx wrangler deploy` from `apps/worker`.

## Type check

`npx tsc --noEmit` in `apps/worker`: exit 0.
