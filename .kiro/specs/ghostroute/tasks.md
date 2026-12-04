# Implementation Plan: GhostRoute

## Overview

GhostRoute is implemented as a TypeScript monorepo with nine workstreams: Foundation → Core Package → API → Frontend → Offline Infrastructure → Integration → Testing → Deployment and Documentation → Approved additions (GPS, maps, AI, Cloudflare Worker + D1; tasks 51–62, added after tasks 1–46 and ordered before 47–50 by the dependency graph). Each workstream builds on the previous, with checkpoints between major milestones to validate correctness before proceeding.

The property-based tests (fast-check, 41 properties; the 29 requirements and 41 properties are in `requirements.md` and `design.md`) are sub-tasks placed alongside the implementation they verify. All TypeScript types are derived from Zod schemas in `packages/core`.

---

## Tasks

### Workstream 1 — Foundation

- [x] 1. Initialize monorepo with npm workspaces and TypeScript configuration
  - Create root `package.json` with `workspaces: ["apps/*", "packages/*"]`
  - Create `tsconfig.base.json` with shared `strict`, `moduleResolution`, `target` settings
  - Create `tsconfig.json` for each workspace that extends the base
  - Create `.gitignore`, `.nvmrc`, and `prettier.config.js`
  - _Requirements: 19.1_

- [x] 2. Set up `packages/core` with Zod schemas and TypeScript types
  - Create `packages/core/package.json` with name `@ghostroute/core`
  - Implement `packages/core/src/schemas/index.ts` with all Zod schemas: `LandmarkCueSchema`, `CheckpointSchema`, `RouteSchema`, `RouteDraftSchema`, `ClarificationQuestionSchema`, `ReportSchema`, `JourneySchema`, `CapabilityTokenResponseSchema`, `NavigationStateSchema`, API request/response schemas
  - Implement `packages/core/src/types/index.ts` with all `z.infer<>` type aliases
  - Export schemas and types from `packages/core/src/index.ts`
  - _Requirements: 19.2, 19.3, 19.4_

- [x] 3. Create `.kiro/steering/` documents
  - Create `product-vision.md`, `architecture.md`, `design-system.md`, `testing-standards.md`, `security.md`
  - _Requirements: 19.1_

- [x] 4. Create `.kiro/hooks/` automation files
  - Create `PostFileSave` hook that runs `eslint --fix` on saved TypeScript files
  - Create `PostTaskExec` hook that runs `vitest --run` after each task execution
  - _Requirements: 19.1_

- [x] 5. Set up `apps/api` with Express, better-sqlite3, Zod middleware, and database migrations
  - Create `apps/api/package.json` with `express`, `better-sqlite3`, `zod`, `cors`, `helmet`, `express-rate-limit` dependencies
  - Create `apps/api/src/db/migrations.ts` with all four `CREATE TABLE` statements (`routes`, `route_versions`, `capability_tokens`, `reports`)
  - Create `apps/api/src/db/client.ts` with SQLite connection factory and migration runner
  - Create `apps/api/src/middleware/validate.ts` for Zod request/response validation
  - Create `apps/api/src/middleware/auth.ts` for capability token extraction and hashing
  - Create `apps/api/src/middleware/rateLimiter.ts` for per-IP rate limiting
  - Create `apps/api/src/middleware/security.ts` for CSP and security headers via `helmet`
  - Create `apps/api/src/app.ts` wiring all middleware and route handlers
  - Create `apps/api/src/server.ts` with `app.listen`
  - _Requirements: 18.1, 18.2, 18.3, 18.4_

- [x] 6. Set up `apps/web` with Vite + React, Tailwind CSS, and PWA configuration
  - Create `apps/web/package.json` with `react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `tailwindcss`, `vite-plugin-pwa`, `workbox-window` dependencies
  - Create `vite.config.ts` with `@vitejs/plugin-react` and `vite-plugin-pwa` configured for `generateSW` mode
  - Create `tailwind.config.ts` with the eight design token colors as custom values
  - Create `apps/web/src/main.tsx`, `apps/web/src/App.tsx`, basic router setup
  - Create `apps/web/public/manifest.webmanifest` with name, short_name, `theme_color: "#FFF8E7"`, `display: "standalone"`, 192 × 192 and 512 × 512 icon entries
  - _Requirements: 8.1, 8.3, 17.1, 17.3_

- [x] 7. Checkpoint — Foundation complete
  - Ensure `npm install` succeeds from the root
  - Ensure `npx tsc --noEmit` passes in `packages/core`, `apps/api`, and `apps/web`
  - Ensure all three packages resolve `@ghostroute/core` imports correctly

---

### Workstream 2 — Core Package

- [x] 8. Implement the compiler tokenizer and landmark extractor
  - Implement `packages/core/src/compiler/tokenizer.ts`: sentence splitting, word tokenization, return `TokenStream`
  - Implement `packages/core/src/compiler/landmarkExtractor.ts`: regex/pattern-based extraction, assign `High | Medium | Low` confidence per landmark
  - _Requirements: 1.4, 2.1_

  - [x] 8.1 Write property test for landmark confidence completeness (Property 3)
    - **Property 3: Landmark confidence completeness**
    - For any direction text, every extracted Landmark must have confidence exactly `High`, `Medium`, or `Low`
    - **Validates: Requirements 2.1**

- [x] 9. Implement the instruction parser and ambiguity detector
  - Implement `packages/core/src/compiler/instructionParser.ts`: directional instruction extraction, distance hints, build `CheckpointCandidate[]`
  - Implement `packages/core/src/compiler/ambiguityDetector.ts`: detect `LowConfidence`, `DuplicateDescription`, `Gap`, `Contradiction` ambiguity types
  - _Requirements: 2.2, 2.3, 2.4, 2.5_

  - [x] 9.1 Write property test for ambiguity coverage (Property 4)
    - **Property 4: Ambiguity coverage**
    - For any Route Draft, every detected ambiguity must have a corresponding Clarification Question
    - **Validates: Requirements 2.2, 2.3, 2.4, 2.5**

- [x] 10. Implement the clarification generator and route draft builder
  - Implement `packages/core/src/compiler/clarificationGenerator.ts`: generate human-readable `ClarificationQuestion` per ambiguity with `proposedAnswers` where applicable
  - Implement `packages/core/src/compiler/routeDraftBuilder.ts`: assemble `RouteDraft` from resolved candidates, landmarks, and questions
  - Implement `packages/core/src/compiler/index.ts` as the `compile(input: CompilerInput): CompilerOutput` entry point wiring the full pipeline
  - _Requirements: 1.4, 2.5_

  - [x] 10.1 Write property test for compilation engine liveness (Property 2)
    - **Property 2: Compilation engine liveness**
    - For any text ≥ 10 characters, the compiler must return a draft with ≥ 1 landmark or ≥ 1 clarification question
    - **Validates: Requirements 1.4**

- [x] 11. Implement the graph validator
  - Implement `packages/core/src/graph/validator.ts`: cycle detection, orphan node detection, dead-end detection
  - Export `validateGraph(checkpoints: Checkpoint[]): ValidationResult` from `packages/core/src/graph/index.ts`
  - Enforce minimum 2 checkpoints constraint
  - _Requirements: 4.3, 5.1_

- [x] 12. Implement the navigation state machine
  - Implement `packages/core/src/state-machine/index.ts` with the pure `transition(state, action): NavigationState` function
  - Cover all 8 state transitions: `IDLE→ACTIVE`, `ACTIVE→CHECKPOINT_CONFIRMED`, `ACTIVE→UNCERTAIN`, `CHECKPOINT_CONFIRMED→ACTIVE` (advance, not last), `CHECKPOINT_CONFIRMED→COMPLETE` (advance, last), `UNCERTAIN→CHECKPOINT_CONFIRMED`, `UNCERTAIN→ACTIVE` (back)
  - Throw or return error state for invalid transitions (e.g. action on COMPLETE)
  - _Requirements: 10.1, 10.2, 10.3, 11.3_

  - [x] 12.1 Write property test for journey checkpoint advancement (Property 16)
    - **Property 16: Journey checkpoint advancement**
    - Confirming at index i must advance to i+1; at final index must transition to COMPLETE
    - **Validates: Requirements 9.3, 10.3**

  - [x] 12.2 Write property test for navigation single-checkpoint display invariant (Property 18)
    - **Property 18: Navigation single-checkpoint display**
    - In ACTIVE or UNCERTAIN state, currentCheckpointIndex must refer to exactly one checkpoint
    - **Validates: Requirements 10.1, 10.2**

- [x] 13. Write remaining core property tests
  - [x] 13.1 Write property test for compile action gating (Property 1)
    - **Property 1: Compile action gating**
    - Text < 10 chars → compile disabled; text ≥ 10 chars → compile enabled
    - **Validates: Requirements 1.3**

  - [x] 13.2 Write property test for free-text answer length gate (Property 6)
    - **Property 6: Free-text answer length gate**
    - Answer < 3 chars → question stays UNRESOLVED; ≥ 3 chars → question transitions to RESOLVED
    - **Validates: Requirements 3.3**

  - [x] 13.3 Write property test for checkpoint count invariant (Property 7)
    - **Property 7: Checkpoint count invariant on add and remove**
    - Adding a checkpoint produces N+1; removing when N > 2 produces N-1; remove blocked when N = 2
    - **Validates: Requirements 4.1, 4.3**

  - [x] 13.4 Write property test for checkpoint reorder round-trip (Property 8)
    - **Property 8: Checkpoint reorder round-trip**
    - Moving checkpoint i down then up returns sequence to original order
    - **Validates: Requirements 4.2**

  - [x] 13.5 Write property test for preview checkpoint ordering (Property 9)
    - **Property 9: Preview checkpoint ordering**
    - Preview renders checkpoints in exact same order as internal array, contents unmodified
    - **Validates: Requirements 4.6**

  - [x] 13.6 Write property test for version monotonicity (Property 10)
    - **Property 10: Version monotonicity**
    - Each new version number must equal previous highest + 1, or 1 if no prior version
    - **Validates: Requirements 5.5, 14.2**

  - [x] 13.7 Write property test for publish gate invariant (Property 5)
    - **Property 5: Publish gate invariant**
    - Any draft with unresolved questions, missing instructions, or missing landmark cues → publish disabled + summary lists all blocking categories
    - **Validates: Requirements 3.4, 5.1, 5.2, 5.3**

- [x] 14. Checkpoint — Core package complete
  - Ensure `vitest --run` passes for all `packages/core/src/**/*.test.ts`
  - Ensure `npx tsc --noEmit` passes in `packages/core`
  - Ask the user if any questions arise before proceeding.

---

### Workstream 3 — API

- [x] 15. Implement token service and database access layer
  - Implement `apps/api/src/services/token.service.ts` with `generateCapabilityToken()`, `hashToken()`, `buildShareUrl()`
  - Implement `apps/api/src/db/routes.ts`: CRUD functions for `routes` and `route_versions` tables
  - Implement `apps/api/src/db/tokens.ts`: insert, lookup-by-hash, revoke functions for `capability_tokens`
  - Implement `apps/api/src/db/reports.ts`: insert, deduplication query, occurrence-count increment, status-update functions for `reports`
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5_

  - [x] 15.1 Write property test for capability token uniqueness and format (Property 12)
    - **Property 12: Capability token uniqueness and format**
    - All generated tokens must be distinct, 43-char URL-safe base64, stored as SHA-256 hash only
    - **Validates: Requirements 6.1, 6.2**

- [x] 16. Implement `POST /api/compile` and `GET /api/health`
  - Implement `apps/api/src/routes/compile.ts`: call `compile()` from core, return `{ draft: RouteDraft }` as JSON
  - Implement `apps/api/src/routes/health.ts`: return `{ status: "ok" }` with 200
  - Register both routes in `apps/api/src/app.ts`
  - _Requirements: 1.2, 18.1, 18.2, 18.3_

- [x] 17. Implement route creation and publishing endpoints
  - Implement `apps/api/src/routes/routes.ts`:
    - `POST /api/routes`: create draft route, persist to `routes` + `route_versions`, generate author + recipient `CapabilityToken`, return `CreateRouteResponse`
    - `POST /api/routes/:routeId/publish`: alias/wrapper that also sets status to `PUBLISHED` and returns tokens; supersede any prior current version
  - Validate request bodies with `CreateRouteRequest` schema (422 on failure)
  - Authorize `POST /api/routes/:routeId/publish` with author token (403 on failure)
  - _Requirements: 5.5, 5.6, 6.1, 6.2, 6.3, 7.1_

  - [x] 17.1 Write property test for route snapshot round-trip (Property 11)
    - **Property 11: Route snapshot round-trip**
    - Published route retrieved by ID or share token must have identical checkpoint sequence, cues, and recovery instructions
    - **Validates: Requirements 5.6, 7.2**

  - [x] 17.2 Write property test for version monotonicity in API (Property 10)
    - **Property 10: Version monotonicity (API layer)**
    - Each publish call must increment version by exactly 1
    - **Validates: Requirements 5.5, 14.2**

- [x] 18. Implement route retrieval and versioning endpoints
  - Implement `GET /api/routes/:shareToken`: validate recipient token (403 if invalid/revoked/expired), return `RouteSnapshotResponse`
  - Implement `POST /api/routes/:routeId/versions`: require author token, insert new `route_versions` row, mark prior version SUPERSEDED, update `routes.current_version`, return `PublishVersionResponse`
  - Implement `DELETE /api/routes/:routeId`: require author token, set route status to REVOKED, set all `capability_tokens.revoked_at`
  - _Requirements: 6.3, 6.4, 6.5, 6.6, 7.2, 14.2, 14.3_

  - [x] 18.1 Write property test for token rotation invalidates prior tokens (Property 13)
    - **Property 13: Token rotation invalidates prior tokens**
    - Only the most recently generated token must be accepted; all prior tokens for the same route must return 403
    - **Validates: Requirements 6.3**

  - [x] 18.2 Write property test for expired token rejection (Property 14)
    - **Property 14: Expired token rejection**
    - Any token with `expires_at` in the past must return HTTP 403
    - **Validates: Requirements 6.5, 6.6**

  - [x] 18.3 Write property test for version supersession (Property 26)
    - **Property 26: Version supersession**
    - After publishing a new version, all prior version rows must have `status = SUPERSEDED` and their open reports must have `status = SUPERSEDED`
    - **Validates: Requirements 14.3, 14.4**

- [x] 19. Implement report endpoints
  - Implement `POST /api/routes/:routeId/reports`: require recipient token, run deduplication query (same route_version + checkpoint_index + report_type within 48 h), increment occurrence_count on match or insert new record; trigger author notification when count reaches 3; return `CreateReportResponse`
  - Implement `GET /api/routes/:routeId/reports`: require author token, return all reports for route
  - Implement `PATCH /api/routes/:routeId/reports/:reportId`: require author token, update report status, return updated report
  - _Requirements: 12.2, 13.1, 13.2, 13.3, 13.4_

  - [x] 19.1 Write property test for report deduplication (Property 24)
    - **Property 24: Report deduplication**
    - Incoming report matching existing open (route_id, route_version, checkpoint_index, report_type) within 48 h must increment occurrence_count, not insert new row
    - **Validates: Requirements 13.1, 13.2**

  - [x] 19.2 Write property test for author notification threshold (Property 25)
    - **Property 25: Author notification threshold**
    - Exactly one notification triggered when occurrence_count reaches 3; none below 3
    - **Validates: Requirements 13.3**

- [x] 20. Write API integration tests
  - [x] 20.1 Write integration tests for all route handlers
    - Test 422 on invalid bodies, 403 on wrong/missing/expired tokens, 404 on unknown route IDs
    - Test successful compile, create, publish, retrieve, report, version, delete flows
    - _Requirements: 18.1, 18.2, 18.3, 18.4_

  - [x] 20.2 Write property test for API request validation gate (Property 30)
    - **Property 30: API request validation gate**
    - Any request body not conforming to Zod input schema returns 422 with per-field errors and no DB query executed
    - **Validates: Requirements 18.1, 18.2**

  - [x] 20.3 Write property test for API response schema conformance (Property 31)
    - **Property 31: API response schema conformance**
    - Every successful response must pass Zod output schema validation before being sent
    - **Validates: Requirements 18.3**

- [x] 21. Checkpoint — API complete
  - Ensure `vitest --run` passes for all `apps/api/src/**/*.test.ts`
  - Ensure `npx tsc --noEmit` passes in `apps/api`
  - Ask the user if any questions arise before proceeding.

---

### Workstream 4 — Frontend

- [x] 22. Implement design system CSS tokens and base UI components
  - Create `apps/web/src/styles/tokens.css` with all 8 color custom properties, typography scale, and spacing scale
  - Implement `Button`, `Input`, `Textarea`, `Card`, `Badge`, `Dialog`, `Spinner`, `Skeleton` in `apps/web/src/components/ui/`
  - Apply WCAG 2.1 AA contrast ratios for all text and interactive elements
  - _Requirements: 17.1, 17.2, 17.4_

- [x] 23. Implement illustrated and layout components
  - Implement `GhostCheckpoint` with animated ghost illustration for uncertain/reported states in `apps/web/src/components/illustrated/`
  - Implement `CompassRose`, `AdventureCard`, `RouteMapNode` in `apps/web/src/components/illustrated/`
  - Implement `AppShell`, `Navigation`, `MobileNav` in `apps/web/src/components/layout/`
  - Add `aria-label` attributes, `alt` text, and `role` attributes to all non-decorative illustrations
  - _Requirements: 17.5, 17.6_

- [x] 24. Implement the home/landing page and route creation flow
  - Create `apps/web/src/flows/home/HomePage.tsx` with hero illustration and CTAs
  - Create `apps/web/src/flows/create/TextInputScreen.tsx`: multi-line `<textarea>` (10,000 char limit), `Compile` button disabled when text < 10 chars with message "Please enter directions before compiling."
  - Create `apps/web/src/flows/create/CompileButton.tsx` that calls `POST /api/compile` and shows loading state
  - _Requirements: 1.1, 1.2, 1.3_

  - [x] 24.1 Write unit tests for compile action gating
    - Verify button disabled when text.length < 10; enabled when text.length ≥ 10
    - Verify message "Please enter directions before compiling." shown when disabled
    - _Requirements: 1.3_

- [x] 25. Implement the ambiguity review and clarification UI
  - Create `apps/web/src/flows/create/AmbiguityReviewScreen.tsx`: renders `ClarificationQuestionCard` per question
  - Create `apps/web/src/components/ClarificationQuestionCard.tsx`: proposed-answer chips, free-text input, validates ≥ 3 characters before resolving
  - Create `apps/web/src/flows/create/ValidationGatePanel.tsx`: lists all blocking issue categories, links to individual issues
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 5.1, 5.2, 5.3_

  - [x] 25.1 Write unit tests for ClarificationQuestionCard resolution logic
    - Verify free-text answer < 3 chars does not resolve the question
    - Verify free-text answer ≥ 3 chars marks question RESOLVED
    - Verify proposed-answer chip click marks question RESOLVED immediately
    - _Requirements: 3.2, 3.3_

- [x] 26. Implement the checkpoint editor and validation gate
  - Create `apps/web/src/flows/editor/CheckpointEditorScreen.tsx`: add/edit/reorder (move-up/move-down)/delete checkpoints; remove blocked when count = 2
  - Create `apps/web/src/flows/editor/CheckpointItem.tsx`: instruction field (required), landmark cue inputs (min 1), recovery instructions (optional)
  - Implement publish button disabled state: disabled when any validation gate condition fails; inline error per failing checkpoint/field
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 5.1, 5.2, 5.3, 5.4_

  - [x] 26.1 Write unit tests for checkpoint editor constraints
    - Verify remove action disabled when checkpoint count = 2
    - Verify publish button disabled when any checkpoint has no instruction or no landmark cue
    - _Requirements: 4.3, 5.1_

- [x] 27. Implement route editor preview mode and publish success page
  - Create `apps/web/src/flows/editor/PreviewMode.tsx`: read-only sequential checkpoint view (instruction + landmark cues + recovery instructions per checkpoint, same order as internal array)
  - Create `apps/web/src/flows/publish/PublishSuccessPage.tsx`: author token display (shown once), copy-to-clipboard, share link generation
  - _Requirements: 4.6, 5.4, 6.2, 7.1_

  - [x] 27.1 Write unit tests for preview mode ordering
    - Verify preview renders checkpoints in exact same order as the route array
    - Verify each checkpoint's instruction, cues, and recovery instructions are unmodified
    - _Requirements: 4.6_

- [x] 28. Implement the navigation view and journey state
  - Create `apps/web/src/flows/navigate/JourneyScreen.tsx`: driven by navigation state machine; shows current checkpoint instruction + landmark cues + progress (i/N)
  - Implement "I'm here" (confirm) → CHECKPOINT_CONFIRMED → auto-advance action
  - Implement "I can't find it" → UNCERTAIN state transition
  - Create `apps/web/src/flows/navigate/JourneyCompleteScreen.tsx`: celebration illustration + summary
  - Connect state machine calls to IndexedDB journey persistence (advance index on confirm)
  - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5_

  - [x] 28.1 Write property test for progress display accuracy (Property 19)
    - **Property 19: Progress display accuracy**
    - Journey with N checkpoints where i confirmed → display shows i/N
    - **Validates: Requirements 10.4**

  - [x] 28.2 Write property test for journey resume fidelity (Property 17)
    - **Property 17: Journey resume fidelity**
    - Resuming a persisted journey restores exact `currentCheckpointIndex` and status from IndexedDB
    - **Validates: Requirements 9.5, 10.5**

- [x] 29. Implement the recovery view and report modal
  - Create `apps/web/src/flows/navigate/RecoveryView.tsx`: show recovery instructions if present; show fallback message "The author has not provided recovery instructions for this step. Consider contacting the person who shared this route." if absent; keep confirm-arrival action present
  - Create `apps/web/src/flows/navigate/ReportModal.tsx`: type selector (Missing Landmark / Changed Landmark / Blocked Path), optional note, offline queue indicator; accessible within 2 taps
  - _Requirements: 11.1, 11.2, 11.3, 11.4, 12.1, 12.2_

  - [x] 29.1 Write property test for recovery instruction display invariant (Property 20)
    - **Property 20: Recovery instruction display invariant**
    - Checkpoint with recovery instructions → show those instructions in UNCERTAIN state
    - Checkpoint without recovery instructions → show exact fallback message, no directional suggestion
    - **Validates: Requirements 11.1, 11.2, 11.3**

- [x] 30. Implement the saved routes page and author dashboard
  - Create `apps/web/src/flows/saved/SavedRoutesPage.tsx`: list entries with name, local version, sync status (Synced/Pending Sync/Offline), journey status (Not Started/In Progress/Completed); "Route Updated" badge; "Route Revoked" badge with disabled navigation actions; "Last synced: [datetime]" label when offline
  - Create `apps/web/src/flows/author/AuthorDashboard.tsx`: view open reports, dismiss with justification, trigger publish correction
  - Create `apps/web/src/flows/saved/VersionUpdateBanner.tsx`: non-blocking banner offering reload when new service worker version available
  - _Requirements: 15.1, 15.2, 15.3, 15.4, 16.1, 16.2, 16.3, 16.4_

  - [x] 30.1 Write property test for saved route list field completeness (Property 28)
    - **Property 28: Saved route list field completeness**
    - Each saved route entry must render route name, local version, sync status, and journey status
    - **Validates: Requirements 16.1**

  - [x] 30.2 Write property test for stale route badge display (Property 27)
    - **Property 27: Stale route badge display**
    - Local version < server version → "Route Updated" badge; revoked route → "Route Revoked" badge + navigation disabled
    - **Validates: Requirements 15.2, 15.3**

- [x] 31. Checkpoint — Frontend complete
  - Ensure `vitest --run` passes for all `apps/web/src/**/*.test.ts`
  - Ensure `npx tsc --noEmit` passes in `apps/web`
  - Ask the user if any questions arise before proceeding.

---

### Workstream 5 — Offline Infrastructure

- [x] 32. Set up IndexedDB with idb and implement the route snapshot service
  - Implement `apps/web/src/idb/db.ts`: open `ghostroute` v1 database with `savedRoutes`, `journeyProgress`, `pendingReports` stores using `idb`
  - Implement `apps/web/src/idb/routes.ts`: `saveRoute(snapshot)`, `getRoute(routeId)`, `deleteRoute(routeId)` (also deletes associated journey and pending reports), `getAllRoutes()`
  - Idempotent save: writing the same RouteVersion twice produces the same state as writing once (no duplicate entries)
  - _Requirements: 7.3, 7.4, 9.1, 16.4_

  - [x] 32.1 Write property test for IndexedDB snapshot idempotence (Property 15)
    - **Property 15: IndexedDB snapshot idempotence**
    - Saving the same RouteVersion snapshot twice must produce the same `savedRoutes` store state as saving once
    - **Validates: Requirements 7.4, 9.1**

  - [x] 32.2 Write property test for saved route deletion completeness (Property 29)
    - **Property 29: Saved route deletion completeness**
    - After deleting a route, IndexedDB must contain no entries in savedRoutes, journeyProgress, or pendingReports with matching routeId
    - **Validates: Requirements 16.4**

- [x] 33. Implement journey persistence and offline report queue
  - Implement `apps/web/src/idb/journey.ts`: `createJourney()`, `updateJourney()`, `getJourney(journeyId)`, `getJourneyByRouteId(routeId)`; each checkpoint confirm writes updated index to IndexedDB before displaying next checkpoint
  - Implement `apps/web/src/idb/reports.ts`: `queueReport(report)`, `getPendingReports()`, `deletePendingReport(reportId)`, `markFailed(reportId)`
  - Record recovery events to IndexedDB in `journeyProgress` store
  - _Requirements: 9.2, 9.3, 9.4, 11.4, 12.3_

  - [x] 33.1 Write property test for recovery event persistence (Property 21)
    - **Property 21: Recovery event persistence**
    - After a recovery event, IndexedDB must contain a recovery event record with matching routeId, routeVersion, checkpointIndex, and timestamp within reasonable window
    - **Validates: Requirements 11.4**

  - [x] 33.2 Write property test for offline report queuing (Property 22)
    - **Property 22: Offline report queuing**
    - Report submitted offline must appear in pendingReports store with correct routeId, checkpointIndex, and type; UI must display queued-confirmation message
    - **Validates: Requirements 12.3**

- [x] 34. Implement the sync manager
  - Implement `apps/web/src/idb/sync-manager.ts`: online event listener calls `syncPendingReports()`; exponential back-off (1 s, 2 s, 4 s); max 3 retries; mark `FAILED` after 3 failures; deduplication to avoid re-sending already-synced reports; synchronize journey confirmations with API on reconnect
  - _Requirements: 9.5, 12.4_

  - [x] 34.1 Write property test for report sync retry limit (Property 23)
    - **Property 23: Report sync retry limit**
    - System retries exactly 3 times with exponential back-off; must not attempt a 4th transmission; marks report FAILED after 3 failures
    - **Validates: Requirements 12.4**

- [x] 35. Configure the Workbox service worker and PWA manifest
  - Implement `apps/web/src/service-worker/sw.ts` with `precacheAndRoute`, `NavigationRoute` SPA fallback, and `NetworkFirst` for `/api/routes` paths
  - Configure `vite-plugin-pwa` in `vite.config.ts` to inject `self.__WB_MANIFEST`
  - Add `workbox-window` integration in `main.tsx` to detect new SW version and show `VersionUpdateBanner`
  - Verify 192 × 192 and 512 × 512 PNG icons exist in `apps/web/public/icons/`
  - _Requirements: 8.1, 8.2, 8.4, 8.5_

- [x] 36. Implement offline connectivity indicator
  - Create `apps/web/src/components/OfflineIndicator.tsx`: persistent status bar showing online/offline state, updates reactively via `navigator.onLine` and `online`/`offline` events
  - _Requirements: 8.2, 15.4_

- [x] 37. Checkpoint — Offline infrastructure complete
  - Ensure `vitest --run` passes for all offline infrastructure tests
  - Ask the user if any questions arise before proceeding.

---

### Workstream 6 — Integration and Polish

- [x] 38. Connect compilation and publish flows end-to-end
  - Wire `TextInputScreen` → `POST /api/compile` → `AmbiguityReviewScreen` → `CheckpointEditorScreen` → `POST /api/routes` → `PublishSuccessPage`
  - Wire `PublishSuccessPage` share link → `GET /api/routes/:shareToken` → store in IndexedDB → `SavedRoutesPage`
  - _Requirements: 1.2, 5.6, 6.1, 7.1, 7.2, 7.3_

- [x] 39. Connect navigation and report flows end-to-end
  - Wire `SavedRoutesPage` → `JourneyScreen` (state machine + IndexedDB) → `RecoveryView` ↔ `ReportModal` → `POST /api/routes/:routeId/reports` (or queue offline) → sync on reconnect
  - Wire `AuthorDashboard` → `GET /api/routes/:routeId/reports` → `PATCH /api/routes/:routeId/reports/:reportId` → `POST /api/routes/:routeId/versions` → traveler notified via version badge
  - _Requirements: 10.1, 11.1, 12.1, 12.3, 13.4, 14.1, 15.1_

- [x] 40. Implement responsive layout, animation polish, and accessibility audit
  - Verify all primary flows render at 320 px and 1440 px viewport widths without horizontal scroll or content clipping
  - Add animations: route node connection draw, checkpoint confirmation pulse, ghost shimmer on `GhostCheckpoint`
  - Add `aria-label`, `aria-live`, `role` attributes and focus management (trap focus in `Dialog`, return focus on close)
  - Run `@axe-core/playwright` on all primary screens and fix reported violations
  - _Requirements: 17.3, 17.4, 17.5, 17.6_

- [x] 41. Checkpoint — Integration and polish complete
  - Ensure `vitest --run` passes across all packages
  - Ask the user if any questions arise before proceeding.

---

### Workstream 7 — Testing

- [x] 42. Write Playwright e2e tests: full lifecycle and multi-context
  - Create `tests/e2e/lifecycle.spec.ts`: author creates route → resolves ambiguities → publishes → shares link → traveler downloads → navigates offline → submits report (queued) → reconnects → report synced → author views report → publishes correction → traveler sees update badge
  - Create `tests/e2e/multi-context.spec.ts`: author browser context + recipient browser context running simultaneously; verify recipient cannot call author endpoints
  - _Requirements: 1.2, 5.4, 7.2, 10.3, 12.3, 13.1, 14.1_

- [x] 43. Write Playwright e2e tests: offline, viewport, and accessibility
  - Create `tests/e2e/offline.spec.ts`: use Workbox service worker + CDPSession to simulate offline; verify app shell renders within 2 s; verify navigation advances offline; verify report queued
  - Add viewport tests at 320 px and 1440 px asserting no horizontal scrollbar
  - Add `@axe-core/playwright` assertions on TextInputScreen, JourneyScreen, SavedRoutesPage, AuthorDashboard
  - _Requirements: 8.1, 8.2, 9.4, 17.3, 17.4_

- [x] 44. Write API authorization tests
  - Create `apps/api/src/routes/auth.test.ts`: verify that `POST /api/routes/:routeId/publish`, `GET /api/routes/:routeId/reports`, `PATCH /api/routes/:routeId/reports/:reportId`, `POST /api/routes/:routeId/versions`, `DELETE /api/routes/:routeId` all return 403 when called without a valid author token; verify recipient token is rejected on author-only endpoints
  - _Requirements: 6.3, 6.6, 18.1_

- [x] 45. Run full test suite and fix all failures
  - Run `vitest --run` across all packages; resolve every failing test
  - Run `playwright test`; resolve every failing e2e spec
  - Ensure zero TypeScript errors across the monorepo
  - _Requirements: 19.1_

- [x] 46. Checkpoint — All tests passing
  - All `vitest --run` and `playwright test` runs exit with code 0
  - Ask the user if any questions arise before proceeding.

---

### Workstream 8 — Deployment and Documentation

- [x] 47. Create Vercel and Cloudflare configuration and environment docs
  - Create `vercel.json` (monorepo build of `apps/web`, SPA fallback rewrite, security and cache headers including CSP, `VITE_API_URL` as the only public variable)
  - Create `apps/worker/wrangler.toml` with the D1 binding, allowed origins and secret names; document `wrangler secret put OPENAI_API_KEY`
  - Update `.env.example` with `OPENAI_API_KEY`, `OPENAI_MODEL`, `AI_TOTAL_BUDGET_USD` (default 4), `AI_DAILY_CAP_USD`, token pricing, `AI_MAX_INPUT_CHARS`, `AI_MAX_OUTPUT_TOKENS`, `AI_TIMEOUT_MS`, `ALLOWED_ORIGINS`, `VITE_API_URL`
  - Docker is optional and for local use only; no Dockerfile is required
  - _Requirements: 20.3, 20.4, 20.5, 20.6, 20.7_

- [x] 48. Add root npm scripts
  - Add to root `package.json`: `dev` (Express API + web), `dev:worker` (`wrangler dev`), `build` (all apps), `test` (vitest --run across all packages), `test:e2e` (playwright test), `migrate` (SQLite), `migrate:d1` (wrangler D1 migrations), `start` (node apps/api/dist/server.js)
  - _Requirements: 19.1, 20.7_

- [-] 49. Write submission documentation
  - Create `docs/submission/README.md`: overview, quick start, feature highlights including optional GPS, maps and AI
  - Create `docs/submission/DEVPOST-SUBMISSION.md`: competition submission draft
  - Create `docs/submission/KIRO-USAGE.md`: authentic Kiro evidence (spec files, hooks, steering docs)
  - Create `docs/submission/DEMO-SCRIPT.md`: 2:50 script: directions → AI interpretation → clarification → anchors → adventure map → publish/share → geographic map → GPS-assisted navigation → offline → missing-landmark report → reconnect/sync → correction/republish
  - Create `docs/submission/ARCHITECTURE.md`: architecture and data-flow diagrams covering Vercel, Workers, D1, AI pipeline, budget ledger and offline queue
  - Create `docs/submission/TEST-REPORT.md`: actual test results only, with counts
  - Create `docs/submission/RELEASE-CHECKLIST.md`: submission readiness checklist
  - Create `docs/submission/DEPLOYMENT.md`: Vercel + Cloudflare Workers + D1 steps with exact commands, secrets and CORS setup
  - Create `docs/submission/IMPLEMENTATION-REPORT.md`: requirements traceability matrix
  - Document usage controls (rate limit, daily cap, total budget covers only this app's calls) and limitations (GPS optional, straight-line distance only, no road routing, AI optional)
  - _Requirements: 19.1, 20.6, 26.8_

- [ ] 50. Final checkpoint — ready to submit
  - Ensure `wrangler dev` starts and the Worker health endpoint responds
  - Ensure the production build of `apps/web` and `apps/worker` passes and `npx tsc --noEmit` is clean in all packages
  - Deploy to Vercel and Cloudflare if authorized; otherwise confirm `DEPLOYMENT.md` lists the exact commands
  - Ensure all documentation files exist under `docs/submission/`
  - Commit and push to the private GitHub repository `ometere123/ghostroute`
  - Ask the user to confirm submission readiness.

---

### Workstream 9 — Approved additions

Numbered after Workstream 8 but executed before tasks 47–50 (see the dependency graph).

- [x] 51. Implement the core geo module
  - [x] 51.1 Add geo schemas and pure functions
    - Add `GeographicAnchorSchema` (lat, lng, accuracyM, capturedAt) in `packages/core/src/schemas/` and optional `anchor` fields on start, checkpoint and destination schemas
    - Add `packages/core/src/geo/` with `haversineMeters` and `proximityVerdict(fix, anchor, thresholdM)`; no I/O, time passed in
    - Confirm the compiler never sets anchors and routes without anchors parse unchanged
    - _Requirements: 21.1, 21.4, 21.5, 21.6, 22.2, 22.3_

  - [x]* 51.2 Write property test for Haversine laws
    - **Property 33: Haversine distance metric laws**
    - **Validates: Requirements 22.2, 22.4**

  - [x]* 51.3 Write property test for accuracy-aware proximity
    - **Property 34: Proximity verdict accounts for accuracy**
    - **Validates: Requirements 22.2, 22.3**

  - [x]* 51.4 Write property test that GPS never confirms a checkpoint
    - **Property 32: GPS proximity never confirms a checkpoint**
    - **Validates: Requirements 22.2, 22.5**

- [x] 52. Add the Cloudflare Worker API with D1
  - [x] 52.1 Create the Worker fetch adapter
    - Create `apps/worker` with a Hono app that maps requests to the existing `apps/api/src/handlers/*` and applies CORS for the Vercel and localhost origins
    - Keep Express and SQLite for local dev and tests
    - _Requirements: 20.1, 20.3, 20.7_

  - [x] 52.2 Implement the D1 `Database` and migrations
    - Implement a D1-backed `Database` including `batch()`; port existing migrations to D1 and add tables for geographic anchors, `ai_usage` and `ai_cache`
    - _Requirements: 20.1, 20.2_

  - [x]* 52.3 Write differential property test for adapters
    - **Property 41: D1 and SQLite adapters are equivalent**
    - **Validates: Requirements 20.1, 20.2**

  - [x] 52.4 Write Worker handler tests
    - In-process fetch tests against D1 (Miniflare or `@cloudflare/vitest-pool-workers`), no ports, plus a cross-origin CORS test
    - _Requirements: 20.3, 29.5_

- [x] 53. Implement the AI compiler backend
  - [x] 53.1 Implement the usage ledger and budget controls
    - Atomic reserve, settle and release in D1 and SQLite; daily cap, total budget (default 4 USD), env-configured pricing, per-IP rate limit, text-hash cache
    - _Requirements: 26.1, 26.2, 26.3, 26.4, 26.6, 26.7_

  - [ ]* 53.2 Write property test for budget ledger
    - **Property 36: Budget ledger never overspends**
    - **Validates: Requirements 26.2, 26.3, 26.4**

  - [x] 53.3 Implement the OpenAI Responses API compiler
    - Structured JSON output, `OPENAI_MODEL` and `OPENAI_API_KEY` from env, max input and output limits, timeout, one retry, injection-hardened prompt
    - Zod-validate output, drop items lacking a verbatim Source_Span, convert to `RouteDraft`, re-run the validator and clarification generator; never invent landmarks, coordinates, roads, distances or recovery text
    - _Requirements: 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 24.8, 26.5_

  - [x]* 53.4 Write property test for AI grounding and gate
    - **Property 35: AI output cannot bypass the gate and is source-grounded**
    - **Validates: Requirements 24.3, 24.4, 24.5, 24.6**

  - [x] 53.5 Wire dual-compiler selection into `POST /api/compile`
    - Return the draft with a `compiler` field; fall back to the deterministic compiler on offline, no key, over budget, 429, timeout, invalid output or user opt-out
    - _Requirements: 25.1, 25.2, 25.4, 25.5_

  - [x]* 53.6 Write property test for AI fallback
    - **Property 37: AI failures fall back to the deterministic draft**
    - **Validates: Requirements 25.2, 26.4**

  - [x] 53.7 Write mocked and live AI tests
    - Mocked OpenAI tests for schema validation, invalid output, timeout, 429, budget exhaustion and fallback
    - One small live OpenAI test labelled as live and skipped when `OPENAI_API_KEY` is unset
    - _Requirements: 29.2, 29.3_

- [x] 54. Checkpoint — Core geo, Worker and AI backend complete
  - Ensure `vitest --run` passes for `packages/core`, `apps/api` and `apps/worker`
  - Ensure `npx tsc --noEmit` is clean in all packages
  - Commit and push the workstream to the GitHub repository
  - Ask the user if questions arise.

- [x] 55. Implement GPS assistance and anchor authoring in the web app
  - [x] 55.1 Implement the Geolocation_Service
    - Wrap `getCurrentPosition` and `watchPosition`; expose granted, denied, unavailable and poor-accuracy states; stop watching on pause, completion and unmount
    - _Requirements: 22.1, 22.6, 22.8_

  - [x] 55.2 Add anchor authoring to the editor
    - "Use my location", manual coordinates and map pin for start, checkpoints and destination; field-level validation; persist anchors with the draft
    - _Requirements: 21.2, 21.3, 21.4_

  - [x] 55.3 Add traveler GPS assistance to the journey screen
    - Show state, accuracy-aware verdict and distance labelled "straight-line, not walking distance"; advance only on "I'm here"; never send coordinates to the server
    - _Requirements: 22.2, 22.3, 22.4, 22.5, 22.7, 22.8_

  - [x]* 55.4 Write property test for coordinate privacy
    - **Property 39: Traveler requests never contain coordinates**
    - **Validates: Requirements 22.7**

  - [x]* 55.5 Write unit tests for geolocation states and anchor persistence
    - Granted, denied, unavailable, poor accuracy; anchor save and reload
    - _Requirements: 21.2, 22.1_

- [x] 56. Implement map views
  - [x] 56.1 Implement the lazy-loaded Geographic_Map
    - MapLibre GL JS with an OSM-derived style, attribution, anchors, current position, selected checkpoint and dashed straight-line connectors labelled as not roads; no tile prefetch or service-worker caching
    - _Requirements: 23.4, 23.5, 23.6, 23.8_

  - [x] 56.2 Implement the map view switch and fallback
    - Adventure, Geographic and Hybrid views over one shared journey state; Hybrid default when anchors exist; fall back to Adventure_Map on style or tile failure or offline
    - _Requirements: 23.1, 23.2, 23.3, 23.7_

  - [x]* 56.3 Write property test for view switching
    - **Property 38: Switching map views preserves journey state**
    - **Validates: Requirements 23.3**

- [x] 57. Implement offline drafts and queued publication
  - [x] 57.1 Add IndexedDB v3 with drafts
    - Add `drafts` store with autosave and resume after reload; allow create and edit offline
    - _Requirements: 27.1, 27.2_

  - [x] 57.2 Implement the publish queue and sync
    - Queue gated drafts with idempotency keys, replay in order on reconnect, surface version conflicts to the author and keep the draft
    - _Requirements: 27.3, 27.4, 27.5_

  - [x]* 57.3 Write property test for idempotent replay
    - **Property 40: Queued publication is idempotent**
    - **Validates: Requirements 27.3, 27.4**

  - [x] 57.4 Extend the status indicator
    - Separate network, backend reachability and AI availability
    - _Requirements: 27.6_

- [x] 58. Add compiler selection UI
  - Show "AI-assisted", "Compiled on this device" or "Compiled by GhostRoute server (rules)"; add the user toggle to disable AI; apply the same clarification and gate flow to both
  - _Requirements: 25.2, 25.3, 25.4_

- [x] 59. Update visual identity
  - [x] 59.1 Update the home page
    - Replace "It has no GPS" copy with optional GPS assistance; give each "How it works" card its own illustration
    - _Requirements: 28.2, 28.3_

  - [x] 59.2 Style the GPS, map and AI UI
    - Use design-system tokens, AA contrast, icon plus label for status, 44 px targets, reduced-motion support
    - _Requirements: 28.1, 28.4_

- [ ] 60. Checkpoint — Frontend additions complete
  - Ensure `vitest --run` passes for `apps/web` and `packages/core`
  - Ensure `npx tsc --noEmit` is clean in all packages
  - Commit and push the workstream to the GitHub repository
  - Ask the user if questions arise.

- [ ] 61. Verify the additions end to end
  - [ ] 61.1 Write Playwright tests
    - GPS granted, denied, unavailable and inaccurate using geolocation and permissions; map switch keeps progress; map load failure fallback; offline Adventure_Map; offline draft creation and queued publication; 320 px viewport
    - _Requirements: 23.3, 23.7, 27.2, 27.3, 29.1, 29.6_

  - [x] 61.2 Add the client bundle secret check
    - Build `apps/web` and grep `dist` to confirm the `OPENAI_API_KEY` value and name are absent
    - _Requirements: 24.8, 29.4_

- [ ] 62. Checkpoint — Approved additions verified
  - Ensure `vitest --run` and `playwright test` exit with code 0 and record real counts
  - Commit and push the workstream to the GitHub repository
  - Ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP, but each maps to a specific design property and requirements clause
- Property tests use `fast-check` with minimum 100 iterations per property (`numRuns: 100`)
- Each property test references its property number from the design document in a tag comment
- Unit tests use `vitest` and are located alongside the source they test (`*.test.ts`)
- E2E tests use `playwright` and live in `tests/e2e/`
- Checkpoints ensure each workstream is verified before the next begins
- All TypeScript types are derived via `z.infer<>` from Zod schemas in `packages/core` — no duplicate type definitions

- Workstream 9 tasks (51–62) were approved after tasks 1–46 completed. They run before tasks 47–50 through the dependency graph; GPS, maps and AI are optional features and every task keeps the invention boundaries in `product-vision.md`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "3", "4"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["5", "6"] },
    { "id": 3, "tasks": ["7"] },
    { "id": 4, "tasks": ["8.1", "9.1", "10.1", "11"] },
    { "id": 5, "tasks": ["12.1", "12.2", "13.1", "13.2", "13.3", "13.4", "13.5", "13.6", "13.7"] },
    { "id": 6, "tasks": ["14"] },
    { "id": 7, "tasks": ["15.1", "16"] },
    { "id": 8, "tasks": ["17.1", "17.2", "18.1", "18.2", "18.3", "19.1", "19.2"] },
    { "id": 9, "tasks": ["20.1", "20.2", "20.3"] },
    { "id": 10, "tasks": ["21"] },
    { "id": 11, "tasks": ["22", "23"] },
    { "id": 12, "tasks": ["24.1", "25.1", "26.1", "27.1"] },
    { "id": 13, "tasks": ["28.1", "28.2", "29.1", "30.1", "30.2"] },
    { "id": 14, "tasks": ["31"] },
    { "id": 15, "tasks": ["32.1", "32.2", "33.1", "33.2", "34.1", "35", "36"] },
    { "id": 16, "tasks": ["37"] },
    { "id": 17, "tasks": ["38", "39"] },
    { "id": 18, "tasks": ["40"] },
    { "id": 19, "tasks": ["41"] },
    { "id": 20, "tasks": ["42", "43", "44"] },
    { "id": 21, "tasks": ["45"] },
    { "id": 22, "tasks": ["46"] },
    { "id": 23, "tasks": ["51.1", "52.1", "53.1"] },
    { "id": 24, "tasks": ["51.2", "51.3", "51.4", "52.2", "53.2", "53.3"] },
    { "id": 25, "tasks": ["52.3", "52.4", "53.4", "53.5"] },
    { "id": 26, "tasks": ["53.6", "53.7"] },
    { "id": 27, "tasks": ["54"] },
    { "id": 28, "tasks": ["55.1", "56.1", "57.1", "58", "59.1"] },
    { "id": 29, "tasks": ["55.2", "55.3", "57.2"] },
    { "id": 30, "tasks": ["56.2", "57.4", "59.2"] },
    { "id": 31, "tasks": ["55.4", "55.5", "56.3", "57.3"] },
    { "id": 32, "tasks": ["60"] },
    { "id": 33, "tasks": ["61.1", "61.2"] },
    { "id": 34, "tasks": ["62"] },
    { "id": 35, "tasks": ["47", "48"] },
    { "id": 36, "tasks": ["49"] },
    { "id": 37, "tasks": ["50"] }
  ]
}
```
