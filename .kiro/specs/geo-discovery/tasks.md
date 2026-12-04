# Implementation Plan: geo-discovery

## Overview

Language: TypeScript across `packages/core`, `apps/api`, `apps/worker` and `apps/web`. Tasks are ordered release-critical first (core, API, publish safety, server gate), then web features, then verification, deployment and docs. Each sub-task lists the files it owns so parallel agents do not collide. Two sub-tasks that touch the same file are always in different waves.

Rules for every agent:
- Never print, log, echo or commit `GEOAPIFY_API_KEY`. It is already a Worker secret and is in the root `.env.local`. Tasks only read it through `process.env` (Express) or the Worker `env` binding.
- Nothing under `.kiro/specs/ghostroute/` is modified. All schema changes are optional fields.
- Property tests use `fc.assert(prop, { numRuns: 100 })` or more, tagged `// Property N: title` and `**Validates: Requirements X.Y**`.
- Every checkpoint must show that the existing 41 properties and the existing suites still pass, with real counts.

## Tasks

- [x] 1. Core geo provider normalization, provenance and routedPath schemas, staleness
  - Owner: `packages/core` only. No I/O.
  - [x] 1.1 Add `geo/provider.ts` and schema extensions
    - Files: `packages/core/src/geo/provider.ts`, `packages/core/src/schemas/index.ts`, `packages/core/src/types/`, `packages/core/src/index.ts` (provider export only)
    - `coordinateToProvider`, `providerToCoordinate`, `normalizePlaceCandidates`, `normalizeRoute`, `MAX_GEOMETRY_POINTS = 500` (even decimation that keeps both endpoints)
    - Add `ProvenanceSchema`, optional `provenance` on anchor and landmark cue, `RoutedPathSchema`, optional `routedPath` on route and snapshot schemas, `Geo*` request and response schemas (autocomplete and route requests carry optional `consented`; responses are unions with `GeoUnavailableResponseSchema`), optional `authorTokenHash` on create-route, optional `routedPath` on publish-version
    - Add `"QUOTA_EXHAUSTED"` to `ApiErrorCodeSchema` (additive; existing codes unchanged) and update any exhaustive switch over `ApiErrorCode` in `apps/api`, `apps/worker` and `apps/web`
    - Make `token` and `shareUrl` optional in `CreateRouteResponseSchema` and add optional `authorTokenHash` (existing clients still receive both, see design section 8)
    - Existing fixtures without the new fields must still validate
    - Add a schema test that the new error code validates and that old route and response fixtures still parse
    - _Requirements: 8.2, 12.3, 12.4, 12.7, 4.3, 4.5_
  - [x] 1.2 Add `geo/routedPath.ts`
    - Files: `packages/core/src/geo/routedPath.ts`, `packages/core/src/index.ts` (routedPath export only)
    - `hashAnchoredCheckpoints` (order-sensitive, skips unanchored points, deterministic and synchronous, pure-JS FNV-1a over coordinates rounded to 6 decimals, no `crypto`) and `isRoutedPathStale`
    - _Requirements: 8.4, 8.5_
  - [x] 1.3 Write property test for coordinate conversion
    - File: `packages/core/src/geo/provider.property.test.ts`
    - **Property 42: Coordinate conversion round-trip, no axis swap**
    - Generators use valid lat -90..90 and lng -180..180, including lat != lng
    - **Validates: Requirements 12.3, 16.3**
  - [x] 1.4 Write property test for normalization
    - File: `packages/core/src/geo/normalize.property.test.ts`
    - **Property 43: Provider normalization never invents points or distances**
    - Generate raw provider-shaped responses, including more than 500 points. Also assert malformed input returns `[]` or `null` without throwing
    - **Validates: Requirements 4.3, 4.5, 8.7**
  - [x] 1.5 Write property test for staleness
    - File: `packages/core/src/geo/routedPath.property.test.ts`
    - **Property 45: Routed-path staleness detection**
    - **Validates: Requirements 8.4, 8.5**

- [x] 2. Migration 5 and Geo_Proxy handlers with quota, cache, rate limit and Worker wiring
  - Owner: `apps/api` geo files and `apps/worker` wiring.
  - [x] 2.1 Add migration 5
    - Files: `apps/api/src/db/migrations.ts`, D1 mirror migration under `apps/worker` (follow the existing path used for migrations 1 to 4)
    - Create `geo_usage`, `geo_usage_ip(day, ip_hash, count, PK day+ip_hash)`, `geo_cache` plus `idx_geo_cache_expires`, and add nullable `idempotency_keys.author_token_hash`. Additive only
    - _Requirements: 15.1_
  - [x] 2.2 Add quota, cache and provider client services
    - Files: `apps/api/src/services/geo/quota.ts`, `geoCache.ts`, `geoapifyClient.ts`
    - `reserveIfBelowCap` as a single atomic `INSERT ... SELECT ... WHERE (sum + cost <= cap) ON CONFLICT DO UPDATE` (the cap check must cover the first insert of each endpoint row, see design section 5), `CREDIT_COST`, `GEO_DAILY_CAP` default 2500
    - Per-IP sub-cap `GEO_DAILY_CAP_PER_IP` default 300, keyed by the existing hashed IP (never the raw IP). Order: conditional per-IP increment, then global conditional increment, refund the per-IP row if the global one rejects. Returns `{ ok, scope: 'global' | 'ip' }`
    - Cache TTL at most 24 h, successful provider responses only, never read or write for `consented: true` or for reverse lookups of a map-pin point (skip, no rounding). Never log or persist user or device query coordinates
    - Client: hardcoded host and three paths, 5 s timeout, one retry on network error or 5xx, injectable `fetchImpl`, no query text or coordinates in logs. The key travels in the request URL, so never log, throw or return the URL; errors carry only endpoint name and status
    - _Requirements: 12.5, 12.7, 12.11, 13.2, 13.3, 14.1, 14.2, 14.3_
  - [x] 2.3 Add handlers and wire Express and Worker
    - Files: `apps/api/src/handlers/geo.ts`, `apps/api/src/routes/geo.ts`, `apps/api/src/app.ts`, `apps/api/src/middleware/rateLimitConfig.ts`, `apps/worker/src/app.ts`
    - `handleGeoStatus`, `handleGeoAutocomplete`, `handleGeoReverse`, `handleGeoRoute`. Pipeline: validate, cache, quota, provider, normalize, validate response
    - New `geo` limiter (default 30 per minute per IP). Missing key returns the unavailable state for geo endpoints only. No route listing endpoint
    - Quota exhaustion on a cache miss returns HTTP 429 with envelope code `QUOTA_EXHAUSTED` (never 200, never `RATE_LIMITED`). Cache hits still return 200 without spending quota. `GET /api/geo/status` reports `{ available: false, reason: 'QUOTA_EXHAUSTED' }` as 200. Response validation uses the union schemas
    - A per-IP sub-cap rejection also returns 429 `QUOTA_EXHAUSTED`, with a message that it is this device's daily limit. Pass the existing `ipHash` into the quota call. Reverse lookups bypass the cache
    - Express and Worker error mapping must emit the new code with status 429
    - _Requirements: 12.4, 12.6, 12.7, 12.8, 12.9, 12.16, 13.5, 15.2, 15.3_
  - [x] 2.4 Write property test for the quota counter under concurrency
    - File: `apps/api/src/services/geo/quota.property.test.ts`
    - **Property 44: Neither the global cap nor the per-IP cap is exceeded under concurrency**
    - Generate mixed endpoints and several `ip_hash` values; assert the global total and each IP total stay within their caps, and a global rejection leaves the per-IP count unchanged
    - **Validates: Requirements 12.7, 11.8**
  - [x] 2.5 Write property test for position-bound queries never cached
    - File: `apps/api/src/handlers/geo.cache.property.test.ts`
    - **Property 49: Position-bound queries are never cached**
    - Covers `consented: true` requests and all reverse lookups; asserts no query coordinate appears in a cache key or log line
    - Uses an injected `fetchImpl`. The real key is never used in tests
    - **Validates: Requirements 12.11, 13.3, 14.1**
  - [x]* 2.6 Write unit and integration tests for geo handlers and Worker wiring
    - Files: `apps/api/src/handlers/geo.test.ts`, `apps/api/src/routes/geo.test.ts`, `apps/worker/test/geo.test.ts`
    - NO_KEY (200), quota exhausted (429 `QUOTA_EXHAUSTED`, and a cache hit at exhaustion still 200), per-IP daily sub-cap (429 `QUOTA_EXHAUSTED` with the "this device's daily limit" message, other IPs unaffected, env override of `GEO_DAILY_CAP_PER_IP`, raw IP never stored), per-IP rate limit (429 `RATE_LIMITED`, a different code), timeout plus one retry, 422 on lat/lon/text limits, cache hit does not spend quota, non-geo endpoints unchanged without a key, no key in logs or error bodies
    - _Requirements: 12.4, 12.5, 12.6, 12.9, 14.1, 15.3_

- [x] 3. Author-secret publish recovery (server and web)
  - [x] 3.1 Server: accept and recover `authorTokenHash`
    - Files: `apps/api/src/handlers/routes.ts`, `apps/api/src/db/idempotency.ts`
    - Store the hash with the idempotency row and as the AUTHOR `token_hash` (the Author_Secret is the author token; no author token is minted when a hash is sent). Compute `requestHash` without `authorTokenHash`. Same key and same hash returns 200 with `routeId`, `version` and the echoed hash (no `token`, no `shareUrl`). Same key and different hash returns 403 with the non-revealing message. No hash keeps today's behavior exactly: server-minted `token`, `shareUrl`, and 409 on replay. Concurrent same-key requests create exactly one version. Never store or log plaintext
    - Add a regression test that a no-hash client sees byte-identical responses to the pre-change handler
    - _Requirements: 11.2, 11.3, 11.4, 11.7, 11.8, 11.9, 15.2_
  - [x] 3.2 Web: generate, persist and verify the Author_Secret
    - Files: `apps/web/src/store/authorCredentials.ts`, the publish flow and Publish_Queue modules under `apps/web/src/flows/` and `apps/web/src/store/` (publish only)
    - 256-bit secret, persisted to IndexedDB before the request, only the hash is sent, success is reported only if the local SHA-256 matches the confirmed hash. Storage failure means no publish attempt
    - Backward compatibility: if the response carries a server `token` and no hash echo (older server), store that token as the author credential and continue; if it carries neither, report "not accessible"
    - _Requirements: 11.1, 11.5, 11.6_
  - [x] 3.3 Write property test for author-secret replay
    - File: `apps/api/src/handlers/authorSecret.property.test.ts`
    - **Property 48: Author-secret replay recovery**
    - Include a `Promise.all` concurrent replay case and a check that no stored column holds the plaintext
    - **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5**

- [x] 4. Server gate for STALE_ROUTED_PATH and the unresolved / ai-extracted clarification check
  - [x] 4.1 Extend create and publish handlers
    - File: `apps/api/src/handlers/routes.ts` (after 3.1)
    - Recompute `hashAnchoredCheckpoints` from submitted anchors. Mismatch returns 422 `VALIDATION_ERROR` on field `routedPath` with code `STALE_ROUTED_PATH`, and no version is created
    - Anchors with provenance `unresolved` or `ai-extracted` require a matching clarification record, otherwise the existing unresolved-question block applies. Runs for Geo_Drafts too
    - _Requirements: 8.6, 12.1, 12.2, 15.3_
  - [x] 4.2 Discard AI-supplied coordinates
    - File: `apps/api/src/services/ai/aiConvert.ts`
    - Any coordinate in AI output is dropped and the item is recorded as `unresolved`
    - _Requirements: 6.7_
  - [x] 4.3 Write property test for the stale routed path gate
    - File: `apps/api/src/routes/staleRoutedPath.property.test.ts`
    - **Property 46: Server rejects a stale routed path on publish**
    - **Validates: Requirements 8.4, 8.6, 12.1**
  - [x]* 4.4 Write unit tests for the gate
    - Server validates `routedPath` shape, point cap and staleness only; no signing (design Known limitation)
    - File: `apps/api/src/routes/geoGate.test.ts`
    - Valid routedPath accepted, old routes without routedPath unchanged, unresolved anchor without clarification blocked, AI coordinate discarded
    - _Requirements: 6.7, 8.2, 12.1, 12.2_

- [x] 5. Steering and .env.example updates (cross-document items for user review)
  - [x] 5.1 Update product vision and architecture steering
    - Files: `.kiro/steering/product-vision.md`, `.kiro/steering/architecture.md`
    - Allow provider geocoding, routing and tiles when labelled with Provenance and Attribution. Keep verbatim the bans on fabricated geography, silent ambiguity resolution and AI-supplied coordinates. Add Workflows A, B, C and the Demo_Journey. Add the new core files, tables, migration 5 and `/api/geo/*` wiring
    - Add `QUOTA_EXHAUSTED` (429) to the error code list in `architecture.md`
    - Flag these edits to the user for review in the final report
    - _Requirements: 17.1, 17.2, 17.4_
  - [x] 5.2 Update security steering and `.env.example`
    - Files: `.kiro/steering/security.md`, `.env.example`
    - Document `GEOAPIFY_API_KEY` as backend-only, the `check:secrets` failure rule, the author-secret flow (never store or log plaintext), and no raw coordinate in cache keys. Add `GEOAPIFY_API_KEY=` (empty placeholder) and `GEO_DAILY_CAP=2500`. Do not touch `.env.local`
    - _Requirements: 12.10, 12.17, 17.3_

- [x] 6. Web: map-first home, action panel, SearchBox, location consent, shared-route panel
  - [x] 6.1 Geo client and debounce
    - Files: `apps/web/src/api/geoClient.ts`, `apps/web/src/geo/searchDebounce.ts`
    - Wrappers for `/api/geo/*` with typed soft-failure states. Debounce 250 ms, minimum 3 characters. Never send device coordinates unless consented, and set `consented: true` whenever a request carries a device position
    - Map HTTP 429 by body `code`: `QUOTA_EXHAUSTED` becomes the typed `quota-exhausted` state ("Search and routing are unavailable today", cached results, map pin and manual coordinate entry, dashed connectors labelled "not roads"), with no auto-retry. `RATE_LIMITED` becomes the generic try-again-shortly state. Never treat them as the same state
    - Traveler coordinates never appear in report bodies, URLs, logs or analytics
    - Add a unit test for both 429 codes
    - _Requirements: 3.1, 3.8, 12.8, 13.1, 13.4_
  - [x] 6.2 HomeMap component
    - File: `apps/web/src/components/HomeMap.tsx`
    - MapLibre via the existing lazy loader. WebGL or tile failure shows a text message. Attribution for OpenFreeMap and Geoapify. No tile caching in the service worker
    - _Requirements: 1.1, 1.6, 9.2, 12.15_
  - [x] 6.3 SearchBox component
    - File: `apps/web/src/components/SearchBox.tsx`
    - Bias toward the consented position, otherwise the Home_Map centre. Optional country filter control sends `countrycode`. Label plus place type list, no auto-select even for one result, explicit "Confirm place" after the map centres on the candidate. Distinct no-results and error states, typed text kept, offline disabled state
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 9.4_
  - [x] 6.4 LocationConsent and SharedRoutePanel
    - Files: `apps/web/src/components/LocationConsent.tsx`, `apps/web/src/components/SharedRoutePanel.tsx`
    - Consent prompt names each provider, single fix per action, 15 s timeout, accuracy over 100 m needs confirmation, denial keeps search, map pin and manual coordinate entry (validated lat -90..90, lng -180..180). Paste link plus recent routes, malformed link message without echoing the token, existing non-revealing message for expired, revoked or unknown
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 7.1, 7.2, 7.3, 7.4_
  - [x] 6.5 HomePage with the six-action panel
    - File: `apps/web/src/pages/HomePage.tsx` (or the existing home module)
    - Six actions, progressive disclosure, 44 px targets, no horizontal scroll from 320 to 1440 px, empty lists state a reason and a working action, status shown by icon or label as well as color
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.7, 12.14_
  - [x] 6.6 Write property test and unit tests for SearchBox selection
    - Files: `apps/web/src/components/SearchBox.property.test.tsx`, `SearchBox.test.tsx`
    - **Property 47: No automatic selection, including a single candidate**
    - Unit: debounce at 250 ms, under 3 characters sends nothing, no-results versus error
    - **Validates: Requirements 3.4, 6.3, 6.4**

- [x] 7. Web: RoutePlanner and "Turn into a GhostRoute" (Workflow A)
  - [x] 7.1 Pure Geo_Draft conversion
    - File: `apps/web/src/flows/PlanRoute/toGeoDraft.ts`
    - One checkpoint per provider maneuver in order, anchor provenance `provider`, provider text labelled as provider text, `landmarkCues` empty, `routedPath.computedFor` set via `hashAnchoredCheckpoints`
    - _Requirements: 5.1, 5.2, 5.3, 5.6_
  - [x] 7.2 Write property test for draft conversion
    - File: `apps/web/src/flows/PlanRoute/toGeoDraft.property.test.ts`
    - **Property 51: Geo-draft conversion invents neither provenance nor cues**
    - **Validates: Requirements 5.2, 5.3, 5.6**
  - [x] 7.3 RoutePlanner and PlanRoute screens
    - Files: `apps/web/src/components/RoutePlanner.tsx`, `apps/web/src/flows/PlanRoute/`
    - Origin and destination by search, consented GPS, map pin or manual coordinates, Walking and Driving, distance, duration, mode, Attribution. Provider distance labelled provider-calculated, Haversine labelled "straight-line, not walking distance". No route shows "no route found" and draws nothing. "Turn into a GhostRoute" hands the draft to `draftStore` and opens the Route_Editor
    - On `quota-exhausted` the planner shows the unavailable message and offers map pin and manual coordinates with "not roads" connectors
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 5.4, 5.5, 8.1, 12.8_
  - [x]* 7.4 Write unit tests for RoutePlanner
    - File: `apps/web/src/components/RoutePlanner.test.tsx`
    - Modes only after two confirmed places, no-route state, empty cue blocks publication in the gate panel
    - _Requirements: 4.2, 4.6, 5.5_

- [x] 8. Web: Workflow B place lookup in the create and review flow
  - [x] 8.1 Extend ClarificationQuestionCard
    - File: `apps/web/src/components/ClarificationQuestionCard.tsx`
    - Candidate list plus an "unmapped" choice. Only an explicit selection resolves
    - _Requirements: 6.4, 6.5_
  - [x] 8.2 GeoContext panel and per-landmark "Find on map"
    - Files: `apps/web/src/flows/GeoContext/`, the review-step hook point in the existing create flow
    - Optional area context by search or pin. One candidate becomes a proposal needing explicit accept. Several candidates create a blocking Clarification Question. No accepted candidate stays `unresolved` with an "unverified" label. Consented GPS or pin confirmation sets `user-confirmed`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 8.1_
  - [x]* 8.3 Write unit tests for the lookup flow
    - File: `apps/web/src/flows/GeoContext/GeoContext.test.tsx`
    - _Requirements: 6.3, 6.4, 6.5, 6.6_

- [x] 9. Routed-path rendering, stale badge and recalculate in the maps
  - [x] 9.1 GeographicMap routed-path line
    - File: `apps/web/src/components/maps/GeographicMap.tsx`
    - Solid line with legend "Route path from Geoapify, saved by the route author" (same label in the traveler UI) only when a valid, non-stale `routedPath` exists. Every other case shows dashed connectors labelled "not roads" through one code branch
    - _Requirements: 8.3, 8.5, 8.7, 8.8_
  - [x] 9.2 Route_Editor stale detection and recalculate
    - Files: Route_Editor module under `apps/web/src/flows/`, `apps/web/src/store/draftStore.ts` (staleness fields only)
    - Mark stale on any anchor or order change, offer recalculation, clear geometry on failure, publish with a recalculated `routedPath` or none
    - _Requirements: 8.4, 8.5, 8.6, 8.7_
  - [x] 9.3 Persist and parse `routedPath` in saved snapshots
    - File: `apps/web/src/idb/routes.ts`
    - Stored with the snapshot and parsed with the core schema. Corrupted geometry is dropped and falls back to connectors. Write failure shows a storage error and never reports "saved"
    - _Requirements: 9.1, 9.5, 8.8_
  - [x]* 9.4 Write unit tests for map and editor behavior
    - Files: `apps/web/src/components/maps/GeographicMap.test.tsx`, Route_Editor stale test
    - _Requirements: 8.3, 8.4, 8.7, 8.8, 9.1_

- [x] 10. Demo journey
  - [x] 10.1 DemoJourney and sandbox store
    - Files: `apps/web/src/idb/demoStore.ts`, `apps/web/src/components/DemoJourney.tsx`, bundled synthetic fixture
    - "Synthetic demo" label, confirmation, one clarification, uncertainty plus recovery, report shown as "Demo: not sent". In-memory only, imports none of `idb/routes.ts`, `journeys.ts`, `pendingReports.ts`. "Start a real route" button required before navigating
    - _Requirements: 10.1, 10.2, 10.3, 10.5_
  - [x] 10.2 Write property test for no network writes
    - File: `apps/web/src/components/DemoJourney.property.test.tsx`
    - **Property 50: Demo journey performs no network writes**
    - Spy on `fetch` and the real IndexedDB stores across generated action sequences
    - **Validates: Requirements 10.3, 10.4**

- [x] 11. Router wiring, attribution and secrets check
  - [ ] 11.1 Wire routes and deep links
    - File: `apps/web/src/App.tsx`
    - `/`, `/plan`, `/demo`, `/create`, `/route/:id` as top-level routes that survive direct load, refresh and back. Expired or revoked saved route blocks start and resume with the existing message
    - _Requirements: 12.12, 12.13_
  - [x] 11.2 Extend attribution and `check:secrets`
    - Files: `apps/web/src/components/maps/MapAttribution.tsx`, the existing `check:secrets` script
    - "Powered by Geoapify" beside OpenStreetMap credit. The script fails the build if the string `GEOAPIFY_API_KEY` or the key pattern appears in `apps/web/dist`. Never print the matched value
    - _Requirements: 12.10, 12.15_
  - [x]* 11.3 Write tests for routing and the secrets script
    - Files: `apps/web/src/App.routes.test.tsx`, script test next to `check:secrets`
    - _Requirements: 12.10, 12.12_

- [ ] 12. Checkpoint A - feature complete, commit and push
  - Run `npx tsc --noEmit` in `packages/core`, `apps/api`, `apps/web`, and `vitest --run` in `packages/core`, `apps/api`, `apps/web`, `apps/worker`. Confirm Properties 42 to 51 and the existing 41 properties and suites still pass, with real counts. Run `npm run check:secrets` after building the web app.
  - Commit with specific file paths (no `git add -A`) and push to the private repository. Ask the user if questions arise.

- [ ] 13. Playwright end-to-end with mocked provider
  - [x] 13.1 Mock helper and fixtures
    - Files: `tests/e2e/helpers/geoMock.ts`, `tests/fixtures/geo/` (synthetic provider responses)
    - `page.route` mocks for `/api/geo/*` and tile hosts. No real key, no real person names
    - _Requirements: 16.4_
  - [ ] 13.2 Specs for Workflows A and B and publish
    - Files: `tests/e2e/geo-plan-publish.spec.ts`, `tests/e2e/geo-landmark-lookup.spec.ts`
    - Home, search, confirm, route, convert, edit, publish, open in a second context. Landmark lookup with one candidate, several candidates, unmapped. Quota state (mock returns 429 `QUOTA_EXHAUSTED`, UI shows "Search and routing are unavailable today", and a separate 429 `RATE_LIMITED` shows the generic message) and no-key state
    - _Requirements: 3.4, 4.3, 5.4, 6.3, 6.4, 8.8, 12.8, 16.4_
  - [ ] 13.3 Specs for demo, offline, deep link and 320 px
    - Files: `tests/e2e/geo-demo.spec.ts`, `tests/e2e/geo-offline-320.spec.ts`
    - Demo with no write requests, save then offline navigation with the service worker active, report then sync then corrected version, 320 px with no horizontal scroll, direct-load and refresh of each route
    - _Requirements: 1.5, 9.3, 10.4, 12.12, 16.4_

- [ ] 14. Deployment: Worker secret use, remote migrations, Worker and Vercel
  - [ ] 14.1 Remote migrations and Worker deploy
    - Files: `apps/worker/wrangler.toml` (only if bindings need it)
    - The Worker already has `GEOAPIFY_API_KEY` as a secret. Do not run `wrangler secret put`, and do not read, `cat`, echo or print `.env.local` or the value. Confirm it exists by name only (`wrangler secret list` shows names, not values; if the output includes anything beyond names, do not paste it into the report). If the name is missing, stop and ask the user to set it
    - Set `GEO_DAILY_CAP` as a plain `[vars]` entry in `wrangler.toml` (not a secret). Apply D1 migration 5 with `--remote`. Deploy the Worker. Smoke `GET /api/geo/status` and check it reports `available: true`
    - Redact any command output before it enters a report or log
    - _Requirements: 12.17, 15.1, 16.8_
  - [ ] 14.2 Vercel deploy
    - Set `VITE_API_URL` to the deployed Worker only. Build, run `npm run check:secrets`, deploy, confirm the CSP and CORS origin match the deployed web origin
    - _Requirements: 12.10, 16.8_

- [ ] 15. Live geo smoke and Playwright MCP production verification (release blocked until all pass)
  - [x] 15.1 Write `geo-smoke.mjs`
    - File: `apps/worker/scripts/geo-smoke.mjs`
    - One autocomplete ("Ikeja City Mall, Lagos") and one two-point route through the deployed Worker. Prints counts and status only, never the key, URLs with keys, or raw coordinates. Not run in CI
    - _Requirements: 16.9_
  - [ ] 15.2 Run the live smoke
    - Run `geo-smoke.mjs` against the deployed Worker. The script sends no key: the Worker uses its own `GEOAPIFY_API_KEY` secret, and the script never reads or prints it. Record real status codes and counts. A 429 `QUOTA_EXHAUSTED` or any failure blocks release
    - _Requirements: 16.9_
  - [ ] 15.3 Playwright MCP verification of the 12 steps on production
    - Steps: fresh visitor sees map; search a real Nigerian location; select and confirm; see a genuine routed path; turn it into an editable journey; add an informal landmark without an invented location; publish and open in a separate browser; navigate offline after saving; report, sync and correct; traveler receives the corrected version; use the app when APIs and GPS fail; a beginner completes the demo
    - Record pass or fail per step with evidence. Release is blocked until all 12 pass: if any step fails or cannot run, stop, record it as failed or not run, fix and re-run the failed step, and do not start 16.2 or 17. No claim of physical field testing
    - _Requirements: 16.5, 16.6_

- [ ] 16. Documentation
  - [ ] 16.1 Write README, ARCHITECTURE, KIRO-USAGE, DEVPOST, DEMO-SCRIPT
    - Files: `README.md`, `docs/ARCHITECTURE.md`, `docs/submission/KIRO-USAGE.md`, `docs/submission/DEVPOST.md`, `docs/submission/DEMO-SCRIPT.md`
    - Describe geo-discovery, Geoapify and OpenFreeMap attribution, the three workflows and the demo. No field-testing claims
    - _Requirements: 16.6, 16.8_
  - [ ] 16.2 Write RELEASE-CHECKLIST and TEST-REPORT
    - Precondition: 15.2 passed and all 12 steps of 15.3 passed. Otherwise write the report with the failures and mark the release blocked
    - Files: `docs/submission/RELEASE-CHECKLIST.md`, `docs/submission/TEST-REPORT.md`
    - Real counts from the Checkpoint A run, the live smoke and the 12 production steps. Anything not run is stated as not run
    - _Requirements: 16.1, 16.5, 16.6, 16.7_

- [ ] 17. Final checkpoint - verify, commit and push
  - Do not release (no release commit or push) unless 15.2 and all 12 steps of 15.3 passed. If not, report the blocked release and stop.
  - Re-run typecheck and `vitest --run` for all four packages, Playwright e2e, and `npm run check:secrets`. Confirm Properties 42 to 51 and the existing 41 properties and suites pass, with real counts. Run `npm audit` and report the result.
  - Commit with specific file paths and push to the private repository. Report the steering changes from task 5 for user review. Ask the user if questions arise.

## Notes

- Property tests (Properties 42 to 51) are not marked optional because Requirements 16.2 and 16.3 make them mandatory. Unit tests are marked `*`.
- Resolved: quota exhaustion is HTTP 429 with code `QUOTA_EXHAUSTED` (Requirement 12.7), added to the core error enum in task 1.1 and handled distinctly from `RATE_LIMITED` in the web client (task 6.1, Requirement 12.8).
- Resolved: the button label is "Turn into a GhostRoute" everywhere, including Requirement 5.1.
- Task 8.3: extend the Property 47 generator in task 6.6 to the landmark proposal list so Requirements 6.3 and 6.4 are exercised there too.
- `GEOAPIFY_API_KEY` is never printed, logged, committed or copied into docs or test output.
- Steering changes in task 5 are cross-document items awaiting user review (Requirement 17.4).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "5.1", "5.2", "10.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4", "2.1", "2.2", "6.1", "6.2", "6.4", "8.1", "9.3", "10.2", "11.2"] },
    { "id": 2, "tasks": ["1.5", "2.3", "3.1", "3.2", "4.2", "6.3", "7.1", "9.1"] },
    { "id": 3, "tasks": ["2.4", "2.5", "2.6", "3.3", "4.1", "6.5", "6.6", "7.2", "7.3", "8.2", "9.2"] },
    { "id": 4, "tasks": ["4.3", "4.4", "7.4", "8.3", "9.4", "11.1"] },
    { "id": 5, "tasks": ["11.3"] },
    { "id": 6, "tasks": ["12"] },
    { "id": 7, "tasks": ["13.1", "15.1"] },
    { "id": 8, "tasks": ["13.2", "13.3"] },
    { "id": 9, "tasks": ["14.1", "16.1"] },
    { "id": 10, "tasks": ["14.2", "15.2"] },
    { "id": 11, "tasks": ["15.3"] },
    { "id": 12, "tasks": ["16.2"] },
    { "id": 13, "tasks": ["17"] }
  ]
}
```
