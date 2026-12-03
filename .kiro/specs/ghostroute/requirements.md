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
