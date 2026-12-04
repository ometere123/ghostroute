---
inclusion: always
---

# Architecture Conventions

## Monorepo

npm workspaces with three top-level packages (Requirement 19.1), plus `apps/worker` (Cloudflare Worker + D1, added by Requirement 20.1). `apps/worker` is a thin adapter over the same `apps/api/src/handlers/*` that Express uses; D1 migrations mirror the SQLite ones. Local dev and tests stay on Express and SQLite (Requirement 20.7).

| Package | Stack | Owns |
|---|---|---|
| `packages/core` (`@ghostroute/core`) | TypeScript, Zod | Zod schemas, inferred types, compiler, graph validator, navigation state machine, pure utils |
| `apps/api` | Node.js, Express, better-sqlite3 | Persistence, capability-token authorization, report dedup, versioning |
| `apps/web` | React, Vite, Tailwind, Workbox (vite-plugin-pwa), idb | Authoring UI, navigation UI, IndexedDB, service worker |

```
apps/web/src/      components/ flows/ hooks/ idb/ service-worker/ store/
apps/api/src/      db/ routes/ middleware/ services/
packages/core/src/ compiler/ graph/ state-machine/ schemas/ types/ utils/ geo/ (provider.ts, routedPath.ts)
tests/             fixtures/ (synthetic routes)  e2e/ (Playwright)
.kiro/             specs/ steering/ hooks/
docs/submission/
```

## Layering rules

- `packages/core` has **no I/O**: no `fs`, network, database, IndexedDB, `Date.now()`/`Math.random()` hidden inside logic, or DOM. Pass time and ids in as arguments. Core functions are pure and deterministic.
- `apps/api` imports from core, never from `apps/web`.
- `apps/web` imports from core, never from `apps/api`.
- Import shared types and schemas only from `@ghostroute/core`. Never redefine them locally (Requirements 19.2 to 19.4).

## Zod is the single source of truth

- Every shared shape is a Zod schema in `packages/core/src/schemas/`. Types come from `z.infer<typeof XSchema>` in `packages/core/src/types/`. Do not hand-write a parallel interface.
- The API validates every request body with Zod before any business logic (422 with per-field errors) and every response body before sending (500 and a logged mismatch). Handler pipeline: validate request, authorize capability, run logic, validate response, send.
- Error envelope: `{ error: { code, message, fields? } }`. Codes: `VALIDATION_ERROR` (422), `FORBIDDEN` (403), `NOT_FOUND` (404), `INTERNAL_ERROR` (500), `QUOTA_EXHAUSTED` (429, Geo_Proxy daily cap; distinct from `RATE_LIMITED`).
- IndexedDB records read back from storage are parsed with the same schemas.

## Offline-first rules

- Navigation reads only from IndexedDB (`savedRoutes`, `journeyProgress`, `pendingReports`). Advancing a journey must never need a network request.
- Write the journey record to IndexedDB **before** rendering the next checkpoint.
- The service worker precaches the app shell and serves `index.html` for navigations. `/api/routes` uses NetworkFirst with a cache fallback.
- Saving a snapshot is idempotent: the same route version saved twice leaves one entry.
- Reports made offline go to `pendingReports`. Sync them in order on reconnect, retrying 3 times with exponential back-off (1 s, 2 s, 4 s), then mark `FAILED` and show it in the UI. Never retry a fourth time.
- Offline, show "Last synced: [date-time]" and do not block navigation. A revoked route blocks starting or resuming. A stale route gets a "Route Updated" badge.
- Service worker updates show a non-blocking "Reload to update" banner. Never force a refresh mid-journey.

## Route graph invariants

A route is publishable only if all of these hold. They are enforced in core and re-checked by the API:

1. At least 2 checkpoints. Removing a checkpoint that would leave fewer than 2 is blocked.
2. Every checkpoint has a non-empty instruction and at least 1 landmark cue. Recovery instructions are optional.
3. The graph has no cycles, no orphan checkpoints and no dead ends other than the final checkpoint (`validateGraph`).
4. There are no unresolved Clarification Questions.
5. Checkpoint order is the order of the array, and reordering is reversible (move down then up restores the original).
6. Route versions are immutable once inserted. Version numbers are monotonic: previous highest + 1, or 1. Publishing supersedes older versions and their open reports.

## Navigation state machine

Pure `transition(state, action)` in core with states `IDLE`, `ACTIVE`, `CHECKPOINT_CONFIRMED`, `UNCERTAIN`, `COMPLETE` (terminal). The web layer does persistence and rendering. `UNCERTAIN` always keeps the confirm action available.

## Data

- SQLite tables: `routes`, `route_versions`, `capability_tokens`, `reports`. Use parameterized statements only.
- Geo-discovery adds `geo_usage`, `geo_usage_ip` and `geo_cache` (migration 5, mirrored in D1) and a nullable `idempotency_keys.author_token_hash`. The Geo_Proxy lives in `apps/api/src/handlers/geo.ts` and is exposed at `/api/geo/*` by both Express and `apps/worker`. `GEOAPIFY_API_KEY` is read server-side only. Cache keys never contain raw user coordinates.
- Report dedup key: (route_id, route_version, checkpoint_index, report_type) within 48 hours. A match increments `occurrence_count`, and a third occurrence notifies the author once.

## Conventions

- TypeScript `strict`. No `any` without a comment explaining why.
- Prefer small pure functions. Keep side effects at the edges (API handlers, idb layer, hooks).
- Test fixtures are synthetic routes under `tests/fixtures/`. Never use real people's names or addresses.
