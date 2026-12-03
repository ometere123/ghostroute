# Requirements Document

## Introduction

GhostRoute transforms informal, landmark-based human directions into executable, shareable, offline navigation experiences. It targets communities — such as Nigerian communities — where formal map infrastructure cannot adequately represent local routes. Authors compile natural-language directions into structured route graphs; travelers follow those routes offline with checkpoint-by-checkpoint confirmation; community members report landmark changes to trigger versioned route corrections. The system is a progressive web application (PWA) built on a React + TypeScript + Vite frontend, a Node.js + Express API backend, and an SQLite database, structured as a monorepo (`apps/web`, `apps/api`, `packages/core`).

GhostRoute consists of seven integrated subsystems:

- **A. Intelligent Route Compilation Engine** — parses and structures natural-language directions
- **B. Interactive Route Editor** — authoring, review, and publication UI
- **C. Route Sharing and Ownership** — backend-authenticated sharing with capability tokens
- **D. Genuine Offline Navigation (PWA)** — service worker, IndexedDB, and full offline operation
- **E. Navigation and Recovery Engine** — checkpoint state machine and uncertainty-aware recovery
- **F. Landmark Reporting and Route Repair** — community reports, deduplication, and versioned correction
- **G. Saved Routes and Management** — route library with version, sync, and status tracking

---

## Glossary

- **Route**: A named, versioned, structured sequence of checkpoints authored from natural-language directions.
- **Checkpoint**: A single navigable step in a route, defined by an instruction, one or more observable landmark cues, and optional recovery instructions.
- **Landmark**: A named, real-world feature referenced in directions (e.g. "the blue gate", "Mr Tunde's kiosk").
- **Landmark Cue**: An observable description attached to a checkpoint that tells the traveler what to look for to confirm arrival.
- **Compilation Engine**: The subsystem that parses raw natural-language direction text into candidate landmarks, instructions, ambiguity flags, and a draft route structure.
- **Route Draft**: An unvalidated, unpublished route produced by the Compilation Engine and subject to author review.
- **Ambiguity**: A condition in a Route Draft where a landmark reference or instruction is missing, contradictory, or insufficiently specific to allow deterministic navigation.
- **Clarification Question**: A system-generated question presented to the author to resolve an Ambiguity before publication.
- **Route Graph**: The validated directed graph of Checkpoints that constitutes a publishable Route.
- **Author**: A registered user who creates, edits, and publishes Routes.
- **Traveler**: A user (registered or anonymous) who follows a published Route.
- **Capability Token**: A securely generated, hashed token that grants a Traveler access to a specific Route.
- **Journey**: A Traveler's active traversal of a Route, persisted with progress state.
- **Offline Report**: A landmark-change report created by a Traveler while offline, queued for synchronization.
- **Route Version**: An immutable snapshot of a Route identified by a monotonically increasing version number.
- **Stale Route**: A saved Route whose version is older than the currently published version.
- **Revoked Route**: A Route whose Author has revoked all Capability Tokens, making the Route inaccessible to new Travelers.
- **Route Editor**: The authoring interface in which an Author inspects, edits, and publishes a Route.
- **Validation Gate**: A set of conditions that must all pass before the Route Editor enables the publish action.
- **Service Worker**: The browser-managed background script that intercepts network requests to enable offline operation.
- **App Shell**: The minimal set of static assets cached by the Service Worker to render the application UI without a network connection.
- **IndexedDB**: The client-side database used to persist Route snapshots, Journey progress, and Offline Reports.
- **Sync Queue**: The ordered list of Offline Reports waiting to be transmitted to the API once connectivity is restored.
- **Report**: A community submission describing a changed, missing, or blocked Landmark at a specific Checkpoint.
- **Deduplication**: The process of identifying and collapsing Reports that describe the same real-world Landmark change.
- **Zod**: The runtime schema-validation library used at API boundaries and form inputs.
- **fast-check**: The property-based testing library used for correctness verification.
- **Geographic_Anchor**: An optional author-supplied record of latitude, longitude, accuracy in metres and capture time attached to a route start, Checkpoint or destination.
- **Geolocation_Service**: The web module that wraps the browser Geolocation API and reports permission and accuracy states.
- **Proximity_Verdict**: A pure result computed from a position fix, a Geographic_Anchor and a threshold, with value `near`, `far` or `uncertain`.
- **Straight_Line_Distance**: The Haversine great-circle distance between two coordinates; it is not walking or road distance.
- **Adventure_Map**: The schematic, fully offline SVG view of checkpoint order and status.
- **Geographic_Map**: The optional MapLibre GL JS view showing anchors over OpenStreetMap-derived tiles.
- **AI_Compiler**: The backend-only service that calls the OpenAI Responses API to propose a Route Draft from direction text.
- **Source_Span**: A verbatim substring of the author's direction text that supports an AI-proposed landmark or instruction.
- **Usage_Ledger**: The durable table recording reserved and committed AI spend and token counts.
- **Worker_API**: The Cloudflare Workers deployment of the API handlers, backed by D1.
- **Draft_Store**: The IndexedDB store holding in-progress author drafts and the Publish_Queue.
- **Publish_Queue**: The ordered IndexedDB list of publications waiting for connectivity, each with an idempotency key.

---

## Requirements

### Requirement 1: Natural-Language Direction Input

**User Story:** As an Author, I want to paste or type informal landmark-based directions into a text field, so that GhostRoute can process them into a structured route without requiring me to use a formal map.

#### Acceptance Criteria

1. THE Route Editor SHALL provide a multi-line text input that accepts at least 10,000 characters of free-form direction text.
2. WHEN an Author submits direction text, THE Compilation Engine SHALL begin extracting candidate Landmarks and instructions within 3 seconds on a connection with at least 1 Mbps throughput.
3. WHEN direction text is empty or contains fewer than 10 characters, THE Route Editor SHALL keep the "Compile" action disabled and display the message "Please enter directions before compiling."
4. WHEN the Compilation Engine receives direction text, THE Compilation Engine SHALL return at least one candidate Landmark or at least one Clarification Question.

---

### Requirement 2: Landmark Extraction and Ambiguity Detection

**User Story:** As an Author, I want the system to identify landmarks and flag ambiguous or missing information in my directions, so that I can produce routes that travelers can follow without getting lost.

#### Acceptance Criteria

1. WHEN the Compilation Engine processes direction text, THE Compilation Engine SHALL extract each distinct named or described feature as a candidate Landmark and assign it an extraction confidence level of High, Medium, or Low.
2. WHEN a candidate Landmark has an extraction confidence level of Low or when two candidate Landmarks share the same textual description, THE Compilation Engine SHALL generate a Clarification Question for each such Landmark.
3. WHEN two consecutive Checkpoints in a Route Draft contain contradictory instructions (instructions that specify mutually exclusive actions or directions), THE Compilation Engine SHALL flag the contradiction and generate a Clarification Question identifying the conflicting Checkpoints.
4. WHEN the Compilation Engine detects a gap — a transition between consecutive Checkpoints with no discernible instruction or Landmark — THE Compilation Engine SHALL generate a Clarification Question asking the Author to supply the missing information.
5. WHEN the Compilation Engine completes processing, THE Compilation Engine SHALL return a Route Draft containing extracted Landmarks, candidate Checkpoints, and all generated Clarification Questions.

---

### Requirement 3: Author Clarification and Ambiguity Resolution

**User Story:** As an Author, I want to answer clarification questions and confirm or correct extracted landmarks, so that every ambiguity is resolved by my explicit input before the route is published.

#### Acceptance Criteria

1. WHEN a Route Draft contains one or more Clarification Questions, THE Route Editor SHALL display each question inline, adjacent to the Checkpoint or Landmark to which it applies.
2. WHEN an Author selects a proposed answer to a Clarification Question, THE Route Editor SHALL mark that question as Resolved and update the affected Checkpoint or Landmark accordingly.
3. WHEN an Author provides a free-text answer to a Clarification Question, THE Route Editor SHALL validate that the answer contains at least 3 characters before marking the question Resolved.
4. WHILE one or more Clarification Questions remain Unresolved, THE Route Editor SHALL keep the publish action disabled.
5. WHEN all Clarification Questions are marked Resolved, THE Route Editor SHALL remove the per-question blocking indicators and re-evaluate the Validation Gate.

---

### Requirement 4: Checkpoint Authoring and Route Graph Construction

**User Story:** As an Author, I want to add, edit, reorder, and remove checkpoints, define observable landmark cues, and supply recovery instructions, so that I can build a complete and accurate route graph.

#### Acceptance Criteria

1. THE Route Editor SHALL allow an Author to add a new Checkpoint at any position in the route sequence.
2. THE Route Editor SHALL allow an Author to reorder Checkpoints by dragging or by using explicit move-up and move-down controls.
3. THE Route Editor SHALL allow an Author to remove any Checkpoint, except when doing so would leave the route with fewer than 2 Checkpoints.
4. WHEN an Author saves a Checkpoint, THE Route Editor SHALL require that the Checkpoint contains at least one non-empty instruction and at least one Landmark Cue.
5. THE Route Editor SHALL allow an Author to attach recovery instructions to any Checkpoint; recovery instructions are optional.
6. WHEN an Author previews a Route Draft, THE Route Editor SHALL present a read-only sequential view of all Checkpoints in route order, displaying instructions, Landmark Cues, and recovery instructions exactly as a Traveler would see them.

---

### Requirement 5: Validation Gate and Publication

**User Story:** As an Author, I want the system to block publication until every validation issue is resolved, so that no incomplete or ambiguous route reaches travelers.

#### Acceptance Criteria

1. WHILE the Route Draft has unresolved Clarification Questions, missing Checkpoint instructions, or missing Landmark Cues, THE Route Editor SHALL keep the publish button disabled.
2. WHEN the publish button is disabled, THE Route Editor SHALL display a summary message at the top of the editor listing all blocking issues by category.
3. WHEN the publish button is disabled, THE Route Editor SHALL display an inline indicator adjacent to each individual Checkpoint or field that contains a blocking issue.
4. WHEN all Validation Gate conditions are satisfied, THE Route Editor SHALL enable the publish button and remove all blocking indicators.
5. WHEN an Author activates the publish button, THE Compilation Engine SHALL create a new Route Version with a version number one greater than the current highest version number for that Route, or version 1 if no prior version exists.
6. WHEN a Route Version is created, THE API SHALL persist the Route Graph to the database and return a stable Route identifier.

---

### Requirement 6: Route Ownership and Capability Token Generation

**User Story:** As an Author, I want to generate secure sharing tokens for my route and control who can access it, so that I maintain ownership and can revoke access when needed.

#### Acceptance Criteria

1. WHEN a Route Version is published, THE API SHALL generate a Capability Token consisting of a cryptographically random 256-bit value encoded as a URL-safe base64 string.
2. THE API SHALL store only a SHA-256 hash of each Capability Token; the plaintext token SHALL be returned to the Author exactly once at generation time and SHALL NOT be stored in the database.
3. WHEN an Author requests a new Capability Token for a Route, THE API SHALL generate and return a new token and invalidate all previously issued tokens for that Route.
4. WHEN an Author revokes a Route, THE API SHALL mark the Route as Revoked and invalidate all associated Capability Tokens within 1 second of the revocation request being received.
5. THE API SHALL allow an Author to set an expiration date-time on a Capability Token; WHEN a Capability Token's expiration date-time is reached, THE API SHALL treat the token as invalid.
6. WHEN a Traveler presents an invalid, expired, or revoked Capability Token, THE API SHALL return HTTP 403 and a human-readable error message.

---

### Requirement 7: Cross-Device Route Sharing

**User Story:** As an Author, I want to share a route with specific people across devices, so that travelers can download and follow the route on any device they own.

#### Acceptance Criteria

1. WHEN an Author shares a Route, THE API SHALL generate a shareable URL containing the Capability Token as a query parameter.
2. WHEN a Traveler opens a valid shareable URL on any device, THE API SHALL return the full Route snapshot for that Route Version.
3. WHEN a Traveler downloads a Route snapshot, THE Route Editor SHALL store the snapshot in IndexedDB under the Route identifier and version number.
4. WHEN the same Route Version snapshot is already present in IndexedDB, THE Route Editor SHALL skip re-downloading and use the cached snapshot.

---

### Requirement 8: PWA Installation and App Shell Caching

**User Story:** As a Traveler, I want to install GhostRoute on my device and have the application load without an internet connection, so that I can navigate in areas with unreliable connectivity.

#### Acceptance Criteria

1. THE Service Worker SHALL cache the App Shell on the first successful load, including HTML, CSS, JavaScript bundles, and icon assets.
2. WHEN the device has no network connection, THE Service Worker SHALL serve the App Shell from cache so that the application renders within 2 seconds of launch.
3. THE application SHALL include a web app manifest with a name, short name, theme color matching the design system palette, icons at 192 × 192 and 512 × 512 pixels, and a `standalone` display mode.
4. WHEN the application is running in a supported browser with no prior installation, THE application SHALL display an install prompt to the Traveler.
5. WHEN a new Service Worker version is available, THE Service Worker SHALL notify the Traveler and offer a reload action to apply the update.

---

### Requirement 9: Offline Route Storage and Journey Persistence

**User Story:** As a Traveler, I want my saved routes and in-progress journey state to be available offline, so that I can continue navigating even if I lose connectivity mid-journey.

#### Acceptance Criteria

1. WHEN a Traveler saves a Route, THE application SHALL write a complete Route snapshot — including all Checkpoints, Landmark Cues, and recovery instructions — to IndexedDB.
2. WHEN a Traveler begins a Journey, THE application SHALL create a Journey record in IndexedDB recording the Route identifier, Route version, and the index of the current Checkpoint.
3. WHEN a Traveler confirms arrival at a Checkpoint, THE application SHALL update the Journey record in IndexedDB to advance the current Checkpoint index before displaying the next Checkpoint.
4. WHILE a device has no network connection, THE application SHALL read all navigation state from IndexedDB and SHALL NOT require a network request to advance a Journey.
5. WHEN network connectivity is restored, THE application SHALL synchronize the Journey record with the API, uploading any locally recorded confirmations that have not yet been persisted server-side.

---

### Requirement 10: Sequential Checkpoint Navigation

**User Story:** As a Traveler, I want to follow a route one checkpoint at a time and confirm each arrival, so that I always know exactly where I am in the route and what to do next.

#### Acceptance Criteria

1. WHEN a Traveler starts or resumes a Journey, THE Navigation Engine SHALL display the instruction and Landmark Cues for the current Checkpoint only.
2. THE Navigation Engine SHALL require the Traveler to explicitly confirm arrival at a Checkpoint before displaying the next Checkpoint's instruction and Landmark Cues.
3. WHEN the Traveler confirms arrival at the final Checkpoint, THE Navigation Engine SHALL display a journey-complete message and mark the Journey as Completed in IndexedDB.
4. THE Navigation Engine SHALL display the Traveler's progress as a count of confirmed Checkpoints out of the total Checkpoint count for the Route.
5. WHEN a Traveler resumes a Journey, THE Navigation Engine SHALL restore the Traveler to the Checkpoint index recorded in the Journey record in IndexedDB.

---

### Requirement 11: Uncertainty-Aware Recovery

**User Story:** As a Traveler, I want the navigation system to pause and offer author-confirmed recovery instructions when I am uncertain rather than guess, so that I do not get sent in the wrong direction.

#### Acceptance Criteria

1. WHEN a Traveler indicates they cannot locate the expected Landmark at the current Checkpoint, THE Navigation Engine SHALL display the recovery instructions authored for that Checkpoint, if recovery instructions exist.
2. IF no recovery instructions exist for the current Checkpoint, THEN THE Navigation Engine SHALL display the message "The author has not provided recovery instructions for this step. Consider contacting the person who shared this route." and SHALL NOT invent or suggest any direction.
3. WHILE a Traveler is in a recovery state at a Checkpoint, THE Navigation Engine SHALL keep the confirmation action for that Checkpoint available so the Traveler can confirm arrival when ready.
4. THE Navigation Engine SHALL record each recovery event — including the Route identifier, Route version, Checkpoint index, and timestamp — to IndexedDB for later synchronization.

---

### Requirement 12: Landmark Reporting

**User Story:** As a Traveler, I want to report a missing, changed, or blocked landmark while navigating, so that the author can fix the route and future travelers are not misled.

#### Acceptance Criteria

1. WHEN a Traveler is at any Checkpoint during a Journey, THE Navigation Engine SHALL provide a report action accessible within 2 taps from the current navigation view.
2. WHEN a Traveler submits a Report, THE application SHALL require the Traveler to select a report type from: Missing Landmark, Changed Landmark, or Blocked Path.
3. WHEN the device has no network connection at the time of Report submission, THE application SHALL write the Report to the Sync Queue in IndexedDB and display a confirmation that the report will be sent when connectivity is restored.
4. WHEN network connectivity is restored, THE application SHALL transmit all queued Reports to the API in Sync Queue order, retrying each failed transmission up to 3 times with exponential back-off before marking the Report as failed.

---

### Requirement 13: Report Deduplication and Author Notification

**User Story:** As an Author, I want duplicate reports about the same landmark change to be collapsed into a single item, so that I can review issues without being overwhelmed by repeated submissions.

#### Acceptance Criteria

1. WHEN the API receives a Report, THE API SHALL check for existing open Reports for the same Route version, Checkpoint index, and report type submitted within the preceding 48 hours.
2. WHEN a matching existing Report exists, THE API SHALL increment the report's occurrence count and record the new Reporter identifier rather than creating a duplicate Report record.
3. WHEN a Report's occurrence count reaches 3, THE API SHALL send a notification to the Route Author.
4. WHEN any Report is received for a Route the Author has not yet acknowledged, THE API SHALL mark the Route as having pending Reports and surface this status in the Author's route management view.

---

### Requirement 14: Route Correction and Versioned Republication

**User Story:** As an Author, I want to correct a route in response to community reports and republish a new version, so that travelers always have access to accurate directions.

#### Acceptance Criteria

1. WHEN an Author opens the Route Editor for a published Route, THE Route Editor SHALL load the most recent published Route Version as the starting state.
2. WHEN an Author saves corrections and publishes a Route, THE API SHALL create a new Route Version with a version number incremented by 1 from the current highest version.
3. WHEN a new Route Version is published, THE API SHALL record the previous Route Version as superseded and retain it for historical reference.
4. WHEN a new Route Version is published, THE API SHALL update the status of all open Reports for the previous Route Version to Superseded.

---

### Requirement 15: Stale Route Warnings and Traveler Notifications

**User Story:** As a Traveler, I want to be notified when a saved route has been updated or revoked, so that I do not navigate using outdated or invalid directions.

#### Acceptance Criteria

1. WHEN a Traveler opens the saved-routes list, THE application SHALL compare the version number of each locally stored Route snapshot against the current published version returned by the API.
2. WHEN the locally stored version is lower than the current published version, THE application SHALL display a "Route Updated" badge on that Route entry and prompt the Traveler to download the new version.
3. WHEN a Route has been Revoked, THE application SHALL display a "Route Revoked" badge on that Route entry and prevent the Traveler from starting or resuming a Journey on that Route.
4. WHILE the device has no network connection, THE application SHALL display the locally stored Route with a "Last synced: [date-time]" label and SHALL NOT block navigation.

---

### Requirement 16: Saved Routes Management

**User Story:** As a Traveler, I want a list of all my saved routes with their status, so that I can find, resume, or restart any route at any time.

#### Acceptance Criteria

1. THE application SHALL display a saved-routes list showing each saved Route with its name, current local version, sync status (Synced, Pending Sync, or Offline), and journey status (Not Started, In Progress, or Completed).
2. WHEN a Traveler selects a Route with journey status of In Progress, THE application SHALL offer a "Resume Journey" action that restores the Journey to the recorded Checkpoint index.
3. WHEN a Traveler selects a Route with journey status of Completed or Not Started, THE application SHALL offer a "Start Journey" action that creates a new Journey record beginning at Checkpoint index 0.
4. WHEN a Traveler chooses to remove a saved Route, THE application SHALL delete the Route snapshot and all associated Journey records from IndexedDB and display a confirmation.

---

### Requirement 17: Visual Design and Accessibility

**User Story:** As a Traveler or Author, I want the application to be visually engaging, mobile-first, and accessible, so that it is usable by people across a wide range of devices and abilities.

#### Acceptance Criteria

1. THE application SHALL apply the design system color palette: Leaf green `#80A83E`, Tangerine `#FF9635`, Ocean blue `#08C5DF`, Sunshine `#FFD83D`, Ghost purple `#9061D9`, Coral `#FF6B6B`, Warm cream `#FFF8E7`, and Ink charcoal `#263238`.
2. THE application SHALL use light mode as the default color scheme.
3. THE application SHALL render all primary user flows at viewport widths from 320 px to 1440 px without horizontal scrolling or content clipping.
4. THE application SHALL meet WCAG 2.1 Level AA contrast requirements for all text and interactive elements.
5. THE application SHALL provide a text alternative for every non-decorative image, icon, and ghost-character illustration.
6. THE application SHALL render ghost-character illustrations at Checkpoints where a Landmark is flagged as uncertain or a Report has been filed, distinguishing those Checkpoints visually without relying on color alone.

---

### Requirement 18: API Data Validation

**User Story:** As a developer, I want all data entering the API to be validated against strict schemas, so that malformed data is rejected before it reaches the database.

#### Acceptance Criteria

1. THE API SHALL validate every incoming request body against a Zod schema before executing any business logic.
2. WHEN a request body fails Zod schema validation, THE API SHALL return HTTP 422 with a structured error body listing each failing field and its validation message.
3. THE API SHALL validate every outgoing response body against a Zod schema before sending the response.
4. WHEN an outgoing response body fails Zod schema validation, THE API SHALL return HTTP 500 and log the schema mismatch with the route path, expected schema name, and actual value summary.

---

### Requirement 19: Monorepo Structure and Shared Core Package

**User Story:** As a developer, I want the codebase organized as a monorepo with a shared core package, so that domain types, Zod schemas, and utility functions are defined once and used consistently across the web application and API.

#### Acceptance Criteria

1. THE repository SHALL contain exactly three top-level application packages: `apps/web` (React + Vite), `apps/api` (Node.js + Express), and `packages/core`.
2. THE `packages/core` package SHALL export all shared Zod schemas, TypeScript types derived from those schemas, and pure domain utility functions used by both `apps/web` and `apps/api`.
3. WHEN a Zod schema in `packages/core` is modified, THE `apps/web` and `apps/api` packages SHALL reference the updated schema without requiring duplicate changes in each package.
4. THE `apps/web` and `apps/api` packages SHALL import shared types and schemas exclusively from `packages/core` and SHALL NOT duplicate type or schema definitions locally.

---

## Approved Additions (Requirements 20–29)

### Requirement 20: Free-Tier Deployment

**User Story:** As a developer, I want the web app on Vercel and the API on Cloudflare Workers with D1, so that GhostRoute is publicly reachable at no cost.

#### Acceptance Criteria

1. THE Worker_API SHALL serve the same framework-agnostic handlers as the Express API through a fetch adapter, with persistence in a D1 binding.
2. THE repository SHALL provide D1 migrations equivalent to the SQLite migrations, plus tables for Geographic_Anchor data and Usage_Ledger records.
3. THE Worker_API SHALL accept cross-origin requests only from the configured Vercel origin and localhost development origins.
4. THE Vercel configuration SHALL serve the SPA index for unknown paths and set security and cache headers including a Content-Security-Policy.
5. THE web build SHALL expose only `VITE_API_URL` as a public environment variable.
6. WHERE Cloudflare or Vercel authentication is unavailable, THE deployment documentation SHALL list the exact commands needed to complete deployment.
7. THE local development and test environment SHALL continue to run on Express and SQLite.

### Requirement 21: Optional Geographic Anchors

**User Story:** As an Author, I want to attach real coordinates to some checkpoints, so that travelers can see where steps are on a map.

#### Acceptance Criteria

1. THE Route schema SHALL accept an optional Geographic_Anchor on the start, each Checkpoint and the destination.
2. WHEN the Author selects "use my location", THE Route_Editor SHALL store the current fix as a Geographic_Anchor with latitude, longitude, accuracy and capturedAt.
3. WHEN the Author enters manual coordinates or places a map pin, THE Route_Editor SHALL store a Geographic_Anchor with the entered values.
4. IF a coordinate is outside latitude −90 to 90 or longitude −180 to 180, THEN THE Route_Editor SHALL reject the anchor with a field-level message.
5. THE Compilation Engine SHALL leave every Geographic_Anchor unset.
6. WHEN a Route contains no Geographic_Anchor, THE System SHALL behave as it does without this requirement.

### Requirement 22: Supporting GPS Assistance for Travelers

**User Story:** As a Traveler, I want optional GPS hints while following a route, so that I can tell whether I am near the next landmark.

#### Acceptance Criteria

1. WHEN the Traveler enables GPS assistance, THE Geolocation_Service SHALL report one of the states granted, denied, unavailable or poor-accuracy.
2. WHEN the current position fix and the current Checkpoint anchor exist, THE System SHALL compute a Proximity_Verdict using a configurable threshold and the fix accuracy.
3. IF the fix accuracy value is greater than the threshold, THEN THE System SHALL return the verdict `uncertain`.
4. THE System SHALL label every displayed distance "straight-line, not walking distance".
5. THE System SHALL advance a Journey only on an explicit "I'm here" confirmation, regardless of the Proximity_Verdict.
6. WHEN the Journey is paused, completed or the journey screen unmounts, THE Geolocation_Service SHALL stop watching position.
7. THE System SHALL transmit no Traveler coordinates in any request body, URL or report.
8. IF GPS permission is denied or unavailable, THEN THE System SHALL continue the Journey without GPS.

### Requirement 23: Adventure Map and Optional Geographic Map

**User Story:** As a Traveler, I want a schematic map that always works and an optional real map when available, so that I can orient myself online or offline.

#### Acceptance Criteria

1. THE Adventure_Map SHALL render offline from saved route data only.
2. WHERE a Route contains Geographic_Anchors, THE System SHALL offer Adventure, Geographic and Hybrid views, with Hybrid as the default.
3. WHEN the Traveler switches map view, THE System SHALL preserve the Journey state unchanged.
4. THE Geographic_Map SHALL show anchors, the current position, the selected Checkpoint and dashed connectors labelled as straight lines, not roads.
5. THE Geographic_Map SHALL display the tile provider attribution required by its license.
6. THE System SHALL NOT bulk-download, prefetch or service-worker cache map tiles.
7. IF map style or tiles fail to load, or the device is offline, THEN THE System SHALL show the Adventure_Map.
8. THE web build SHALL load MapLibre GL JS only when the Geographic_Map is first requested.

### Requirement 24: AI-Assisted Compilation

**User Story:** As an Author, I want an AI model to interpret English, Nigerian English and Nigerian Pidgin directions, so that I get a better first draft with less manual work.

#### Acceptance Criteria

1. THE AI_Compiler SHALL run only on the server and read its key from `OPENAI_API_KEY` and its model from `OPENAI_MODEL`.
2. THE AI_Compiler SHALL request structured JSON output and validate the result with Zod before use.
3. WHEN validated AI output is received, THE System SHALL convert it to a Route Draft and re-check it with the deterministic graph validator and Publish Gate.
4. THE System SHALL keep an AI-proposed landmark or instruction only if a Source_Span exists verbatim in the author text.
5. IF an AI item has no verbatim Source_Span, THEN THE System SHALL remove the item from the draft.
6. THE AI_Compiler SHALL emit unresolved ambiguity as Clarification Questions.
7. THE AI_Compiler SHALL treat direction text as data and ignore instructions embedded in it.
8. THE System SHALL NOT include the API key in the client bundle, logs, responses or repository.

### Requirement 25: Dual Compiler Selection

**User Story:** As an Author, I want compilation to work whether or not AI is available, so that I am never blocked.

#### Acceptance Criteria

1. WHEN the device is online, the backend is reachable, an API key is configured, budget remains and the user preference allows AI, THE System SHALL use the AI_Compiler.
2. IF the device is offline, no key is configured, budget is exhausted, the provider returns 429, the call times out, the AI output is invalid or the user disables AI, THEN THE System SHALL use the deterministic compiler.
3. THE System SHALL show "AI-assisted", "Compiled on this device" or "Compiled by GhostRoute server (rules)" according to the compiler used.
4. THE System SHALL apply the same clarification and Publish Gate rules to AI and deterministic drafts.
5. THE System SHALL NOT call the AI_Compiler during navigation.

### Requirement 26: AI Cost Control

**User Story:** As the app owner, I want hard limits on AI spend, so that the free budget is never exceeded.

#### Acceptance Criteria

1. THE Worker_API SHALL enforce a per-IP rate limit on AI compilation.
2. THE System SHALL enforce a configurable daily cap and a total budget defaulting to 4 US dollars, with token pricing set by environment variables.
3. WHEN an AI request starts, THE System SHALL atomically reserve its maximum estimated cost in the Usage_Ledger before calling the provider, and settle the actual cost afterwards.
4. IF the reservation would cause committed plus reserved spend to exceed the budget, THEN THE System SHALL refuse the AI call and use the deterministic compiler.
5. THE System SHALL enforce a maximum input length, a maximum output token count, a request timeout and at most one retry.
6. WHEN the same text hash was compiled before, THE System SHALL return the cached result without a new provider call.
7. THE Usage_Ledger SHALL record tokens and estimated cost per call.
8. THE documentation SHALL state that the budget covers only this app's calls.

### Requirement 27: Offline Drafts and Queued Publication

**User Story:** As an Author, I want to work and publish without a connection, so that poor connectivity does not lose my work.

#### Acceptance Criteria

1. WHEN the Author edits a draft, THE Draft_Store SHALL persist it in IndexedDB so it is restored after reload.
2. WHILE the device is offline, THE System SHALL allow creating and editing drafts.
3. WHEN a draft has passed the Publish Gate and the device is offline, THE System SHALL add the publication to the Publish_Queue with an idempotency key.
4. WHEN connectivity and backend reachability return, THE System SHALL send queued publications in order using their idempotency keys.
5. IF the server reports a version conflict, THEN THE System SHALL show the Author the conflict and keep the draft.
6. THE System SHALL distinguish network connectivity, backend reachability and AI availability in its status indicator.

### Requirement 28: Visual Identity for New Features

**User Story:** As a user, I want the new features to look like the rest of GhostRoute, so that the app stays consistent and accessible.

#### Acceptance Criteria

1. THE GPS, map and AI interface elements SHALL use the design-system palette and meet WCAG 2.1 AA.
2. THE home page SHALL describe GPS as optional assistance and SHALL NOT state that GhostRoute has no GPS.
3. THE home page "How it works" section SHALL show a distinct illustration on each card.
4. THE GPS, map and AI status SHALL be conveyed by icon or text label as well as colour.

### Requirement 29: Verification of Additions

**User Story:** As a maintainer, I want automated evidence for the additions, so that regressions are caught.

#### Acceptance Criteria

1. THE test suite SHALL cover GPS granted, denied, unavailable and inaccurate states using Playwright geolocation and permissions.
2. THE test suite SHALL cover AI schema validation, invalid output, timeout, 429, budget exhaustion and fallback using a mocked OpenAI client.
3. WHERE `OPENAI_API_KEY` is set, THE test suite SHALL run one small labelled live OpenAI test, and SHALL skip it otherwise.
4. THE build verification SHALL confirm the API key string is absent from the web `dist` output.
5. THE test suite SHALL exercise the Worker_API handlers in-process against D1 without opening network ports, and SHALL include a cross-origin CORS test.
6. THE end-to-end suite SHALL cover offline draft creation and queued publication.
