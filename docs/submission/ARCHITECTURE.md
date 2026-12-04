# Architecture

## Packages

| Package | Stack | Owns |
|---|---|---|
| `packages/core` (`@ghostroute/core`) | TypeScript, Zod | Schemas and inferred types, rules compiler, graph validator, publish gate, navigation state machine, geo (Haversine, proximity verdict, GPS assist). No I/O: time and ids are passed in |
| `apps/api` | Express, better-sqlite3 | Framework-agnostic handlers (`src/handlers`), DB repositories, capability authorization, report dedup, versioning, AI services (`src/services/ai`). Express wiring (`src/routes`) is used for local dev and tests |
| `apps/worker` | Hono, Cloudflare Workers, D1 | Fetch adapter that maps requests to the same handlers, D1 `Database` adapter, CORS and security headers, Worker rate limiting, D1 migrations |
| `apps/web` | React, Vite, Tailwind, Workbox (vite-plugin-pwa), idb, MapLibre GL | Authoring UI, journey UI, maps, IndexedDB, service worker, sync managers |
| `tests/` | Vitest, Playwright | Integration tests, e2e specs, synthetic fixtures |

The web app and the API both import schemas and types only from `@ghostroute/core`. `apps/web` never imports `apps/api`. The Worker imports handlers from `apps/api/src` by relative path, because they are written against a small `Database` interface (prepare, bind, first, all, run, batch) and use only Web APIs.

## System

```mermaid
flowchart TB
  subgraph Browser["Browser (installable PWA)"]
    UI["React UI<br/>authoring, journey, maps, dashboard"]
    CORE_W["@ghostroute/core<br/>(compiler runs on device as fallback)"]
    SW["Service worker<br/>precache app shell,<br/>NetworkFirst /api/routes"]
    IDB[("IndexedDB 'ghostroute' v3<br/>savedRoutes, journeyProgress, pendingReports,<br/>recipientCredentials, drafts, publishQueue")]
    UI --> CORE_W
    UI <--> IDB
    UI --- SW
  end
  VERCEL["Vercel: static build of apps/web<br/>(live, auto-deployed from main)"] -- serves --> Browser
  Browser -- "fetch, capability token in header" --> WRK
  subgraph CF["Cloudflare"]
    WRK["Worker (Hono)<br/>CORS, security headers, rate limits, body cap"]
    HAND["Shared handlers (apps/api/src/handlers)<br/>validate, authorize, logic, validate response"]
    D1[("D1: routes, route_versions, capability_tokens,<br/>reports, idempotency_keys, ai_usage, ai_cache,<br/>worker_rate_limits")]
    WRK --> HAND --> D1
  end
  HAND -- "AI compile only, key is a Worker secret" --> OAI["OpenAI Responses API"]
  Browser -. "Geographic view only, online, never cached" .-> OFM["OpenFreeMap tiles"]
  subgraph Local["Local dev and tests"]
    EXP["Express + better-sqlite3"] --> HAND
  end
```

## Compile pipeline

`POST /api/compile` is the only unauthenticated endpoint. Per-IP rate limited.

```mermaid
flowchart TD
  A["POST /api/compile {text, preferLocal}"] --> V{"Zod request valid?"}
  V -- no --> E422["422 VALIDATION_ERROR"]
  V -- yes --> P{"preferLocal?"}
  P -- yes --> R["Rules compiler (core compile)<br/>fallbackReason USER_PREFERS_LOCAL"]
  P -- no --> K{"AI configured, enabled,<br/>text within AI_MAX_INPUT_CHARS?"}
  K -- no --> R2["Rules compiler<br/>fallbackReason NO_KEY or BUDGET"]
  K -- yes --> IP{"Per-IP AI limit<br/>(per hour) reached?"}
  IP -- yes --> R3["Rules compiler, RATE_LIMIT"]
  IP -- no --> CA{"Cache hit on<br/>hash(prompt version, model, text)?"}
  CA -- yes --> CV["Convert cached model JSON"]
  CA -- no --> RES{"Ledger reserve (worst case)<br/>within daily cap and total budget?"}
  RES -- denied --> R4["Rules compiler, BUDGET or DAILY_CAP"]
  RES -- ok --> OAI["OpenAI call<br/>timeout, one retry on 5xx or network error,<br/>no retry on 429 or timeout"]
  OAI -- failure --> REL["Release reservation"] --> R5["Rules compiler<br/>RATE_LIMIT, TIMEOUT, UPSTREAM_ERROR"]
  OAI -- ok --> SET["Settle actual tokens and cost"] --> CV
  CV --> G["Grounding: keep only items whose sourceText<br/>is a verbatim substring of the author's text"]
  G --> M["Merge: every deterministic question is kept and re-targeted;<br/>model issues and Low-confidence landmarks become UNRESOLVED questions;<br/>no anchors, no invented text"]
  M --> Z{"RouteDraft schema valid?"}
  Z -- no --> R6["Rules compiler, INVALID_OUTPUT"]
  Z -- yes --> OUT["200 {draft, compiler: 'ai'}"]
  R --> OUT2["200 {draft, compiler: 'rules', fallbackReason}"]
  R2 --> OUT2
  R3 --> OUT2
  R4 --> OUT2
  R5 --> OUT2
  R6 --> OUT2
```

The web client also falls back to the core compiler on the device when the server cannot be reached ("Compiled on this device"). The AI compiler is never called during navigation. The settle step records spend before the output is checked, so a malformed model response still counts toward the budget and is not cached.

## Navigation state machine

Pure `transition(state, action)` in `packages/core/src/state-machine`. The web layer persists to IndexedDB before rendering the next checkpoint.

```mermaid
stateDiagram-v2
  [*] --> IDLE
  IDLE --> ACTIVE: start
  ACTIVE --> CHECKPOINT_CONFIRMED: confirm "I'm here"
  ACTIVE --> UNCERTAIN: "I can't find it"
  UNCERTAIN --> CHECKPOINT_CONFIRMED: confirm (always available)
  UNCERTAIN --> ACTIVE: back
  CHECKPOINT_CONFIRMED --> ACTIVE: advance (not last)
  CHECKPOINT_CONFIRMED --> COMPLETE: advance (last)
  COMPLETE --> [*]
```

GPS fixes and proximity verdicts are inputs to the display only. They are not actions, so they cannot change this state (Property 32).

## Offline sync and publish queue

```mermaid
sequenceDiagram
  participant T as Traveler UI
  participant I as IndexedDB
  participant S as Sync manager
  participant A as API (Worker)
  T->>I: confirm checkpoint (write journey first)
  T->>I: report offline: add to pendingReports with idempotency key
  Note over S: 'online' event
  S->>I: read pendingReports, oldest first
  loop each unsent report
    S->>A: POST /api/routes/:id/reports (recipient token, Idempotency-Key)
    alt 2xx
      S->>I: remove from queue
    else transient (network, timeout, 5xx, 429)
      S->>S: back off 1 s, 2 s, 4 s (3 retries)
      S->>I: mark FAILED after the third failure
    end
  end
  participant AU as Author UI
  AU->>I: autosave draft
  AU->>I: queue gated draft in publishQueue (idempotency key)
  S->>A: POST /api/routes (Idempotency-Key) in queue order
  alt 201
    S->>I: save AUTHOR token on device, mark published
  else 409 (already created)
    S->>I: mark done, no second route
  else 422
    S->>I: keep draft, store server reasons
  end
```

A report with no stored recipient credential stays queued instead of failing. Version conflicts on publish (`If-Match` mismatch) are shown to the author and the draft is kept.

## Data model

Source: `apps/api/src/db/migrations.ts` (SQLite) and `apps/worker/migrations/*.sql` (D1: `0001_initial_schema`, `0002_idempotency_scope_key_unique`, `0003_reports_dismissed_status_and_resolution_note`, `0004_ai_usage_ledger_and_cache`, `0100_worker_rate_limits`).

| Table | Columns (summary) | Notes |
|---|---|---|
| `routes` | `id` PK, `author_token_hash`, `current_version`, `status` (DRAFT, PUBLISHED, REVOKED), `pending_reports`, `revision`, `revoked_at`, timestamps | `revision` is the optimistic-concurrency value behind `If-Match` |
| `route_versions` | `id` PK, `route_id` FK, `version_number` (>= 1), `payload` JSON, `status` (CURRENT, SUPERSEDED), `published_at`; unique `(route_id, version_number)` | Unique partial index: at most one CURRENT per route. Triggers abort any update except CURRENT to SUPERSEDED, and abort deletes |
| `capability_tokens` | `id` PK, `route_id` FK, `token_hash` UNIQUE, `capability_type` (AUTHOR, RECIPIENT), `expires_at`, `revoked_at`, `created_at` | Plaintext is never stored |
| `reports` | `id` PK, `route_id` FK, `route_version`, `checkpoint_index`, `report_type` (MISSING_LANDMARK, CHANGED_LANDMARK, BLOCKED_PATH), `note`, `status` (OPEN, SUPERSEDED, RESOLVED, DISMISSED), `occurrence_count`, `reporter_ids` JSON, `author_notified_at`, `resolution_note`, timestamps | Dedup index on `(route_id, route_version, checkpoint_index, report_type, updated_at)` |
| `idempotency_keys` | `key`, `route_id` FK, `scope`, `request_hash`, `status_code`, `response_body`, `created_at`; PK `(route_id, scope, key)`; unique `(scope, key)` | `key` holds the SHA-256 of the client's key |
| `ai_usage` | `id` PK, `created_at`, `day`, `request_hash`, `model`, `status` (RESERVED, SETTLED, RELEASED), `reserved_usd`, `actual_usd`, `input_tokens`, `output_tokens`, `ip_hash` | The AI ledger. `ip_hash` is a hash |
| `ai_cache` | `request_hash` PK, `created_at`, `expires_at`, `response_json` | Text-hash cache (7-day TTL in code) |
| `worker_rate_limits` | D1 rate-limit counter (`0100_worker_rate_limits.sql`) | Used when Cloudflare ratelimit bindings are absent or `RATE_LIMIT_BACKEND=d1` |

Geographic anchors are optional fields inside the route payload JSON (a `GeographicAnchorSchema` in core: `lat`, `lng`, `accuracyM`, `capturedAt`), not a separate table. The production smoke test checked that an anchor on checkpoint 0 round-trips identically.

## API contract

All bodies are JSON validated with Zod before logic, and responses are validated before sending. Error envelope: `{ error: { code, message, fields? } }` with codes `VALIDATION_ERROR` (422), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409), `RATE_LIMITED` (429), `INTERNAL_ERROR` (500). Capability token is read from `Authorization: Bearer`, `X-Capability-Token`, or a single `token` query parameter. Wrong, expired, revoked or unknown token: the same 403 text.

| Method and path | Auth | Request schema | Response schema | Limiter |
|---|---|---|---|---|
| `GET /api/health` | none | none | status and db check | general |
| `POST /api/compile` | none | `CompileRequestSchema` (`text`, `preferLocal`) | `CompileResponseSchema` (`draft`, `compiler`, `fallbackReason`) | compile |
| `GET /api/ai/status` | none | none | `AiStatusResponseSchema` (`available`, `reason`, `model`; no spend figures) | general |
| `POST /api/routes` | none (creates the route and returns tokens). Optional `Idempotency-Key` | `CreateRouteRequestSchema` | `CreateRouteResponseSchema` (201) | createRoute |
| `GET /api/routes/:routeId` | AUTHOR or RECIPIENT of that route | none | `RouteSnapshotResponseSchema` | tokenBearing |
| `POST /api/routes/:routeId/publish` and `POST /api/routes/:routeId/versions` | AUTHOR. Optional `Idempotency-Key`, `If-Match` | `PublishVersionRequestSchema` | `PublishVersionResponseSchema` | general |
| `DELETE /api/routes/:routeId` | AUTHOR | none | `RevokeRouteResponseSchema` | general |
| `POST /api/routes/:routeId/tokens/rotate` | AUTHOR | rotate request | `RotateTokenResponseSchema` | general |
| `POST /api/routes/:routeId/reports` | RECIPIENT. Optional `Idempotency-Key`, `X-Route-Version` | `CreateReportRequestSchema` | `CreateReportResponseSchema` | reports |
| `GET /api/routes/:routeId/reports` | AUTHOR | none | `ReportsResponseSchema` | general |
| `PATCH /api/routes/:routeId/reports/:reportId` | AUTHOR | `UpdateReportRequestSchema` | `UpdateReportResponseSchema` | general |

Default limits per IP per 60 s: general 300, tokenBearing 30, reports 20, compile 20, createRoute 10. AI compiles have their own per-IP limit per hour (`AI_RATE_LIMIT_PER_IP`, 5 in `wrangler.toml`). Source: `apps/worker/src/app.ts`, `apps/api/src/routes/*.ts`, `apps/worker/wrangler.toml`.

## Security boundaries

- **Authorization is server-side.** Every endpoint except `/api/compile`, `/api/ai/status`, `/api/health` and route creation checks the capability, route id and type. Hidden UI and IndexedDB contents are never trusted.
- **Tokens.** 256-bit random, base64url (43 chars), SHA-256 hash stored. Plaintext is returned once. Rotation invalidates earlier recipient tokens, revocation sets the route REVOKED and all token rows revoked.
- **Redaction.** Logs and error bodies pass through a redactor. The Worker request log redacts the path and query. The web client removes `?token=` from the address bar after loading a share link. Tokens live in IndexedDB only, not in localStorage.
- **Headers.** The Worker sets security headers and CORS from an allow-list (no `*`; one wildcard hostname segment is allowed inside an entry for Vercel previews). The Vercel config sets a CSP limited to self, the Worker origin and `tiles.openfreemap.org`. `Referrer-Policy: no-referrer` is required by the steering because share URLs carry the token.
- **Secrets.** `OPENAI_API_KEY` exists only as a Worker secret (or `.env.local` locally). It is never in the client bundle; `npm run check:secrets` scans `apps/web/dist`.
- **Coordinates.** Traveler positions stay on the device. Property 39 checks that traveler requests contain no coordinates. Anchors are author-supplied and are part of the route payload.
- **AI.** The model sees only the author's text. Output is schema-validated, grounded to verbatim spans, and goes through the clarification gate. Spend is capped by the ledger.

## Key decisions

| Decision | Reason |
|---|---|
| Vite, not Next.js | The app is a client-side PWA with no server rendering. Vercel serves a static build and the API runs separately on Workers. Next.js would add a server runtime that nothing uses |
| Workers + D1 with shared handlers | Free tier, always on, near the user. The handlers use only Web APIs, so one implementation serves Workers and Express. A differential property test (Property 41) compares the D1 and SQLite adapters |
| Express and SQLite kept for dev and tests | Fast local runs, no Cloudflare account needed, in-memory SQLite for API tests. Express is not deployed |
| Capability tokens instead of accounts | Authors and recipients share a link. There are no passwords or personal data to protect. Rotation and revocation give control |
| Ledger atomicity with a single conditional INSERT | D1 has no interactive transactions. One INSERT ... SELECT ... WHERE checks total and daily spend and inserts only if both pass, so two concurrent requests cannot both see free budget |
| No tile caching, MapLibre kept out of the precache | Respects the tile provider, keeps install size down, and keeps the offline promise on the Adventure map, which needs no network |
| Immutable versions enforced in the database | Triggers reject edits and deletes, so a bug in a handler cannot rewrite what travelers already saved |
| Idempotency keys on create, publish and report | Offline replays and retries cannot duplicate routes or reports |
