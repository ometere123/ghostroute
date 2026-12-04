# Design Document

## Overview

geo-discovery adds provider-backed search, routing and a map-first homepage on top of the completed
`ghostroute` spec. Nothing in `ghostroute` is modified: all additions are optional fields on existing
schemas, new tables, and new endpoints. The Worker_API (and Express, for dev/tests) is the only
component that talks to Geoapify; the key never reaches `apps/web`.

Three workflows converge on the existing Route Draft / Route_Editor / Validation Gate / Adventure_Map
pipeline:

- **Workflow A** — plan a route on the map, calculate a `Routed_Path`, convert it to a Geo_Draft.
- **Workflow B** — write directions, optionally attach a geographic context, look up each landmark.
- **Workflow C** — open a shared route (existing retrieval flow, reached from the new homepage).

A fourth, local-only path (**Demo_Journey**) lets a visitor try the app with zero network writes.

## Architecture

### Component placement (existing layout, additive files only)

```
packages/core/src/
  geo/
    index.ts            (existing: haversine, proximity, gpsAssist — unchanged)
    provider.ts          NEW  coordinate conversion, response normalization (pure)
    routedPath.ts         NEW  staleness hash, Stale_Geometry check (pure)
  schemas/index.ts        EXTENDED  optional fields + new request/response schemas

apps/api/src/
  handlers/geo.ts          NEW  framework-agnostic Geo_Proxy handlers
  services/geo/
    geoapifyClient.ts       NEW  fetch wrapper, allow-listed hosts, timeout+1 retry
    quota.ts                NEW  Quota_Counter (mirrors ledger.ts pattern)
    geoCache.ts              NEW  geo_cache read/write
  db/migrations.ts          EXTENDED  migration 5 (geo_usage, geo_usage_ip, geo_cache)
  routes/geo.ts              NEW  Express wiring (rate limit → validate → handler)

apps/worker/src/
  app.ts                    EXTENDED  /api/geo/* routes using the same handlers

apps/web/src/
  api/geoClient.ts           NEW  fetch wrappers for /api/geo/*
  geo/
    geolocationService.ts    (existing, unchanged)
    searchDebounce.ts          NEW  250 ms / 3-char debounce helper
  components/
    HomeMap.tsx                 NEW  MapLibre + WebGL/offline fallback
    SearchBox.tsx                NEW
    RoutePlanner.tsx             NEW
    DemoJourney.tsx               NEW
    maps/GeographicMap.tsx      EXTENDED  routed-path line + stale badge
  flows/
    PlanRoute/                   NEW  Workflow A screens
    GeoContext/                   NEW  Workflow B landmark-lookup panel
  store/
    authorCredentials.ts        EXTENDED  authorSecret alongside authorToken
  idb/
    demoStore.ts                 NEW  in-memory/sandboxed, never touches savedRoutes
App.tsx / router                EXTENDED  /plan, /demo routes
```

### Data flow — Workflow A (plan → publish)

```
SearchBox ──autocomplete──▶ /api/geo/autocomplete ──▶ geoapifyClient ──▶ Geoapify
   │  (explicit "Confirm place")
   ▼
RoutePlanner ──route──▶ /api/geo/route ──▶ geoapifyClient ──▶ Geoapify
   │  (normalize via packages/core geo/provider.ts)
   ▼
"Turn into a GhostRoute" ──▶ draftStore (Geo_Draft: checkpoints w/ provider anchors, empty cues)
   ▼
existing Route_Editor → Validation Gate → publish (handlers/routes.ts, extended body)
```

The Geo_Proxy never calls the compiler or publish handlers; it only returns provider data for the
web layer to turn into a draft. All publish-time validation (clarification questions, landmark cue
presence, staleness) happens in the existing publish handler, extended per this design.

## Components and Interfaces

### 1. `packages/core/src/geo/provider.ts` (pure, no I/O)

Single conversion function used on both sides of the provider boundary (Requirement 12.3):

```typescript
export interface Coordinate { lat: number; lng: number; }
export type ProviderCoordinate = readonly [lon: number, lat: number];

/** The only place GhostRoute converts between {lat,lng} and provider [lon,lat]. */
export function coordinateToProvider(c: Coordinate): ProviderCoordinate {
  return [c.lng, c.lat];
}
export function providerToCoordinate(p: ProviderCoordinate): Coordinate {
  const [lon, lat] = p;
  return { lat, lng: lon };
}

export interface PlaceCandidate {
  label: string;
  placeType: string;
  coordinate: Coordinate;
}

export interface NormalizedRoute {
  distanceM: number;
  durationS: number;
  /** Capped and simplified; see MAX_GEOMETRY_POINTS below. */
  geometry: Coordinate[];
  legs: Array<{
    steps: Array<{ instruction: string; provenance: 'provider' }>;
  }>;
}

export const MAX_GEOMETRY_POINTS = 500;

/** Normalizes a raw Geoapify autocomplete/places feature collection. Never invents a candidate. */
export function normalizePlaceCandidates(raw: unknown): PlaceCandidate[];

/** Normalizes a raw Geoapify routing response. Every point and distance comes from `raw`; nothing
 *  is invented. Geometry longer than MAX_GEOMETRY_POINTS is decimated evenly, never truncated from
 *  one end, so start and end anchors are always kept. */
export function normalizeRoute(raw: unknown, mode: 'walk' | 'drive'): NormalizedRoute | null;
```

`normalizePlaceCandidates` and `normalizeRoute` are defensive parsers: unexpected shapes return `[]`
/ `null` rather than throwing, so a provider schema drift degrades to "no results" instead of a 500.

### 2. `packages/core/src/geo/routedPath.ts` (pure, no I/O)

```typescript
export interface AnchoredPoint { lat: number; lng: number; }

/** Hash of the ordered, anchored checkpoint coordinates. Order and value both matter: reordering
 *  or editing any anchor changes the hash. Checkpoints without an anchor are skipped — they do not
 *  participate in staleness, since Workflow A always anchors every checkpoint it creates. */
export function hashAnchoredCheckpoints(points: readonly AnchoredPoint[]): string;

/** True when the stored computedFor hash no longer matches the current checkpoints. */
export function isRoutedPathStale(computedFor: string, currentPoints: readonly AnchoredPoint[]): boolean {
  return computedFor !== hashAnchoredCheckpoints(currentPoints);
}
```

`hashAnchoredCheckpoints` uses a non-cryptographic, deterministic, synchronous hash (FNV-1a 64-bit
over a canonical string of `lat,lng` pairs rounded to 6 decimals, in checkpoint order). It is pure
JavaScript with no `crypto` dependency, because Web Crypto is asynchronous and core stays
synchronous. Staleness detection is not a security control, so a cryptographic hash is not needed.
The web client and the server run the same function, so the values always match.

### 3. `packages/core/src/schemas/index.ts` — additive extensions

```typescript
// Existing schemas keep their current shape; every field below is optional so old data validates.
export const ProvenanceSchema = z.enum(['provider', 'user-confirmed', 'ai-extracted', 'unresolved']);

export const GeographicAnchorSchema = GeographicAnchorSchema.extend({
  provenance: ProvenanceSchema.optional(),
});
export const LandmarkCueSchema = LandmarkCueSchema.extend({
  provenance: ProvenanceSchema.optional(),
});

export const RoutedPathSchema = z.object({
  mode: z.enum(['walk', 'drive']),
  distanceM: z.number().nonnegative(),
  durationS: z.number().nonnegative(),
  geometry: z.array(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }))
    .min(2).max(MAX_GEOMETRY_POINTS),
  /** Hash of the anchored checkpoint coordinates+order this geometry was computed for. */
  computedFor: z.string().min(1).max(128),
  provider: z.literal('geoapify'),
  attribution: z.string().min(1).max(200),
  computedAt: IsoDateTimeSchema,
});

// RouteSchema / RouteSnapshotSchema gain an optional field; existing rows without it stay valid.
export const RouteSchema = RouteSchema.extend({ routedPath: RoutedPathSchema.optional() });

// --- Geo_Proxy request/response schemas --------------------------------------------------------
// Status is a local read, not a provider call, so it reports quota exhaustion as a 200 state.
export const GeoStatusResponseSchema = z.object({ available: z.boolean(), reason: z.enum(['NO_KEY', 'QUOTA_EXHAUSTED']).optional() });
// Returned (HTTP 200) by autocomplete, reverse and route when GEOAPIFY_API_KEY is missing.
export const GeoUnavailableResponseSchema = z.object({ available: z.literal(false), reason: z.literal('NO_KEY') });

export const GeoAutocompleteRequestSchema = z.object({
  text: z.string().min(3).max(200),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  countrycode: z.string().regex(/^[a-z]{2}$/).optional(),
  /** True when lat/lon is a consented device position; the request is then never cached. */
  consented: z.boolean().optional(),
});
export const GeoAutocompleteResponseSchema = z.union([
  z.object({
    candidates: z.array(z.object({ label: z.string(), placeType: z.string(), lat: z.number(), lng: z.number() })).max(20),
    attribution: z.string(),
  }),
  GeoUnavailableResponseSchema,
]);

export const GeoReverseRequestSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  /** Present only for a consented device-position lookup; excludes the result from caching. */
  consented: z.boolean().optional(),
});
export const GeoReverseResponseSchema = z.union([
  z.object({
    candidate: z.object({ label: z.string(), placeType: z.string(), lat: z.number(), lng: z.number() }).nullable(),
    attribution: z.string(),
  }),
  GeoUnavailableResponseSchema,
]);

export const GeoRouteRequestSchema = z.object({
  mode: z.enum(['walk', 'drive']),
  waypoints: z.array(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })).min(2).max(10),
  /** True when any waypoint is a consented device position; the request is then never cached. */
  consented: z.boolean().optional(),
});
export const GeoRouteResponseSchema = z.union([
  z.object({ route: RoutedPathSchema.omit({ computedFor: true }).nullable() }),
  GeoUnavailableResponseSchema,
]);

// --- Author-secret publish extension -------------------------------------------------------------
// Quota exhaustion is an error envelope, not a response body: HTTP 429 with code QUOTA_EXHAUSTED.
// ApiErrorCodeSchema gains "QUOTA_EXHAUSTED" (additive; existing codes unchanged).
export const CreateRouteRequestSchema = CreateRouteRequestSchema.extend({
  authorTokenHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});
// Wire-compatible for existing clients: they never send authorTokenHash, so they always receive
// `token` and `shareUrl` exactly as today. Both become optional in the schema only so that a
// hash-bound client (which never receives an author plaintext) and a replay can omit them.
export const CreateRouteResponseSchema = CreateRouteResponseSchema.extend({
  token: CapabilityTokenStringSchema.optional(),
  shareUrl: z.string().url().optional(),
  /** Echo of the stored hash; present only when the request carried authorTokenHash. */
  authorTokenHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});
export const PublishVersionRequestSchema = PublishVersionRequestSchema.extend({
  routedPath: RoutedPathSchema.optional(),
});
```

`computedFor` is omitted from `GeoRouteResponseSchema` because the hash depends on the *checkpoint*
anchors chosen in the editor, not the raw waypoints of the planning call; the web layer computes it
with `hashAnchoredCheckpoints` once the Geo_Draft checkpoints exist, before it is ever sent back to
the server on publish.

### 4. `apps/api/src/handlers/geo.ts` (framework-agnostic, mirrors `handlers/compile.ts`)

```typescript
export interface GeoDeps {
  db: Database;
  env: Record<string, string | undefined>; // GEOAPIFY_API_KEY
  fetchImpl?: typeof fetch; // injectable for tests
  now: Date;
  ipHash?: string | null;
}

export async function handleGeoStatus(deps: GeoDeps): Promise<HandlerResult>;
export async function handleGeoAutocomplete(body: unknown, deps: GeoDeps): Promise<HandlerResult>;
export async function handleGeoReverse(body: unknown, deps: GeoDeps): Promise<HandlerResult>;
export async function handleGeoRoute(body: unknown, deps: GeoDeps): Promise<HandlerResult>;
```

Pipeline inside each handler (same shape as `handleCompile`):

1. Zod-validate the body (422 on failure, field errors, no echoed coordinates/text beyond what Zod
   reports as the offending value's type).
2. If `GEOAPIFY_API_KEY` is absent → `{ available: false, reason: 'NO_KEY' }` shaped response
   (200, not an error — Requirement 12.9 keeps non-geo behavior unaffected and this is a steady
   state, not a failure).
3. Build the cache key (hash of endpoint + normalized params; any request with `consented: true`
   and every reverse lookup skips the cache entirely per Requirement 13.3/14 — see "Caching" below).
4. Cache hit → return normalized cached response, no quota increment. Cached responses are still
   served when the quota is exhausted (Requirement 12.8).
5. Cache miss → `quota.ts` `reserveIfBelowCap(day, endpoint, creditCost, ipHash)`. Global or per-IP cap exhausted →
   **HTTP 429 with error envelope code `QUOTA_EXHAUSTED`** (Requirement 12.7). This is distinct
   from the per-IP limiter's 429 `RATE_LIMITED`; clients tell them apart by the body `code`, never
   by status alone.
6. `geoapifyClient` calls the fixed host (`https://api.geoapify.com/v1/...`) with an allow-listed
   path, the server's key as a query param, a 5 s timeout, and at most 1 retry on network error or
   5xx (not on 4xx, which is caller error). The key is part of the request URL, so the client never
   logs, throws or returns the URL; errors carry only the endpoint name and status code.
7. Normalize via `packages/core/src/geo/provider.ts`. Cache the normalized response (only queries that
   are not position-bound). Return.

`geoapifyClient.ts` hardcodes the three paths used (`/v1/geocode/autocomplete`,
`/v1/geocode/reverse`, `/v1/routing`) as string literals; no part of the request path or host is
built from user input (Requirement 12.5).

### 5. `apps/api/src/services/geo/quota.ts` — Quota_Counter

Same atomicity pattern as `ledger.ts`'s `reserve`: one `INSERT ... SELECT ... WHERE` statement so
concurrent requests can't both observe "below cap" (Requirement 16's concurrency expectations,
Property 44).

```typescript
export interface QuotaOptions { dailyCreditCap: number; }
export interface QuotaDeps { db: Database; }

/** Per-endpoint Geoapify credit cost (Geocoding/Autocomplete/Reverse: 1 credit; Routing: 1 credit
 *  per leg, capped at waypoints.length - 1 since every call here has 2-10 waypoints). */
export const CREDIT_COST: Record<'autocomplete' | 'reverse' | 'route', (waypoints?: number) => number> = {
  autocomplete: () => 1,
  reverse: () => 1,
  route: (waypoints = 2) => Math.max(1, waypoints - 1),
};

export async function reserveIfBelowCap(
  deps: QuotaDeps, options: QuotaOptions, day: string, endpoint: string, cost: number,
): Promise<boolean>; // true = reserved, false = cap would be exceeded; row is only inserted on true
```

Per-IP sub-cap (default `GEO_DAILY_CAP_PER_IP` = **300** credits/day, env-configurable): a second counter table `geo_usage_ip(day, ip_hash, count)` in migration 5, keyed by the existing hashed IP (never the raw IP; a missing hash uses one fixed `unknown` bucket). `reserveIfBelowCap` takes `ipHash` and runs: (1) a conditional increment on `geo_usage_ip` using the same `INSERT ... SELECT ... WHERE count + cost <= ipCap ON CONFLICT DO UPDATE` form, where `changes === 0` means the device limit is hit; (2) the global statement below; (3) if the global statement rejects, a refund `UPDATE geo_usage_ip SET count = count - ?`. A refund only lowers the counter, so neither cap is ever exceeded. The result is `{ ok: true } | { ok: false, scope: 'global' | 'ip' }`. Both scopes map to HTTP 429 `QUOTA_EXHAUSTED`; the `ip` scope message says it is this device's daily limit ("You have reached this device's daily limit for search and routing. Try again tomorrow."). `GET /api/geo/status` stays global-only.

Per-device sub-cap (default `GEO_DAILY_CAP_PER_DEVICE` = **150** credits/day): table `geo_usage_device(day, device_hash, count)` in migration 5, keyed by the SHA-256 of the client-provided `X-GhostRoute-Device` id (random per install; a client hint, not an identity). It is used in addition to the IP cap, never instead of it. A missing or malformed id (not 16 to 128 chars of `[A-Za-z0-9_-]`) uses the fixed `unknown` bucket, still bounded by the IP and global caps. Final order: device, then IP, then global, each an atomic conditional increment, refunding earlier counters if a later one rejects. `reserveIfBelowCap(db, options, { day, endpoint, cost, ipHash, deviceHash })` returns `{ ok: true } | { ok: false, scope: 'device' | 'ip' | 'global' }`. All scopes map to 429 `QUOTA_EXHAUSTED`; the device and IP scopes use the "this device's daily limit" message. This supersedes the two-counter order above.

SQL shape for the global counter (table `geo_usage(day, endpoint, count)`). The cap check lives in the
`SELECT ... WHERE`, so it applies to both the first insert of a `(day, endpoint)` row and later
updates. A check placed only in `DO UPDATE ... WHERE` would skip the first insert per endpoint and
let it exceed the cap.

```sql
INSERT INTO geo_usage (day, endpoint, count)
SELECT ?1, ?2, ?3
WHERE (SELECT COALESCE(SUM(count), 0) FROM geo_usage WHERE day = ?1) + ?3 <= ?4
ON CONFLICT(day, endpoint) DO UPDATE SET count = count + excluded.count;
```

better-sqlite3 and D1 both support this upsert form (the `WHERE` on the `SELECT` avoids SQLite's
parsing ambiguity), applied atomically by the same serialized-writer guarantee `ledger.ts` already
relies on. `meta.changes === 0` means the cap would have been exceeded, so no row was written and
no credit was spent. The cap is the sum across all endpoints for the day.

`GEO_DAILY_CAP` defaults to **2500 credits/day**, below Geoapify's free-tier 3,000 credits/day
([Geoapify pricing](https://geoapify.com/pricing-details/); confirmed at 3,000 credits/day by
[Geoapify's own geocoding docs](https://apidocs.geoapify.com/docs/geocoding) and by
[apis.io's Geoapify plan summary](https://apis.io/plans/geoapify/geoapify-plans-pricing/)), leaving
headroom for the live-verification script and any clock-skew between the app's UTC day boundary and
Geoapify's own reset.

### 6. `apps/api/src/services/geo/geoCache.ts` — `geo_cache`

```sql
-- migration 5
CREATE TABLE geo_usage (
  day      TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  count    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, endpoint)
);

CREATE TABLE geo_usage_ip (
  day     TEXT NOT NULL,
  ip_hash TEXT NOT NULL,     -- existing hashed IP, never the raw IP
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, ip_hash)
);

CREATE TABLE geo_usage_device (
  day         TEXT NOT NULL,
  device_hash TEXT NOT NULL,  -- sha256 of X-GhostRoute-Device, or 'unknown'
  count       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, device_hash)
);

CREATE TABLE geo_cache (
  key           TEXT PRIMARY KEY,   -- sha256(endpoint + normalized params)
  expires_at    TEXT NOT NULL,
  response_json TEXT NOT NULL
);
CREATE INDEX idx_geo_cache_expires ON geo_cache (expires_at);
```

Caching decision (Requirement 13.3 offers "round to 2 decimals or skip caching" — this design
**skips caching entirely for any request carrying `consented: true`**: a reverse-geocode of the
traveler's live device position, an autocomplete biased by it, or a route whose waypoint is it). Rationale: rounding a device fix to ~1.1 km still ties a
cache row to a real person's whereabouts over time; skipping caching for consented lookups is
simpler to audit and costs at most 1 extra credit per consented use, which is rare compared to
autocomplete traffic. Reverse lookups of a map-pin query point are also **never cached** (skip chosen over rounding to 3 decimals), so a user-chosen point is never a cache key. The Worker never logs or persists user or device query coordinates (Requirement 12.11). A `geo_cache` row holds a one-way SHA-256 key and Geoapify-returned content only, kept at most 24 h (Requirement 14). Other queries (typed search text, map-centre bias, a confirmed Selected_Place used as a routing waypoint) cache normally with TTL ≤ 24 h (`putCached`/`getCached` mirror `ai_cache`'s
`ON CONFLICT DO UPDATE` pattern).

### 7. Express and Worker wiring

`apps/api/src/routes/geo.ts` (Express) and the `/api/geo/*` block added to `apps/worker/src/app.ts`
both call the same three handlers, following the exact pipeline every other endpoint uses: general
IP rate limit → a new `geo` named limiter (stricter, reusing the `LimiterName` pattern in
`rateLimitConfig.ts`) → Zod validate → handler → send. `GET /api/geo/status` is unauthenticated and
unlimited beyond the general limiter (it's a cheap local read, no provider call). No endpoint here
needs a capability token — Geo_Proxy calls are not route-scoped.

```typescript
// rateLimitConfig.ts addition
export interface RateLimitConfig {
  // ...existing fields
  geo: number; // default 30/min — stricter than `general`, looser than `tokenBearing`
}
export const limiterNames = [...existing, 'geo'] as const;
```

### 8. Author-secret publish recovery

Extends `apps/api/src/handlers/routes.ts` `handleCreateRoute` (and the idempotency-keyed replay
path it already has for `POST /api/routes`):

- Request may include `authorTokenHash` (hex SHA-256, 64 chars). The Author_Secret is itself the
  AUTHOR capability token: 32 random bytes, base64url, 43 characters. On create, the server stores
  `authorTokenHash` as the AUTHOR row's `token_hash` and mints no author token. The hash is the
  same SHA-256 hex that `hashToken` produces, so later author requests presenting the secret
  authorize through the existing path.
- On first request with a given `Idempotency-Key`: store `authorTokenHash` alongside the existing
  idempotency row (new nullable column on `idempotency_keys`, additive migration).
- The existing `requestHash` is computed over the body **without** `authorTokenHash`, so a replay
  with a different hash reaches the hash comparison (403) instead of the existing
  different-body 422.
- On replay with the **same** key and the **same** hash: return 200 with `routeId`, `version` and
  the echoed `authorTokenHash` (not 409 — Requirement 11.2). `token` and `shareUrl` are omitted,
  because plaintext tokens are never stored. A client that needs a fresh share link rotates the
  RECIPIENT token with its Author_Secret. The server never saw the plaintext, so this is not a
  bearer-token check, only idempotent-replay recognition.
- On replay with the **same** key and a **different** hash: 403, the existing non-revealing
  `FORBIDDEN_MESSAGE`.
- Concurrency: the existing idempotency table's unique `(scope, key)` constraint already guarantees
  exactly one row is created per key under concurrent requests (Requirement 11.8); this design adds
  no new concurrency primitive, it reuses that guarantee.
- Clients that omit `authorTokenHash` get exactly today's behavior (Requirements 11.7, 11.9): a
  server-minted `AUTHOR` Capability Token in `token`, a `shareUrl`, and HTTP 409 on a same-key
  replay. No existing response field changes meaning.
- A new web client that talks to an older server, or receives a response with `token` and no
  `authorTokenHash` echo, falls back to the server-minted `token`: it stores that token as its
  author credential and does not report the Author_Secret as accepted. A new client that receives
  neither the echo nor a `token` reports the publish as not accessible (Requirement 11.6).

Web side (`apps/web/src/store/authorCredentials.ts`, extended): before calling `publishRoute`, the
publish flow and publish queue generate a 256-bit `Author_Secret` (same `crypto.randomBytes(32)`
base64url pattern used for capability tokens — see security steering), persist
`{ routeId: idempotencyKey-scoped draft id, authorSecret, authorTokenHash: sha256(authorSecret) }`
to `authorCredentials` **before** sending the request, send only the hash, and after a response
claiming success, re-derive the hash from the stored secret and compare it to the hash the server
echoes back as confirmed — only then is the publish reported as successful to the user (Requirement
11.5–11.6). If IndexedDB write of the secret fails, the publish is not attempted (same storage-
failure pattern as Requirement 9.5).

## Data Models

```typescript
// Extends existing RouteVersion payload (packages/core/src/types — inferred from schemas above)
interface RoutedPath {
  mode: 'walk' | 'drive';
  distanceM: number;
  durationS: number;
  geometry: Coordinate[];
  computedFor: string;         // hash of anchored checkpoint coords + order
  provider: 'geoapify';
  attribution: string;
  computedAt: string;          // ISO 8601
}

type Provenance = 'provider' | 'user-confirmed' | 'ai-extracted' | 'unresolved';
// GeographicAnchor.provenance?: Provenance
// LandmarkCue.provenance?: Provenance
```

### SQLite / D1 — migration 5 (additive only, mirrors Workstream conventions)

| Table | Columns | Purpose |
|---|---|---|
| `geo_usage` | `day`, `endpoint`, `count` (PK `day, endpoint`) | Quota_Counter (global cap) |
| `geo_usage_ip` | `day`, `ip_hash`, `count` (PK `day, ip_hash`) | per-IP daily sub-cap |
| `geo_cache` | `key` (PK), `expires_at`, `response_json` | provider response cache |
| `idempotency_keys` (altered) | + `author_token_hash TEXT NULL` | author-secret replay recognition |

SQLite cannot add a column with a `UNIQUE`/`CHECK` constraint cheaply mid-table but a plain nullable
`TEXT` column is a normal `ALTER TABLE ... ADD COLUMN`, consistent with "additive migrations only"
(Requirement 15.1).

## Server Publish Gate — routedPath validation

**Known limitation:** `routedPath` is client-submitted and is not signed. The server validates its shape, the geometry point cap and staleness against the submitted anchors, but it cannot prove the geometry came from Geoapify. The traveler UI and map legend therefore say "Route path from Geoapify, saved by the route author" instead of implying server verification.

On `POST /api/routes` and `POST /api/routes/:routeId/versions`, when the request body includes
`routedPath`:

1. Recompute `hashAnchoredCheckpoints` from the submitted `checkpoints[].anchor` in order.
2. If it does not equal `routedPath.computedFor` → **422 `STALE_ROUTED_PATH`** (reject, not strip —
   silently dropping a mismatched geometry could let an author believe a stale path was saved when
   it wasn't; rejecting forces the client to recalculate or omit it, matching Requirement 8.6's
   "recalculated or no Routed_Path" framing applied strictly at the boundary).
3. Any checkpoint anchor with `provenance: 'unresolved'` or `'ai-extracted'` must have a matching
   open-or-resolved `clarificationQuestions` entry referencing it; otherwise the existing unresolved-
   question publish block applies (Requirement 12.2 — reuses the existing clarification-question
   gate, no new gate primitive).

This runs inside the same `handlePublishRoute` / `handleCreateRoute` functions Express and the
Worker already share, so both runtimes get it for free (Requirement 15.3).

## Web Layer

- **HomePage** (`App.tsx` route `/`): `HomeMap` (MapLibre, lazy-loaded exactly like the existing
  `components/maps/loadMapLibre.ts`/`webgl.ts` pattern) behind a WebGL/offline capability check; on
  failure, falls back to the existing illustrated hero + a link into the Demo_Journey, per
  Requirement 1.6. An action panel renders the six primary actions as large (44×44 px minimum)
  buttons using palette tokens (`tangerine` primary, `oceanBlue` for "Open a shared route" as an
  info-style link action).
- **SearchBox**: debounces at 250 ms, requires 3+ chars before calling `geoClient.autocomplete`,
  renders a list with label + place type, never auto-selects (covers the single-result case
  explicitly — Requirement 3.4), and only becomes a `Selected_Place` after an explicit "Confirm
  place" button press that also centers `HomeMap` on the candidate first.
- **RoutePlanner**: origin/destination each settable via SearchBox, consented GPS (reusing
  `geolocationService.ts`), or a map-pin mode on `HomeMap`; mode toggle Walk/Drive; "Calculate
  route" calls `geoClient.route`; result rendered with distance/duration/mode and
  `MapAttribution`-style credit text; "Turn into a GhostRoute" builds the Geo_Draft (provider
  anchors, empty cues) and hands off to `draftStore`, which opens the existing Route_Editor.
- **GeoContext / landmark lookup (Workflow B)**: after compiling written directions, an optional
  area-context picker (SearchBox or map pin) enables a per-extracted-landmark "Find on map" action
  that calls `geoClient.autocomplete` scoped near the context; exactly one candidate → proposal
  requiring explicit accept; more than one → a `ClarificationQuestion` (existing component,
  extended with an "unmapped" choice) blocking publication until resolved; "Confirm with GPS/pin"
  sets `provenance: 'user-confirmed'`.
- **GeographicMap** (extended): when `route.routedPath` exists and is not stale, draws a solid
  styled polyline with the legend "Route path from Geoapify, saved by the route author" (the traveler UI uses the same label); dashed `Schematic_Connectors` labelled
  "not roads" are used whenever no valid `routedPath` exists for *any* reason (missing, stale,
  recalculation failed, corrupted) — Requirement 8.8's single fallback path, one code branch, no
  per-cause special casing.
- **DemoJourney**: `/demo` route. Loads a synthetic fixture route (same shape as
  `tests/fixtures/`, bundled into the web app) into an in-memory sandbox store
  (`idb/demoStore.ts`, a plain in-memory object, not a real IndexedDB connection — "sandboxed" is
  satisfied by never importing `idb/routes.ts`/`journeys.ts`/`pendingReports.ts`). Every action
  (confirm, clarification answer, report submission) is held in memory only; reports show
  "Demo: not sent". No `fetch` call is made anywhere in this flow. On completion/exit, a "Start a
  real route" button is required before navigating away (no auto-redirect).
- **Routing**: `/plan`, `/demo`, `/create`, `/route/:id` are registered as top-level react-router
  routes so direct load, refresh and back/forward all resolve (Requirement 12.12); this uses the
  same router already wired in `App.tsx`.

## Offline Behavior

- `routedPath` travels with the route snapshot through the existing `idb/routes.ts` `savedRoutes`
  save path — no new store needed, since it's just an additional optional field serialized with
  the rest of the snapshot.
- Service worker: no change to precaching; Geoapify and MapLibre tile requests are never added to
  any Workbox route, so tiles are never cached by the service worker (Requirement 9.2, boundary 7).
- `HomeMap`, `SearchBox`, `RoutePlanner` and the landmark lookup all check `navigator.onLine` (same
  pattern as `OfflineIndicator.tsx`) and render a disabled/offline state rather than attempting a
  call (Requirement 9.4).
- Adventure_Map navigation reads only from IndexedDB today and continues to do so; nothing in this
  spec adds a network dependency to the navigation read path.

## CSP and Attribution

No CSP change: Geoapify is called only from the Worker/Express server side, never from the browser,
so `connect-src`/`default-src 'self'` in `apps/api/src/middleware/securityPolicy.ts` is unaffected.
MapLibre/OpenFreeMap tile and style requests already have their own allow-listed `connect-src`
entries from the existing map work; this spec adds no new client-side origin.

`MapAttribution.tsx` (existing component) is reused/extended to also render "Powered by Geoapify"
next to OpenStreetMap credit wherever search results or a routed path are shown, satisfying
Geoapify's and OSM's attribution requirements and Requirement 12.15.

## Error Handling

Follows the existing envelope (`{ error: { code, message, fields? } }`). One additive code is
introduced: `QUOTA_EXHAUSTED` (HTTP 429), added to the core `ApiErrorCodeSchema` in task 1.1.
Geo_Proxy "soft" failure states (no key, provider returned no results, provider request failed
after 1 retry) are modeled as **200** responses with a typed `available`/`candidates`/`route`
field, because they are expected steady states the web layer must render a UI for. Quota
exhaustion is an error envelope with its own code so that it is never confused with the per-IP
`RATE_LIMITED` response. Only request validation uses 422, and only the `STALE_ROUTED_PATH`
publish-time check uses 422 under the existing `VALIDATION_ERROR` code family.

Web client rule (`apps/web/src/api/geoClient.ts`): a 429 whose body `code` is `QUOTA_EXHAUSTED`
maps to the typed `quota-exhausted` state ("Search and routing are unavailable today", cached
results, map pin and manual coordinate entry, dashed connectors labelled "not roads"). A 429 with
`RATE_LIMITED` maps to the generic "too many requests, try again shortly" state. The client reads
the body `code`, never only the status, and does not auto-retry `QUOTA_EXHAUSTED`.

| Condition | Response |
|---|---|
| Malformed Geo_Proxy params | 422 `VALIDATION_ERROR` with field errors |
| Missing `GEOAPIFY_API_KEY` | 200 `{ available: false, reason: 'NO_KEY' }` |
| Quota exhausted (provider call needed) | 429 `QUOTA_EXHAUSTED` (cache hits still return 200) |
| Quota exhausted, `GET /api/geo/status` | 200 `{ available: false, reason: 'QUOTA_EXHAUSTED' }` |
| Provider timeout/5xx after 1 retry | 200 `{ candidates: [] }` / `{ route: null }` |
| Provider 4xx (bad request to Geoapify) | 200 empty result; logged without query text/coords |
| Per-IP rate limit exceeded | 429 `RATE_LIMITED` (existing envelope) |
| Author-secret replay, same key and hash | 200 `{ routeId, version, authorTokenHash }` (hash-bound clients only) |
| Stale `routedPath` on publish | 422 `VALIDATION_ERROR`, field `routedPath`, code `STALE_ROUTED_PATH` |
| Author-secret hash mismatch on replay | 403 `FORBIDDEN` (existing non-revealing message) |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 42: Coordinate conversion round-trip, no axis swap

For any valid `{lat, lng}` Coordinate, `providerToCoordinate(coordinateToProvider(c))` equals `c`,
and for any valid `[lon, lat]` Provider_Coordinate, `coordinateToProvider(providerToCoordinate(p))`
equals `p`. For any Coordinate with `lat !== lng`, the converted Provider_Coordinate's first element
equals the original `lng`, never the original `lat`.

**Validates: Requirements 12.3, 16.3**

### Property 43: Provider normalization never invents points or distances

For any raw Geoapify routing response, every point in `normalizeRoute(raw, mode).geometry` is
present (as a provider-coordinate, converted) in the raw response's geometry, and `distanceM` /
`durationS` equal values taken directly from the raw response, never derived or estimated by
GhostRoute code.

**Validates: Requirements 4.3, 4.5, 8.7**

### Property 44: Neither the global cap nor the per-IP cap is exceeded under concurrency

For any sequence of concurrent `reserveIfBelowCap` calls for the same day, across any mix of
endpoints and IP hashes, including the first call for each endpoint and each IP hash, the credits
reserved (net of refunds) never exceed `dailyCreditCap` in total, and never exceed
`dailyCreditCapPerIp` for any single `ip_hash`, regardless of how many calls race. A call rejected
for either cap surfaces as HTTP 429 `QUOTA_EXHAUSTED`; a per-IP rejection carries the "this
device's daily limit" message. A call rejected by the global cap leaves the per-IP counter unchanged.

**Validates: Requirements 12.7, 11.8**

### Property 45: Routed-path staleness detection

For any ordered list of anchored checkpoint coordinates and any `routedPath` computed from their
hash, changing any single anchor's `lat`/`lng` or changing the order of the checkpoints makes
`isRoutedPathStale` return true; leaving every anchor and the order unchanged makes it return false.

**Validates: Requirements 8.4, 8.5**

### Property 46: Server rejects a stale routed path on publish

For any publish request whose `routedPath.computedFor` does not match the hash of its own submitted
checkpoint anchors, the server responds 422 `STALE_ROUTED_PATH` and does not create a Route Version.

**Validates: Requirements 8.4, 8.6, 12.1**

### Property 47: No automatic selection, including a single candidate

For any list of Place_Candidates returned to SearchBox or the landmark lookup — including a list of
exactly one — the UI selection state remains unselected until an explicit confirm action fires; no
candidate is ever marked selected as a side effect of rendering the list.

**Validates: Requirements 3.4, 6.3, 6.4**

### Property 48: Author-secret replay recovery

For any Idempotency-Key and Author_Secret, publishing once and replaying with the same key and the
SHA-256 hash of the same secret returns the same `routeId` both times and the client's locally
re-derived hash matches the hash the server confirms; replaying with the same key and a different
secret's hash returns 403; the server's stored row never contains the secret's plaintext.

**Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5**

### Property 49: Position-bound queries are never cached

For any Geo_Proxy autocomplete, reverse or route request marked `consented: true`, and for any
reverse lookup of a map-pin query point, no `geo_cache` row is written or read for that request,
regardless of how many times an identical query repeats. No user or device query coordinate appears
in any `geo_cache` key or log line.

**Validates: Requirements 12.11, 13.3, 14.1**

### Property 50: Demo journey performs no network writes

For any sequence of Demo_Journey actions (confirm, clarification answer, uncertainty/recovery,
report submission), no `fetch` call to `/api/*` occurs and no write reaches the real `savedRoutes`,
`journeyProgress` or `pendingReports` IndexedDB stores.

**Validates: Requirements 10.3, 10.4**

### Property 51: Geo-draft conversion invents neither provenance nor cues

For any Routed_Path turned into a Geo_Draft by Workflow A, every resulting checkpoint's anchor has
`provenance: 'provider'` and every resulting checkpoint's `landmarkCues` array is empty; no
checkpoint in the draft has a non-empty landmark cue the author did not write.

**Validates: Requirements 5.2, 5.3, 5.6**

## Testing Strategy

| Layer | Tool | Scope |
|---|---|---|
| `packages/core/src/geo/provider.ts`, `routedPath.ts` | Vitest + fast-check | Properties 42, 43, 45, 51 — pure, no mocks needed |
| `apps/api/src/handlers/geo.ts`, `services/geo/*` | Vitest + supertest, in-memory SQLite, **mocked `fetch`** for Geoapify | Properties 44, 46, 49; unit tests for NO_KEY/QUOTA_EXHAUSTED/timeout-retry paths |
| `apps/api` publish handlers (author-secret) | Vitest + supertest | Property 48; concurrency test with `Promise.all` replays |
| `apps/web` SearchBox, RoutePlanner, DemoJourney | Vitest + fast-check (selection-state property), React Testing Library for examples | Property 47, 50 |
| `apps/worker` | Vitest against `createWorkerApp`, mocked D1 (existing pattern in `apps/worker/test`) | Mirrors API-level geo tests for the Worker wiring |
| End-to-end | Playwright, `page.route` mocks for Geoapify tile/API hosts | Critical flows: map-first home → search → confirm → route → convert → edit → publish; demo journey; offline after save; 320 px viewport |
| Live verification | `apps/worker/scripts/geo-smoke.mjs` | One real Geoapify call (e.g. "Ikeja City Mall, Lagos" autocomplete), counted against `GEO_DAILY_CAP`, run manually/pre-release, never in CI |
| Production verification | Playwright MCP | The 12 acceptance steps in Requirement 16.5, gating release |

Mocked-`fetch` unit/integration tests use a `fetchImpl` injected into `GeoDeps`, following the same
dependency-injection shape `handleCompile` already uses for the OpenAI client, so no new mocking
convention is introduced.

## Steering Updates Required (cross-document items for user review)

1. **`.kiro/steering/product-vision.md`**: replace "It has no geocoding, GPS routing or turn-by-turn
   from map data" with language allowing Geoapify-backed search/routing/tiles when every result
   carries Provenance and Attribution, while keeping the fabricated-geography and silent-ambiguity-
   resolution prohibitions verbatim. Add geo-discovery's workflows (A/B/C) and the Demo_Journey to
   "What GhostRoute is".
2. **`.kiro/steering/security.md`**: document `GEOAPIFY_API_KEY` as backend/Worker-secret-only (same
   tier as `OPENAI_API_KEY`), the `check:secrets` build-fail requirement, the author-secret
   (`authorTokenHash`) flow and its "never store or log plaintext" rule, and the no-raw-coordinate-
   in-cache-key rule.
3. **`.kiro/steering/architecture.md`**: add `packages/core/src/geo/provider.ts` and `routedPath.ts`,
   the `geo_usage`/`geo_cache` tables and migration 5, the new `QUOTA_EXHAUSTED` (429) error code in
   the error envelope list, and the `apps/api/src/handlers/geo.ts` /
   `apps/worker` `/api/geo/*` wiring to the monorepo layout table.
4. **`.env.example`**: add `GEOAPIFY_API_KEY=` (secret, empty placeholder) and `GEO_DAILY_CAP=2500`
   alongside the existing `OPENAI_API_KEY` block, with the same "Worker secret / local .env.local"
   comment pattern already used there.

These four changes are flagged for explicit user review per Requirement 17.4 and are not applied
by this design document itself.
