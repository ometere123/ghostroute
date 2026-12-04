# Design Document

## Overview

GhostRoute is a monorepo Progressive Web Application. The `packages/core` library provides the compilation engine, graph validator, navigation state machine, and all shared Zod schemas and TypeScript types. `apps/api` is an Express server that owns persistence (SQLite via better-sqlite3) and capability-token authorization. `apps/web` is a React + Vite PWA that owns the authoring UI, navigation UI, offline storage (IndexedDB via idb), and service worker integration via Workbox.

The key architectural principle is a strict layering contract: `packages/core` has no I/O dependencies, `apps/api` imports from core but never from web, and `apps/web` imports from core but never from api. All shared Zod schemas live in core; derived TypeScript types are inferred with `z.infer<>` so a single schema change propagates to both apps automatically.

---

## Architecture

### Monorepo Layout

```
ghostroute/
  apps/
    web/                      # React + Vite + Workbox PWA
      src/
        components/           # Design system components
        flows/                # Route creation, navigation, management flows
        hooks/                # Custom React hooks
        idb/                  # IndexedDB access layer (idb wrapper)
        service-worker/       # Workbox service worker config
        store/                # Client state (Zustand or React context)
      public/
        icons/                # 192px and 512px PWA icons
        manifest.webmanifest
    api/
      src/
        db/                   # SQLite database layer (better-sqlite3)
        routes/               # Express route handlers
        middleware/           # Validation, auth, rate-limit middleware
        services/             # Business logic (token service, report service, version service)
  packages/
    core/
      src/
        compiler/             # Tokenizer, extractor, ambiguity detector, draft builder
        graph/                # Graph validator (cycle, orphan, dead-end detection)
        state-machine/        # Navigation state machine
        schemas/              # Zod schemas (source of truth)
        types/                # z.infer<> type aliases
        utils/                # Pure utility functions
  tests/
    fixtures/                 # Synthetic route fixtures for tests
    e2e/                      # Playwright end-to-end tests
  .kiro/
    specs/ghostroute/
    steering/
    hooks/
  docs/
    submission/
```

### Data Flow

```
Author types text
  → POST /api/compile
    → core/compiler (pure: tokenize → extract → detect ambiguities → build draft)
    → returns RouteDraft
  → web: displays draft with inline Clarification Questions
  → Author resolves all questions
  → web: Validation Gate passes
  → POST /api/routes (create) or POST /api/routes/:id/versions (revise)
    → api: persists Route + RouteVersion + returns CapabilityToken (once)
  → Author copies share URL

Traveler opens share URL
  → GET /api/routes/:shareToken
    → api: validates token → returns RouteSnapshot
  → web: stores snapshot in IndexedDB (savedRoutes)
  → Traveler starts Journey (IndexedDB: journeyProgress)
  → Navigation Engine: reads from IndexedDB, advances checkpoint index on confirm
  → Traveler submits Report
    → online: POST /api/routes/:routeId/reports
    → offline: written to IndexedDB pendingReports → sync on reconnect
```

---

## Components and Interfaces

### packages/core

#### Compiler Module

```typescript
// packages/core/src/compiler/index.ts

export interface CompilerInput {
  text: string;
}

export interface CompilerOutput {
  draft: RouteDraft;
}

// Main entry point — pure function, no I/O
export function compile(input: CompilerInput): CompilerOutput;
```

Internal pipeline:

```
tokenize(text)
  → TokenStream

extractLandmarks(tokens)
  → CandidateLandmark[]    // each has confidence: "High" | "Medium" | "Low"

buildCheckpointCandidates(tokens, landmarks)
  → CheckpointCandidate[]

detectAmbiguities(candidates)
  → Ambiguity[]            // types: LowConfidence, DuplicateDescription, Gap, Contradiction

generateClarificationQuestions(ambiguities)
  → ClarificationQuestion[]

assembleDraft(candidates, landmarks, questions)
  → RouteDraft
```

#### Graph Validator

```typescript
// packages/core/src/graph/index.ts

export interface ValidationResult {
  valid: boolean;
  errors: GraphError[];
}

export type GraphError =
  | { type: "CYCLE"; checkpointIds: string[] }
  | { type: "ORPHAN"; checkpointId: string }
  | { type: "DEAD_END"; checkpointId: string };

export function validateGraph(checkpoints: Checkpoint[]): ValidationResult;
```

#### Navigation State Machine

States and transitions:

```
IDLE
  → start()           → ACTIVE

ACTIVE (at checkpoint i)
  → confirm()         → CHECKPOINT_CONFIRMED
  → reportUncertain() → UNCERTAIN

CHECKPOINT_CONFIRMED (at checkpoint i)
  → [i < last]  advance()    → ACTIVE (at checkpoint i+1)
  → [i = last]  advance()    → COMPLETE

UNCERTAIN (at checkpoint i)
  → confirm()         → CHECKPOINT_CONFIRMED
  → back()            → ACTIVE

COMPLETE (terminal)
```

```typescript
// packages/core/src/state-machine/index.ts

export type NavigationStatus =
  | "IDLE"
  | "ACTIVE"
  | "CHECKPOINT_CONFIRMED"
  | "UNCERTAIN"
  | "COMPLETE";

export interface NavigationState {
  status: NavigationStatus;
  currentCheckpointIndex: number;
  totalCheckpoints: number;
  recoveryEvents: RecoveryEvent[];
}

export function transition(
  state: NavigationState,
  action: NavigationAction
): NavigationState;
```

The state machine is a pure function: given a state and an action it returns the next state without side effects. Persistence to IndexedDB and display rendering are handled by the web layer.

#### Shared Zod Schemas (source of truth)

```typescript
// packages/core/src/schemas/index.ts

export const LandmarkCueSchema = z.object({
  id: z.string().uuid(),
  description: z.string().min(1),
});

export const CheckpointSchema = z.object({
  id: z.string().uuid(),
  instruction: z.string().min(1),
  landmarkCues: z.array(LandmarkCueSchema).min(1),
  recoveryInstructions: z.string().optional(),
});

export const RouteSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  checkpoints: z.array(CheckpointSchema).min(2),
  version: z.number().int().positive(),
  status: z.enum(["DRAFT", "PUBLISHED", "REVOKED"]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const RouteDraftSchema = z.object({
  checkpoints: z.array(z.object({ /* CheckpointCandidate fields */ })),
  landmarks: z.array(CandidateLandmarkSchema),
  clarificationQuestions: z.array(ClarificationQuestionSchema),
});

export const ClarificationQuestionSchema = z.object({
  id: z.string().uuid(),
  text: z.string().min(1),
  targetType: z.enum(["CHECKPOINT", "LANDMARK"]),
  targetId: z.string().uuid(),
  status: z.enum(["UNRESOLVED", "RESOLVED"]),
  answer: z.string().optional(),
  proposedAnswers: z.array(z.string()).optional(),
});

export const ReportSchema = z.object({
  id: z.string().uuid(),
  routeId: z.string().uuid(),
  routeVersion: z.number().int().positive(),
  checkpointIndex: z.number().int().min(0),
  type: z.enum(["MISSING_LANDMARK", "CHANGED_LANDMARK", "BLOCKED_PATH"]),
  note: z.string().optional(),
  status: z.enum(["OPEN", "SUPERSEDED", "RESOLVED"]),
  occurrenceCount: z.number().int().min(1),
  createdAt: z.string().datetime(),
});

export const JourneySchema = z.object({
  id: z.string().uuid(),
  routeId: z.string().uuid(),
  routeVersion: z.number().int().positive(),
  currentCheckpointIndex: z.number().int().min(0),
  status: z.enum(["IN_PROGRESS", "COMPLETED"]),
  recoveryEvents: z.array(RecoveryEventSchema),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const CapabilityTokenResponseSchema = z.object({
  token: z.string(),   // plaintext, returned once
  shareUrl: z.string().url(),
  expiresAt: z.string().datetime().optional(),
});
```

All TypeScript types in the system are derived via `z.infer<typeof XxxSchema>`.

---

### apps/api

#### Database Schema (SQLite)

```sql
-- Routes
CREATE TABLE routes (
  id                TEXT PRIMARY KEY,
  author_token_hash TEXT NOT NULL,
  current_version   INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','REVOKED')),
  pending_reports   INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

-- Route versions (immutable after insert)
CREATE TABLE route_versions (
  id             TEXT PRIMARY KEY,
  route_id       TEXT NOT NULL REFERENCES routes(id),
  version_number INTEGER NOT NULL,
  payload        TEXT NOT NULL,   -- JSON RouteGraph
  status         TEXT NOT NULL CHECK(status IN ('CURRENT','SUPERSEDED')),
  published_at   TEXT NOT NULL,
  UNIQUE(route_id, version_number)
);

-- Capability tokens
CREATE TABLE capability_tokens (
  id              TEXT PRIMARY KEY,
  route_id        TEXT NOT NULL REFERENCES routes(id),
  token_hash      TEXT NOT NULL UNIQUE,
  capability_type TEXT NOT NULL CHECK(capability_type IN ('AUTHOR','RECIPIENT')),
  expires_at      TEXT,
  revoked_at      TEXT,
  created_at      TEXT NOT NULL
);

-- Reports
CREATE TABLE reports (
  id                TEXT PRIMARY KEY,
  route_id          TEXT NOT NULL REFERENCES routes(id),
  route_version     INTEGER NOT NULL,
  checkpoint_index  INTEGER NOT NULL,
  report_type       TEXT NOT NULL CHECK(report_type IN ('MISSING_LANDMARK','CHANGED_LANDMARK','BLOCKED_PATH')),
  note              TEXT,
  status            TEXT NOT NULL CHECK(status IN ('OPEN','SUPERSEDED','RESOLVED')),
  occurrence_count  INTEGER NOT NULL DEFAULT 1,
  reporter_ids      TEXT NOT NULL DEFAULT '[]',  -- JSON array
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
```

**Immutability guarantee**: `route_versions` rows are never updated after insert; only `status` on the parent `routes` row changes. Report deduplication mutates `occurrence_count` and `reporter_ids` but never creates duplicate rows for the same (route_id, route_version, checkpoint_index, report_type) tuple within 48 hours.

#### Express Route Handlers

```
POST   /api/compile
POST   /api/routes
GET    /api/routes/:shareToken
POST   /api/routes/:routeId/reports
GET    /api/routes/:routeId/reports
POST   /api/routes/:routeId/versions
DELETE /api/routes/:routeId
```

Each handler follows the pipeline:

```
1. validateRequest(ZodSchema)      → 422 on failure
2. authorizeCapability(token)      → 403 on failure
3. executeBusinessLogic()
4. validateResponse(ZodSchema)     → 500 + log on failure
5. send()
```

#### Token Service

```typescript
// apps/api/src/services/token.service.ts

import { randomBytes, createHash } from "node:crypto";

export function generateCapabilityToken(): {
  plaintext: string;
  hash: string;
} {
  // 32 bytes = 256-bit, URL-safe base64
  const plaintext = randomBytes(32)
    .toString("base64url"); // Node 16+ built-in
  const hash = createHash("sha256")
    .update(plaintext)
    .digest("hex");
  return { plaintext, hash };
}

export function hashToken(plaintext: string): string {
  return createHash("sha256").update(plaintext).digest("hex");
}

export function buildShareUrl(baseUrl: string, token: string): string {
  const url = new URL("/route", baseUrl);
  url.searchParams.set("token", token);
  return url.toString();
}
```

The database layer stores only `hash`; `plaintext` is returned to the caller exactly once and never stored.

---

### apps/web

#### IndexedDB Stores

Three stores managed via the `idb` wrapper:

| Store | Key | Value |
|---|---|---|
| `savedRoutes` | `routeId` | `{ snapshot: RouteSnapshot, savedAt: string, syncStatus: 'SYNCED'\|'PENDING'\|'OFFLINE' }` |
| `journeyProgress` | `journeyId` | `Journey` (full Zod-typed record) |
| `pendingReports` | `reportId` | `{ report: Report, retryCount: number, lastAttemptAt?: string }` |

```typescript
// apps/web/src/idb/db.ts
import { openDB, IDBPDatabase } from "idb";
import type { RouteSnapshot, Journey, Report } from "@ghostroute/core";

export interface GhostRouteDB {
  savedRoutes: { key: string; value: SavedRoute };
  journeyProgress: { key: string; value: Journey };
  pendingReports: { key: string; value: PendingReport };
}

export async function openGhostRouteDB(): Promise<IDBPDatabase<GhostRouteDB>> {
  return openDB<GhostRouteDB>("ghostroute", 1, {
    upgrade(db) {
      db.createObjectStore("savedRoutes", { keyPath: "snapshot.id" });
      db.createObjectStore("journeyProgress", { keyPath: "id" });
      db.createObjectStore("pendingReports", { keyPath: "report.id" });
    },
  });
}
```

#### Sync Manager

```typescript
// apps/web/src/idb/sync-manager.ts

const MAX_RETRIES = 3;

export async function syncPendingReports(db: GhostRouteDB, api: ApiClient) {
  const pending = await db.getAll("pendingReports");
  for (const item of pending) {
    if (item.retryCount >= MAX_RETRIES) continue; // marked failed
    try {
      await api.submitReport(item.report);
      await db.delete("pendingReports", item.report.id);
    } catch {
      const delay = Math.pow(2, item.retryCount) * 1000; // exponential back-off
      await db.put("pendingReports", {
        ...item,
        retryCount: item.retryCount + 1,
        lastAttemptAt: new Date().toISOString(),
      });
      await sleep(delay);
    }
  }
}
```

#### Service Worker (Workbox)

```typescript
// apps/web/src/service-worker/sw.ts
import { precacheAndRoute, createHandlerBoundToURL } from "workbox-precaching";
import { registerRoute, NavigationRoute } from "workbox-routing";
import { NetworkFirst, CacheFirst } from "workbox-strategies";

// App shell: precache all Vite-emitted assets
precacheAndRoute(self.__WB_MANIFEST);

// SPA fallback: all navigation requests serve index.html from cache
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("/index.html"))
);

// API route data: network-first with 7-day cache fallback
registerRoute(
  ({ url }) => url.pathname.startsWith("/api/routes"),
  new NetworkFirst({ cacheName: "route-data-cache" })
);
```

#### Design System Components

```typescript
// Design tokens
export const tokens = {
  color: {
    leafGreen:   "#80A83E",
    tangerine:   "#FF9635",
    oceanBlue:   "#08C5DF",
    sunshine:    "#FFD83D",
    ghostPurple: "#9061D9",
    coral:       "#FF6B6B",
    warmCream:   "#FFF8E7",
    inkCharcoal: "#263238",
  },
  // spacing, typography, radius — defined in CSS custom properties
} as const;
```

Key components:

| Component | Purpose |
|---|---|
| `GhostCheckpoint` | Animated ghost illustration for uncertain/reported checkpoints |
| `RouteMap` | Interactive schematic with colored nodes representing checkpoint status |
| `IllustratedLandmark` | Playful icon per landmark type (gate, kiosk, tree, etc.) |
| `AdventureCard` | Route card with illustrated header used in saved-routes list |
| `CompassRose` | Decorative navigation element shown during active journey |
| `ValidationGatePanel` | Summary panel listing all blocking issues with inline links |
| `ClarificationQuestionCard` | Inline question with proposed-answer chips and free-text fallback |

#### Route Creation Flow

```
TextInputScreen
  → user enters ≥ 10 chars → Compile button enabled
  → submit → POST /api/compile → RouteDraft

AmbiguityReviewScreen
  → renders ClarificationQuestionCard per question
  → user resolves all → Validation Gate passes → Publish enabled

CheckpointEditorScreen
  → add / reorder / remove checkpoints (min 2 enforced)
  → each checkpoint: instruction (required), landmark cues (min 1), recovery (optional)
  → Preview mode: read-only sequential view

PublishScreen
  → author activates Publish → POST /api/routes
  → server returns CapabilityToken + shareUrl (shown once)
  → Copy/Share action
```

#### Navigation Flow

```
SavedRoutesScreen
  → list: name, version, sync status, journey status
  → "Route Updated" badge when localVersion < serverVersion
  → "Route Revoked" badge when revoked (navigation blocked)
  → while offline: "Last synced: [datetime]" label, navigation unblocked

JourneyScreen (driven by NavigationState from state machine)
  → ACTIVE: shows current checkpoint instruction + landmark cues + progress (i/N)
  → "I'm here" → confirms → CHECKPOINT_CONFIRMED → auto-advance
  → "I can't find it" → UNCERTAIN → shows recovery instructions or fallback message
  → "Report" action (≤ 2 taps)
  → COMPLETE: journey-complete illustration + summary
```

---

## Error Handling

### API Error Contract

All API errors follow a consistent envelope:

```typescript
// packages/core/src/schemas/api.ts

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.array(z.object({
      field: z.string(),
      message: z.string(),
    })).optional(),
  }),
});
```

| Condition | HTTP Status | Code |
|---|---|---|
| Zod request validation failure | 422 | `VALIDATION_ERROR` |
| Invalid / expired / revoked token | 403 | `FORBIDDEN` |
| Route not found | 404 | `NOT_FOUND` |
| Outgoing response schema mismatch | 500 | `INTERNAL_ERROR` |

### Client Error Handling

- Network failures during compilation: show inline retry with the original text preserved.
- IndexedDB write failures: shown as a toast with a "Retry" action; navigation is not blocked.
- Sync queue transmission failures: retried up to 3 times with exponential back-off (1 s, 2 s, 4 s); after 3 failures the item is marked `FAILED` and surfaced in the UI.
- Service worker update available: a non-blocking banner with "Reload to update" appears; the user is never force-refreshed.

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Compile action gating

*For any* direction text string, if its length is less than 10 characters (or is empty), the compile action must be disabled; for any string of length 10 or greater, the compile action must be enabled.

**Validates: Requirements 1.3**

---

### Property 2: Compilation engine liveness

*For any* direction text with at least 10 characters, the compiler must return a Route Draft that contains at least one candidate Landmark or at least one Clarification Question.

**Validates: Requirements 1.4**

---

### Property 3: Landmark confidence completeness

*For any* direction text processed by the compiler, every extracted Landmark in the returned Route Draft must have a confidence level that is exactly one of `High`, `Medium`, or `Low`.

**Validates: Requirements 2.1**

---

### Property 4: Ambiguity coverage

*For any* Route Draft, every detected ambiguity — including low-confidence landmarks, landmarks sharing the same description, instruction gaps, and contradictory consecutive instructions — must have a corresponding Clarification Question in `clarificationQuestions`.

**Validates: Requirements 2.2, 2.3, 2.4, 2.5**

---

### Property 5: Publish gate invariant

*For any* Route Draft state that contains at least one unresolved Clarification Question, one Checkpoint with no instruction, or one Checkpoint with no Landmark Cue, the publish action must be disabled and the validation summary must list each blocking issue category.

**Validates: Requirements 3.4, 5.1, 5.2, 5.3**

---

### Property 6: Free-text answer length gate

*For any* Clarification Question, a free-text answer string with fewer than 3 characters must not resolve the question; a string with 3 or more characters must transition the question to `RESOLVED`.

**Validates: Requirements 3.3**

---

### Property 7: Checkpoint count invariant on add and remove

*For any* route with N checkpoints, adding a checkpoint produces a route with N+1 checkpoints placed at the specified index. *For any* route with more than 2 checkpoints, removing any checkpoint produces a route with N−1 checkpoints. *For any* route with exactly 2 checkpoints, the remove action must be blocked.

**Validates: Requirements 4.1, 4.3**

---

### Property 8: Checkpoint reorder round-trip

*For any* route and any adjacent pair of checkpoints, moving checkpoint i down and then up (or equivalently up then down) must return the checkpoint sequence to its original order.

**Validates: Requirements 4.2**

---

### Property 9: Preview checkpoint ordering

*For any* Route Draft, the preview renders checkpoints in exactly the same order as the route's internal checkpoint array, with each checkpoint's instruction, Landmark Cues, and recovery instructions present and unmodified.

**Validates: Requirements 4.6**

---

### Property 10: Version monotonicity

*For any* route and any sequence of publish operations, each new Route Version number must equal the previous highest version number plus 1, or 1 if no prior version exists.

**Validates: Requirements 5.5, 14.2**

---

### Property 11: Route snapshot round-trip

*For any* valid Route Graph that is published and stored, retrieving the Route by its identifier (or by its share URL token) must return a snapshot whose checkpoint sequence, landmark cues, and recovery instructions are identical to those submitted.

**Validates: Requirements 5.6, 7.2**

---

### Property 12: Capability token uniqueness and format

*For any* number of Capability Token generation calls, all generated tokens must be distinct, must be valid URL-safe base64 strings of exactly 43 characters (256-bit value), and the database must store their SHA-256 hash — not the plaintext.

**Validates: Requirements 6.1, 6.2**

---

### Property 13: Token rotation invalidates prior tokens

*For any* route and any sequence of token rotation operations, only the most recently generated Capability Token must be accepted by the API; all previously issued tokens for that route must be rejected with HTTP 403.

**Validates: Requirements 6.3**

---

### Property 14: Expired token rejection

*For any* Capability Token whose `expires_at` timestamp is in the past, the API must return HTTP 403 regardless of whether the token hash is otherwise valid.

**Validates: Requirements 6.5, 6.6**

---

### Property 15: IndexedDB snapshot idempotence

*For any* Route Version snapshot, calling the save-to-IndexedDB operation twice must produce the same `savedRoutes` store state as calling it once: no duplicate entries, same data.

**Validates: Requirements 7.4, 9.1**

---

### Property 16: Journey checkpoint advancement

*For any* Journey at checkpoint index i, confirming arrival must advance the Journey record in IndexedDB to index i+1. *For any* Journey at the final checkpoint index, confirming arrival must transition the Journey status to `COMPLETED`.

**Validates: Requirements 9.3, 10.3**

---

### Property 17: Journey resume fidelity

*For any* Journey record persisted in IndexedDB, resuming the Journey must restore the Navigation Engine to the exact `currentCheckpointIndex` and status recorded in that IndexedDB entry.

**Validates: Requirements 9.5, 10.5**

---

### Property 18: Navigation single-checkpoint display

*For any* Journey in `ACTIVE` or `UNCERTAIN` state, the navigation view must render exactly one checkpoint — the checkpoint at `currentCheckpointIndex` — and must not expose any future checkpoint's instruction or Landmark Cues.

**Validates: Requirements 10.1, 10.2**

---

### Property 19: Progress display accuracy

*For any* Journey with N total checkpoints where the Traveler has confirmed arrival at i checkpoints, the progress display must show i confirmed out of N total.

**Validates: Requirements 10.4**

---

### Property 20: Recovery instruction display invariant

*For any* Checkpoint that has non-empty recovery instructions, entering the `UNCERTAIN` state at that Checkpoint must render those recovery instructions and must keep the confirm-arrival action present in the view.

*For any* Checkpoint that has no recovery instructions, entering the `UNCERTAIN` state must render exactly the specified fallback message ("The author has not provided recovery instructions for this step. Consider contacting the person who shared this route.") and must not render any directional suggestion.

**Validates: Requirements 11.1, 11.2, 11.3**

---

### Property 21: Recovery event persistence

*For any* recovery event triggered during a Journey, IndexedDB must subsequently contain a recovery event record matching the Journey's `routeId`, `routeVersion`, `checkpointIndex`, and a timestamp within a reasonable window of the event time.

**Validates: Requirements 11.4**

---

### Property 22: Offline report queuing

*For any* Report submitted while the device has no network connection, the report must appear in the `pendingReports` IndexedDB store with the correct `routeId`, `checkpointIndex`, and `type` fields, and the UI must display a queued-confirmation message.

**Validates: Requirements 12.3**

---

### Property 23: Report sync retry limit

*For any* queued Report that fails transmission on every attempt, the system must retry exactly 3 times (with exponential back-off) before marking the report as `FAILED` and must not attempt a 4th transmission.

**Validates: Requirements 12.4**

---

### Property 24: Report deduplication

*For any* incoming Report where an open Report already exists for the same (route_id, route_version, checkpoint_index, report_type) within the preceding 48 hours, the API must increment the existing Report's `occurrence_count` rather than inserting a new record.

**Validates: Requirements 13.1, 13.2**

---

### Property 25: Author notification threshold

*For any* route and any deduplicated Report whose `occurrence_count` reaches exactly 3, the API must trigger exactly one author notification. No notification must be triggered for `occurrence_count` values below 3.

**Validates: Requirements 13.3**

---

### Property 26: Version supersession

*For any* route after a new Route Version is published, all Route Version records with a version number lower than the new version must have `status = SUPERSEDED`, and all previously open Reports associated with those superseded versions must have `status = SUPERSEDED`.

**Validates: Requirements 14.3, 14.4**

---

### Property 27: Stale route badge display

*For any* saved route where the locally stored version number is less than the server's current published version, the saved-routes list entry must display the "Route Updated" badge. *For any* saved route marked as revoked, the entry must display the "Route Revoked" badge and both the "Start Journey" and "Resume Journey" actions must be disabled.

**Validates: Requirements 15.2, 15.3**

---

### Property 28: Saved route list field completeness

*For any* entry in the saved-routes list, the rendered entry must contain the route name, local version number, sync status (one of `Synced`, `Pending Sync`, `Offline`), and journey status (one of `Not Started`, `In Progress`, `Completed`).

**Validates: Requirements 16.1**

---

### Property 29: Saved route deletion completeness

*For any* route that a Traveler removes from the saved-routes list, IndexedDB must contain no entries in `savedRoutes`, `journeyProgress`, or `pendingReports` with a matching `routeId` after the deletion completes.

**Validates: Requirements 16.4**

---

### Property 30: API request validation gate

*For any* API endpoint and *for any* request body that does not conform to the endpoint's declared Zod input schema, the API must return HTTP 422 with a structured error body enumerating each failing field, and must not execute any database query or business logic.

**Validates: Requirements 18.1, 18.2**

---

### Property 31: API response schema conformance

*For any* valid API request that completes successfully, the response body must pass validation against the endpoint's declared Zod output schema before being sent to the client.

**Validates: Requirements 18.3**

---

### Property 32: GPS proximity never confirms a checkpoint

*For any* navigation state, any sequence of position fixes and any Proximity_Verdict values, the navigation state changes only when an explicit CONFIRM action is applied; fixes and verdicts alone leave the state unchanged.

**Validates: Requirements 22.2, 22.5**

---

### Property 33: Haversine distance metric laws

*For any* valid coordinates a, b and c, `haversine(a,b) >= 0`, `haversine(a,b) = haversine(b,a)`, `haversine(a,a) = 0`, and `haversine(a,c) <= haversine(a,b) + haversine(b,c)` within a relative tolerance of 1e-9 plus 1e-6 metres.

**Validates: Requirements 22.2, 22.4**

---

### Property 34: Proximity verdict accounts for accuracy

*For any* fix, anchor and threshold, if the fix accuracy is greater than the threshold then the verdict is `uncertain`, and the verdict is never `near` unless the distance minus accuracy is within the threshold.

**Validates: Requirements 22.2, 22.3**

---

### Property 35: AI output cannot bypass the gate and is source-grounded

*For any* AI response (valid or malformed), the resulting Route Draft is publishable only when the deterministic Publish Gate passes, and every landmark and instruction retained has a Source_Span that is a verbatim substring of the input text.

**Validates: Requirements 24.3, 24.4, 24.5, 24.6**

---

### Property 36: Budget ledger never overspends

*For any* budget, any set of reservation requests with any interleaving of reserve, settle and release operations, committed plus reserved spend never exceeds the budget.

**Validates: Requirements 26.2, 26.3, 26.4**

---

### Property 37: AI failures fall back to the deterministic draft

*For any* direction text and any AI outcome in {invalid JSON, schema failure, timeout, 429, over budget, no key}, the returned draft equals the deterministic compiler's draft for that text and is labelled as rules-compiled.

**Validates: Requirements 25.2, 26.4**

---

### Property 38: Map view switching preserves journey state

*For any* journey state and any sequence of map view switches among Adventure, Geographic and Hybrid, the journey state is deeply equal before and after.

**Validates: Requirements 23.3**

---

### Property 39: Traveler requests never contain coordinates

*For any* traveler flow action sequence including GPS fixes, every outbound request URL, header and body is free of the fix latitude and longitude values.

**Validates: Requirements 22.7**

---

### Property 40: Queued publication is idempotent

*For any* queued publication replayed any number of times (N >= 1), exactly one route version is created and each replay returns the same result.

**Validates: Requirements 27.3, 27.4**

---

### Property 41: D1 and SQLite adapters are equivalent

*For any* sequence of repository operations, the D1 adapter and the SQLite adapter return identical results and leave identical stored state.

**Validates: Requirements 20.1, 20.2**

---

## Approved Additions

**Workers adapter and D1.** The handlers in `apps/api/src/handlers/*` take a plain request object and the async `Database` interface. A new `apps/worker` entry (Hono) maps `fetch` requests to those handlers, builds a D1-backed `Database` from the binding, and applies CORS for the Vercel and localhost origins. Express remains the dev and test host. D1 migrations port `migrations.ts` and add `geographic_anchors` (or anchor JSON inside route version content) and `ai_usage` plus `ai_cache`. Secrets (`OPENAI_API_KEY`) are Worker secrets. The frontend is built on Vercel with `vercel.json` (SPA rewrite, CSP and cache headers) and `VITE_API_URL`.

**Geo module (core).** `packages/core/src/geo/`: `GeographicAnchorSchema` (lat, lng, accuracyM, capturedAt), pure `haversineMeters`, and `proximityVerdict(fix, anchor, thresholdM)` returning `near | far | uncertain`. Anchors are optional on route schemas. The web `Geolocation_Service` wraps `getCurrentPosition` and `watchPosition`, exposes `granted | denied | unavailable | poor-accuracy`, and clears the watch on pause, completion and unmount. Verdicts are display-only inputs and are never dispatched to the state machine.

**Map views.** `AdventureMap` stays the default offline view. A lazily imported `GeographicMap` uses MapLibre GL JS with an OSM-derived style under its permitted free usage, with attribution, no prefetch and no service-worker caching of tiles. A `MapViewSwitch` selects Adventure, Geographic or Hybrid. All views read one shared journey store so switching does not touch progress. Style or tile errors, or offline status, switch to `AdventureMap`.

**AI compiler pipeline.** Server only: validate input length, check text-hash cache, reserve budget, call the OpenAI Responses API with a JSON schema and a system prompt that treats user text as data, enforce timeout and one retry, settle cost. The response is parsed with Zod, items without a verbatim Source_Span are dropped, the rest become a `RouteDraft`, and the deterministic validator and clarification generator run. Any failure returns the deterministic draft. The client chooses the compiler label from the response `compiler` field.

**Budget ledger.** `ai_usage` rows hold `reserved_usd`, `committed_usd`, tokens and status. Reservation is one conditional atomic statement (insert where `SUM(committed + reserved) + :max <= :budget`), so concurrent requests cannot overspend. Settlement replaces the reservation with actual cost; failures release it. Daily cap uses the same table by date. Per-IP rate limiting sits in front.

**Offline drafts and publish queue.** IndexedDB v3 adds `drafts` and `publishQueue`. Drafts autosave on edit. A gated draft goes to the queue with an idempotency key; the sync manager replays it in order on reconnect, and version conflicts are shown to the author. A status indicator separates network, backend and AI availability.

---

## Data Models

All data models are derived from the Zod schemas defined in `packages/core/src/schemas/`. TypeScript types are produced via `z.infer<>` so a schema change propagates to both apps without duplicate definitions.

### Core Domain Types

```typescript
// Derived from CheckpointSchema
type LandmarkCue = {
  id: string;           // UUID
  description: string;  // non-empty
};

type Checkpoint = {
  id: string;           // UUID
  instruction: string;  // non-empty
  landmarkCues: LandmarkCue[];         // min 1
  recoveryInstructions?: string;       // optional
};

// Derived from RouteSchema
type Route = {
  id: string;           // UUID
  name: string;         // non-empty
  checkpoints: Checkpoint[];           // min 2
  version: number;      // positive integer
  status: "DRAFT" | "PUBLISHED" | "REVOKED";
  createdAt: string;    // ISO 8601
  updatedAt: string;    // ISO 8601
};

// Route Draft — transient, never persisted directly
type CandidateLandmark = {
  id: string;
  description: string;
  confidence: "High" | "Medium" | "Low";
};

type ClarificationQuestion = {
  id: string;
  text: string;
  targetType: "CHECKPOINT" | "LANDMARK";
  targetId: string;
  status: "UNRESOLVED" | "RESOLVED";
  answer?: string;
  proposedAnswers?: string[];
};

type RouteDraft = {
  checkpoints: CheckpointCandidate[];
  landmarks: CandidateLandmark[];
  clarificationQuestions: ClarificationQuestion[];
};
```

### Navigation Types

```typescript
type NavigationStatus =
  | "IDLE"
  | "ACTIVE"
  | "CHECKPOINT_CONFIRMED"
  | "UNCERTAIN"
  | "COMPLETE";

type RecoveryEvent = {
  routeId: string;
  routeVersion: number;
  checkpointIndex: number;
  timestamp: string;    // ISO 8601
};

type NavigationState = {
  status: NavigationStatus;
  currentCheckpointIndex: number;
  totalCheckpoints: number;
  recoveryEvents: RecoveryEvent[];
};

type NavigationAction =
  | { type: "START" }
  | { type: "CONFIRM" }
  | { type: "REPORT_UNCERTAIN" }
  | { type: "ADVANCE" }
  | { type: "BACK" };
```

### Journey and Offline Types

```typescript
type Journey = {
  id: string;
  routeId: string;
  routeVersion: number;
  currentCheckpointIndex: number;
  status: "IN_PROGRESS" | "COMPLETED";
  recoveryEvents: RecoveryEvent[];
  createdAt: string;
  updatedAt: string;
};

type Report = {
  id: string;
  routeId: string;
  routeVersion: number;
  checkpointIndex: number;
  type: "MISSING_LANDMARK" | "CHANGED_LANDMARK" | "BLOCKED_PATH";
  note?: string;
  status: "OPEN" | "SUPERSEDED" | "RESOLVED";
  occurrenceCount: number;      // ≥ 1
  createdAt: string;
};

// IndexedDB-only wrapper
type PendingReport = {
  report: Report;
  retryCount: number;           // 0–3
  lastAttemptAt?: string;
};

type SavedRoute = {
  snapshot: RouteSnapshot;      // full route graph + metadata
  savedAt: string;
  syncStatus: "SYNCED" | "PENDING" | "OFFLINE";
};
```

### API Request / Response Types

```typescript
// POST /api/compile
type CompileRequest  = { text: string };
type CompileResponse = { draft: RouteDraft };

// POST /api/routes
type CreateRouteRequest  = { name: string; checkpoints: Checkpoint[] };
type CreateRouteResponse = { routeId: string; version: number; token: string; shareUrl: string };

// GET /api/routes/:shareToken
type RouteSnapshotResponse = { route: Route };

// POST /api/routes/:routeId/reports
type CreateReportRequest  = { checkpointIndex: number; type: Report["type"]; note?: string };
type CreateReportResponse = { reportId: string };

// GET /api/routes/:routeId/reports  (author only)
type ReportsResponse = { reports: Report[] };

// POST /api/routes/:routeId/versions
type PublishVersionRequest  = { checkpoints: Checkpoint[] };
type PublishVersionResponse = { version: number; token: string; shareUrl: string };

// Error envelope (all failure paths)
type ApiError = {
  error: {
    code: string;
    message: string;
    fields?: { field: string; message: string }[];
  };
};
```

### Database Row Types

The SQLite layer uses plain objects matching column names; they are never exported from `apps/api` and are always transformed to core types before crossing the API boundary.

```typescript
// Internal to apps/api/src/db/
type RouteRow = {
  id: string;
  author_token_hash: string;
  current_version: number;
  status: string;
  pending_reports: number;
  created_at: string;
  updated_at: string;
};

type RouteVersionRow = {
  id: string;
  route_id: string;
  version_number: number;
  payload: string;   // JSON-serialized Checkpoint[]
  status: string;    // 'CURRENT' | 'SUPERSEDED'
  published_at: string;
};

type CapabilityTokenRow = {
  id: string;
  route_id: string;
  token_hash: string;
  capability_type: string;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

type ReportRow = {
  id: string;
  route_id: string;
  route_version: number;
  checkpoint_index: number;
  report_type: string;
  note: string | null;
  status: string;
  occurrence_count: number;
  reporter_ids: string;  // JSON array
  created_at: string;
  updated_at: string;
};
```

---

## Testing Strategy

### Dual Testing Approach

GhostRoute uses two complementary test layers:

- **Property-based tests** (Vitest + fast-check): verify universal invariants across randomized inputs; minimum 100 iterations per property. These target `packages/core` pure functions and the web/api logic layers.
- **Example-based unit tests** (Vitest): verify specific behaviors, edge cases, and integration points between components.
- **End-to-end tests** (Playwright): verify PWA offline behavior, install prompts, viewport rendering, and accessibility.

### Test Location Convention

| Test type | Location | Runner |
|---|---|---|
| Core unit + property | `packages/core/src/**/*.test.ts` | `vitest --run` |
| API unit + property | `apps/api/src/**/*.test.ts` | `vitest --run` |
| Web unit + property | `apps/web/src/**/*.test.ts` | `vitest --run` |
| E2E | `tests/e2e/**/*.spec.ts` | `playwright test` |

### Property Test Configuration

Each property test references its design document property using the tag format:

```typescript
fc.assert(
  fc.property(fc.string(), (text) => {
    // ...
  }),
  {
    numRuns: 100,
    // Tag: Feature: ghostroute, Property 1: Compile action gating
  }
);
```

### Unit Test Focus Areas

Unit tests (example-based) cover:

- Specific compiler inputs with known expected outputs (landmark extraction fixtures)
- API handler responses with concrete request/response pairs
- State machine transitions for each defined edge (all 8 transitions in the state diagram)
- IndexedDB read/write operations with an in-memory mock
- Token service: hash correctness, URL construction
- UI component rendering for specific props (ClarificationQuestionCard resolved state, GhostCheckpoint uncertain variant)

### E2E Test Focus Areas

Playwright tests cover:

- Offline launch: app shell renders within 2 s with network disabled
- Install prompt appearance in a Chromium browser profile
- Viewport rendering at 320 px and 1440 px widths without horizontal scroll
- Full route creation → share → navigate flow with network toggling mid-journey
- Accessibility audit via `@axe-core/playwright` on all primary screens

**Server-side question gate and AI hardening (task 62 release findings).** CreateRouteRequest and PublishVersionRequest accept an optional clarificationQuestions array. When it is present the server runs the full publish gate, and any question that is not validly RESOLVED (RESOLVED with an answer of at least 3 characters, or a proposed answer chosen as written) gives 422 VALIDATION_ERROR with a field message starting UNRESOLVED_QUESTIONS:. The question check is therefore enforced server-side when questions are supplied, and client-side always (the web gate blocks publishing). AI conversion adds: monotonic step spans (a step that only appears earlier in the text than the previous step's end is dropped, counted, and raises an UNRESOLVED question 'The AI read this step out of order'); landmark spans must lie inside their step span (else dropped and counted); recovery text must lie inside its step or in the clause immediately after it with no other step in between (else dropped and counted), and any AI-supplied recovery text raises an UNRESOLVED question asking the author to confirm it as recovery advice; </directions> and <directions> in the input are replaced with a placeholder before the model call while grounding stays against the original text; after conversion the handler checks no anchors, all questions UNRESOLVED and every deterministic question id still present, else it falls back to rules with INVALID_OUTPUT. CompileResponse.aiDroppedItems (optional integer) reports how many AI items were discarded.
