# Deployment

Current state (from [DEPLOYMENT-STATUS.md](DEPLOYMENT-STATUS.md), recorded 3 Dec 2026):

| Part | State |
|---|---|
| Cloudflare Worker `ghostroute-api` | **Live** at https://ghostroute-api.delealufejoel.workers.dev. D1 database `ghostroute-db` has all 5 migrations applied. `OPENAI_API_KEY` is set as a secret. Free tier, nothing purchased |
| Vercel web app | **Live** at https://ghostroute-kiro.vercel.app, first deployed from the dashboard at commit `9f83e1a`, now auto-deployed from `main` via Vercel Git (main HEAD 39066fc). Verification table in [DEPLOYMENT-STATUS.md](DEPLOYMENT-STATUS.md). Worker current version `0d96c6f3-87c0-4e61-a9a7-9b49c0b2abda`, D1 `ghostroute-db` |

Vercel build note: an earlier build failed because Node 26 tried to compile `better-sqlite3` during install. Commit `9f83e1a` pins Node 22 and sets the install command to `npm ci --workspace @ghostroute/web --include-workspace-root` (web workspace only). `vercel.json` carries that command, so do not override it in the UI.

Run the npm commands from the repo root unless a `cwd` is given. Never paste a secret into a command line, a file in the repo, or a chat. Wrangler reads the secret value from a prompt.

## 1. Cloudflare Worker and D1

Prerequisites: a Cloudflare account, `npm ci` done, and `npx wrangler login` completed once (opens a browser).

These steps are already done for the live deployment. They are listed so the deployment can be reproduced in another account.

1. **Create the database** (skip if it exists; `ghostroute-db` already exists):
   ```bash
   npx wrangler d1 create ghostroute-db
   ```
   Copy the printed `database_id` into `database_id` under `[[d1_databases]]` in `apps/worker/wrangler.toml`. Keep `binding = "DB"`: the code reads `env.DB`. A different binding name caused a deploy failure earlier.
2. **Apply migrations to the remote database:**
   ```bash
   npm run migrate:d1:remote
   ```
   This runs `wrangler d1 migrations apply ghostroute-db --remote` in `apps/worker` (files in `apps/worker/migrations`). To check: `npx wrangler d1 migrations list ghostroute-db --remote` from `apps/worker` should report no migrations to apply. For local development use `npm run migrate:d1`.
3. **Set the OpenAI secret** (optional; without it the rules compiler is used):
   ```bash
   npx wrangler secret put OPENAI_API_KEY
   ```
   Run it with `cwd` set to `apps/worker`. Wrangler prompts for the value. Type or paste it at the prompt. Do not pass it as an argument. Confirm only the name exists: `npx wrangler secret list`.
4. **Check the vars** in `apps/worker/wrangler.toml` `[vars]`: `WEB_ORIGIN`, `ALLOWED_ORIGINS`, the `AI_*` limits, `OPENAI_MODEL`. They are not secrets.
5. **Deploy:**
   ```bash
   npm run deploy:worker
   ```
   The output prints the Worker URL.
6. **Smoke test:**
   ```bash
   node apps/worker/scripts/smoke.mjs https://ghostroute-api.delealufejoel.workers.dev
   ```
   Add `--live` to include a real OpenAI compile (costs a fraction of a cent, recorded in the ledger). The script uses synthetic data and revokes the routes it creates.

Rate limiting uses the Cloudflare `ratelimits` bindings in `wrangler.toml`. Remove those blocks, or set `RATE_LIMIT_BACKEND = "d1"`, to use the exact D1 counter instead. Keep the binding limits equal to `defaultRateLimits` in `apps/api/src/middleware/rateLimitConfig.ts`.

## 2. Vercel (dashboard)

These steps were done through the dashboard (the CLI route failed with no response from api.vercel.com within 45 s). `vercel.json` already contains the settings below, so do not override them in the UI.

1. Make sure the code is on GitHub (the repository can stay private for the import if the Vercel GitHub app has access).
2. Go to https://vercel.com/new and **import the repository** `ometere123/ghostroute`.
3. **Project name:** `ghostroute-kiro`. This gives `https://ghostroute-kiro.vercel.app`, which matches `WEB_ORIGIN` and `ALLOWED_ORIGINS`.
4. **Framework preset:** Vite.
5. **Root directory:** the repository root (leave empty).
6. **Install command:** `npm ci --workspace @ghostroute/web --include-workspace-root` (from `vercel.json`; installs only the web workspace so `better-sqlite3` is not compiled).
7. **Build command:** `npm run build --workspace @ghostroute/web`.
8. **Output directory:** `apps/web/dist`.
9. **Environment variables** (Production, and Preview if wanted): `VITE_API_URL` = `https://ghostroute-api.delealufejoel.workers.dev`. This is the only variable. Never add `OPENAI_API_KEY` to Vercel.
10. **Deploy.**
11. **Confirm the domain.** In Project Settings, Domains, check that the production domain is exactly `ghostroute-kiro.vercel.app`. If Vercel assigned another name, update `WEB_ORIGIN` and `ALLOWED_ORIGINS` in `apps/worker/wrangler.toml` (and the CSP `connect-src` is unaffected, because it lists the Worker origin) and redeploy the Worker with `npm run deploy:worker`.
12. **Verify.** The site loads, the response carries a `Content-Security-Policy` header, creating a route sends requests to the Worker URL with no CORS or CSP errors in the console, and a share link opens on the Vercel origin. The Geographic map needs `tiles.openfreemap.org`, which the Vercel CSP already allows.

CORS: `ALLOWED_ORIGINS` accepts the production domain, `https://ghostroute-kiro-*.vercel.app` previews and `http://localhost:5173`. A manual check allowed those and refused look-alike hosts such as `https://ghostroute-kiro.vercel.app.evil.example`.

## 3. Local development

```bash
npm ci
cp .env.example .env.local      # optional; .env.local is git-ignored and read by the Express API
npm run dev                     # Express API on :3000 and Vite dev server
```

Express uses SQLite (`DATABASE_PATH`, default set in code; run `npm run migrate` to create tables). Vite proxies `/api` to `http://localhost:3000` (override with `VITE_API_TARGET`). To run the Worker locally instead: put secrets in `apps/worker/.dev.vars` (git-ignored), then `npm run migrate:d1` and `npm run dev:worker`. To serve the built web app from Express: `npm run build` then `npm run start`.

## 4. Environment variables

| Variable | Where | Secret? | Purpose |
|---|---|---|---|
| `OPENAI_API_KEY` | Worker secret, `.env.local`, `apps/worker/.dev.vars` | **Yes** | AI compiler. Empty means rules compiler only |
| `OPENAI_MODEL` | Worker var (`gpt-4o-mini`), env | No | Model name |
| `AI_TOTAL_BUDGET_USD` | Worker var (`4`), env | No | Hard total spend limit for this app's calls |
| `AI_DAILY_CAP_USD` | Worker var (`0.5`), env | No | Daily cap |
| `AI_PRICE_INPUT_PER_MTOK`, `AI_PRICE_OUTPUT_PER_MTOK` | Worker vars (`0.15`, `0.6`), env | No | Price per 1M tokens for the model. Update both if the model changes |
| `AI_MAX_INPUT_CHARS`, `AI_MAX_OUTPUT_TOKENS`, `AI_TIMEOUT_MS` | Worker vars (`10000`, `2000`, `20000`) | No | AI request limits |
| `AI_RATE_LIMIT_PER_IP` | Worker var (`5`) | No | AI compiles per IP per hour |
| `WEB_ORIGIN` | Worker var, env | No | Web origin used to build share URLs |
| `ALLOWED_ORIGINS` | Worker var, env | No | Comma-separated CORS allow-list. No bare `*` |
| `BODY_LIMIT_BYTES` | Worker, optional | No | Max JSON body, default 262144 |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_GENERAL`, `RATE_LIMIT_TOKEN_BEARING`, `RATE_LIMIT_REPORTS`, `RATE_LIMIT_COMPILE`, `RATE_LIMIT_CREATE_ROUTE` | optional | No | Per-IP limits (defaults 300, 30, 20, 20, 10 per 60 s). On the Worker they apply to the D1 counter only |
| `RATE_LIMIT_BACKEND` | Worker, optional | No | `d1` forces the D1 counter |
| `PORT`, `DATABASE_PATH`, `WEB_DIST_DIR` | Express only | No | Local server settings (`PORT` default 3000) |
| `VITE_API_URL` | Vercel, build time | No (public) | API origin for the deployed web app. Leave empty in dev so the proxy is used |
| `VITE_API_TARGET` | local Vite | No | Dev proxy target |

The AI budget counts only calls this app makes and recorded in `ai_usage`. It does not see other usage on the same OpenAI account, so use a dedicated key or project and set a spend limit at the provider as well.

## 5. Backups and recovery

- **Export** (copy of data and schema as SQL), from `apps/worker`:
  ```bash
  npx wrangler d1 export ghostroute-db --remote --output=ghostroute-backup.sql
  ```
  The file contains route payloads, token hashes and report data. Keep it out of the repo (add it to `.gitignore` or store it elsewhere) and treat it as sensitive.
- **Time Travel** (point-in-time restore, available for D1):
  ```bash
  npx wrangler d1 time-travel info ghostroute-db
  npx wrangler d1 time-travel restore ghostroute-db --timestamp=<unix-or-ISO-time>
  ```
  Restoring overwrites the live database. Export first.
- **Restore from an export** into a new database: create a database, then `npx wrangler d1 execute <name> --remote --file=ghostroute-backup.sql`. Update `database_id` and redeploy.
- **Rollback the Worker:** `npx wrangler rollback` (from `apps/worker`) returns to a previous version. `wrangler deployments list` shows versions.
- **Revoke a leaked route link:** the author uses the revoke action in the app (`DELETE /api/routes/:routeId`). Rotate a recipient link with `POST /api/routes/:routeId/tokens/rotate`.
- **If the OpenAI key leaks:** revoke it at OpenAI, then run `npx wrangler secret put OPENAI_API_KEY` with a new key.

Backup and recovery commands above are standard Wrangler commands. They were not run as part of the recorded deployment, so verify them against `npx wrangler d1 --help` for your Wrangler version (4.170.0 was used).
