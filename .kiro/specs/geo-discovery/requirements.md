# Requirements Document

## Introduction

geo-discovery is additive to the completed `ghostroute` spec (Requirements 1 to 29, Properties 1 to 41), which stays unchanged. It adds a map-first homepage, provider-backed search and routing (Geoapify, through the Worker_API only), three entry workflows that converge on the existing Route Draft, Route_Editor, Validation Gate, Adventure_Map, navigation, offline, sharing, reporting and versioning, a local-only demo, and author-credential recovery for publish replays.

The invention boundaries in `.kiro/steering/product-vision.md` still hold. Provider data is allowed when labelled with its provenance. Fabricated geography, distances, roads and landmarks remain forbidden. New correctness properties start at Property 42.

Cross-document item: `.kiro/steering/product-vision.md` currently says GhostRoute has "no geocoding, GPS routing" and is "not a generic map app". Requirement 21 requires updating that wording. Nothing in `.kiro/specs/ghostroute/` is modified.

## Glossary

- **Home_Map**: The interactive MapLibre and OpenFreeMap map shown as the first screen of the Web_App.
- **Web_App**: The GhostRoute React PWA in `apps/web`.
- **Worker_API**: The Cloudflare Worker and D1 deployment of the shared API handlers. Express and SQLite provide the same behavior in local dev.
- **Geo_Provider**: Geoapify, reached only through the Worker_API (or Express in dev).
- **Geo_Proxy**: The Worker_API endpoints that forward validated requests to the Geo_Provider for autocomplete, places, reverse geocoding and routing.
- **Place_Candidate**: One result from search or landmark lookup, with a label, a coordinate and a place type.
- **Selected_Place**: A Place_Candidate the user has explicitly confirmed after seeing it on the Home_Map.
- **Coordinate**: A GhostRoute `{lat, lng}` pair.
- **Provider_Coordinate**: A Geo_Provider `[lon, lat]` pair.
- **Provenance**: The origin of a coordinate or instruction, one of `provider`, `user-confirmed`, `ai-extracted`, `unresolved`.
- **Routed_Path**: Geometry, distance and duration returned by the Geo_Provider routing call for a walk or drive mode.
- **Schematic_Connector**: A dashed straight line between anchors, labelled "not roads".
- **Stale_Geometry**: A stored Routed_Path whose checkpoints or anchors have changed since it was calculated.
- **Quota_Counter**: The daily Geo_Provider call counter stored in D1 or SQLite.
- **Geo_Draft**: A Route Draft created from a Routed_Path (Workflow A) or from written directions plus a geographic context (Workflow B).
- **Workflow_A**: Convert a calculated route into a Geo_Draft.
- **Workflow_B**: Convert written directions plus a geographic context into a Geo_Draft.
- **Workflow_C**: Open a shared route.
- **Demo_Journey**: The one-click, local, synthetic route with fixed fixtures.
- **Author_Secret**: A client-generated random secret from which the author credential is derived.
- **Author_Secret_Hash**: The SHA-256 hash of the Author_Secret.
- **Idempotency_Key**: The existing key sent with a publish request.
- **Location_Consent**: The user's explicit, per-use permission to use the device position.
- **Attribution**: The Geo_Provider and map data credit text required for display.

(Terms defined in the ghostroute spec, such as Route Draft, Checkpoint, Validation Gate, Route_Editor, Adventure_Map, Geographic_Map, Geographic_Anchor, Capability Token, Draft_Store, Publish_Queue and AI_Compiler, keep their meanings.)

## Requirements

### Requirement 1: Map-first homepage

**User Story:** As a first-time visitor, I want to see an interactive map and clear actions, so that I know how to start without reading instructions.

#### Acceptance Criteria

1. WHEN a visitor opens the root URL, THE Web_App SHALL render the Home_Map with the illustrated GhostRoute identity and the design-system palette.
2. THE Web_App SHALL show six primary actions on the home screen: "Where are you going?", "Use my location", "Convert written directions", "Try a demo", "Open a shared route" and "Saved routes".
3. WHEN a visitor activates any primary action, THE Web_App SHALL perform that action or navigate to its screen.
4. THE Web_App SHALL show secondary controls only after the visitor opens the related panel (progressive disclosure).
5. WHILE the viewport width is between 320 px and 1440 px, THE Web_App SHALL render the home screen without horizontal scroll or clipped controls.
6. IF the Home_Map tiles fail to load or the browser lacks WebGL, THEN THE Web_App SHALL show a text message that the map is unavailable and keep the six primary actions usable.
7. IF a list on the home screen has no items, THEN THE Web_App SHALL show a message that states the reason and offers a working action, and SHALL NOT show placeholder content.

### Requirement 2: Optional current location

**User Story:** As a traveler, I want to share my location only when I choose, so that my position stays private.

#### Acceptance Criteria

1. WHEN a user activates "Use my location", THE Web_App SHALL show a consent prompt naming each provider that will receive the position, before requesting the device position.
2. WHEN the user declines Location_Consent, THE Web_App SHALL make no device-position request and SHALL keep search, map pin and manual coordinate entry available.
3. IF the browser denies permission, THEN THE Web_App SHALL show a message that location is denied and offer map pin and search.
4. IF the position fix is unavailable or times out after 15 seconds, THEN THE Web_App SHALL show an unavailable message and offer retry, map pin and search.
5. IF the reported accuracy is worse than 100 m, THEN THE Web_App SHALL show the accuracy value and require the user to confirm or choose another method.
6. THE Web_App SHALL request the device position once per user action and SHALL NOT watch it continuously for provider calls.

### Requirement 3: Search with confirmation

**User Story:** As a user, I want to search for addresses, streets, junctions, businesses and landmarks, so that I can pick a real place.

#### Acceptance Criteria

1. WHEN a user types at least 3 characters in a search field, THE Web_App SHALL request autocomplete from the Geo_Proxy after a debounce of at least 250 ms.
2. WHERE Location_Consent is given, THE Web_App SHALL bias results toward the user's position; otherwise THE Web_App SHALL bias toward the Home_Map centre.
3. WHERE the user enables the country filter, THE Geo_Proxy SHALL restrict results to the selected country code.
4. WHEN the Geo_Proxy returns several Place_Candidates, THE Web_App SHALL list them with label and place type and SHALL NOT select any automatically, including when the Geo_Proxy returns exactly one Place_Candidate.
5. WHEN a user chooses a Place_Candidate, THE Web_App SHALL show it on the Home_Map and require an explicit "Confirm place" action before it becomes a Selected_Place.
6. IF a search returns zero results, THEN THE Web_App SHALL show a no-results message and offer map pin selection.
7. IF a search request fails, THEN THE Web_App SHALL show an error message distinct from the no-results message and keep the typed text.
8. IF the search is on a user-typed query only, THEN THE Web_App SHALL NOT send the user's device coordinates unless Location_Consent was given.

### Requirement 4: Origin, destination and routing

**User Story:** As a user, I want to set a start and a destination and see a real route, so that I can plan a walk or a drive.

#### Acceptance Criteria

1. THE Web_App SHALL let the user set origin and destination by search, consented device position, or map pin.
2. WHEN origin and destination are both Selected_Places, THE Web_App SHALL offer "Walking" and "Driving" modes.
3. WHEN the user requests a route, THE Web_App SHALL request a Routed_Path from the Geo_Proxy and draw the returned geometry on the Home_Map.
4. WHEN a Routed_Path is returned, THE Web_App SHALL show its distance, duration, mode and Attribution.
5. THE Web_App SHALL label every provider distance as provider-calculated and every Haversine distance as "straight-line, not walking distance".
6. IF the Geo_Provider returns no route, THEN THE Web_App SHALL show a "no route found" message and SHALL NOT draw any line as a road.

### Requirement 5: Workflow A, route to editable draft

**User Story:** As an author, I want to turn a calculated route into an editable draft, so that I can add local landmarks.

#### Acceptance Criteria

1. WHEN the user activates "Turn into a GhostRoute", THE Web_App SHALL create a Geo_Draft whose Checkpoints correspond to the provider maneuvers in order.
2. THE Web_App SHALL set each Checkpoint's anchor from the provider maneuver coordinate with Provenance `provider` and SHALL label provider-sourced instruction text as provider text.
3. THE Web_App SHALL leave each Checkpoint's landmark cue empty until the author writes or confirms one.
4. WHEN the Geo_Draft is created, THE Web_App SHALL open it in the existing Route_Editor, clarification and publish flow.
5. IF a Geo_Draft Checkpoint has no landmark cue, THEN THE Validation Gate SHALL block publication with the existing blocking issue.
6. THE Web_App SHALL NOT generate landmark cues for a Geo_Draft from provider or AI output without author confirmation.

### Requirement 6: Workflow B, written directions with geographic context

**User Story:** As an author, I want to combine written directions with a map area, so that landmarks can be located without inventing places.

#### Acceptance Criteria

1. WHEN the author submits written directions, THE Web_App SHALL compile them with the existing Compilation Engine and AI_Compiler path.
2. WHERE the author has chosen a geographic context by search or map, THE Web_App SHALL offer a landmark lookup for each extracted landmark within that context.
3. WHEN a landmark lookup returns exactly one Place_Candidate, THE Web_App SHALL show it as a proposal and require the author to accept it before the anchor is set.
4. WHEN a landmark lookup returns more than one Place_Candidate, THE Web_App SHALL create a Clarification Question listing the candidates and an "unmapped" option, and SHALL block publication until the author resolves it.
5. IF a landmark has no accepted candidate, THEN THE Web_App SHALL keep the landmark editable with Provenance `unresolved` and an "unverified" label.
6. WHEN the author confirms a landmark position by consented GPS or map pin, THE Web_App SHALL store the anchor with Provenance `user-confirmed`.
7. IF the AI_Compiler output contains a coordinate, THEN THE Worker_API SHALL discard the coordinate and record the item as `unresolved`.

### Requirement 7: Workflow C, open a shared route

**User Story:** As a traveler, I want to open a route someone shared, so that I can start following it.

#### Acceptance Criteria

1. WHEN a user activates "Open a shared route", THE Web_App SHALL offer a paste-link field and the list of recently opened routes stored on the device.
2. WHEN the user submits a valid share link, THE Web_App SHALL open the route through the existing retrieval flow and strip the token from the address bar.
3. IF the link is malformed, THEN THE Web_App SHALL show a message naming the problem without echoing the token.
4. IF the route is expired, revoked or unknown, THEN THE Web_App SHALL show the existing non-revealing message.

### Requirement 8: Convergence and routed geometry

**User Story:** As an author, I want every workflow to land in the same editor and journey, so that all existing safeguards apply.

#### Acceptance Criteria

1. THE Web_App SHALL route output from Workflow_A, Workflow_B and the existing text compiler into the same Route Draft and Route_Editor.
2. THE Route Version schema SHALL accept an optional Routed_Path field and optional per-anchor Provenance fields, and existing Route Versions without these fields SHALL remain valid.
3. WHEN the Geographic_Map or hybrid view displays a Route Version with a Routed_Path, THE Web_App SHALL draw it as a solid "routed path" line with the text legend "Route path from Geoapify, saved by the route author", distinct from dashed Schematic_Connectors.
4. WHEN a Checkpoint or anchor changes after a Routed_Path was calculated, THE Route_Editor SHALL mark the Routed_Path as Stale_Geometry and offer recalculation.
5. WHILE a Routed_Path is Stale_Geometry, THE Web_App SHALL NOT present it as current geometry.
6. WHEN the author publishes a correction, THE Route_Editor SHALL include either a recalculated Routed_Path or no Routed_Path. THE Worker_API SHALL validate a submitted Routed_Path for shape, the geometry point cap and staleness against the submitted anchors, and SHALL NOT sign it (see the design Known limitation).
7. IF routing fails during recalculation, THEN THE Route_Editor SHALL clear the geometry, show Schematic_Connectors labelled "not roads", and SHALL NOT draw an invented road.
8. WHILE no valid Routed_Path exists for a route for any reason (recalculation failed, recalculation not attempted, geometry invalidated by edits, corrupted stored data, or geometry manually cleared by the author), THE Route_Editor and THE Web_App maps SHALL show only Schematic_Connectors labelled "not roads".

### Requirement 9: Offline behavior

**User Story:** As a traveler, I want saved routes to work with no network, so that I can navigate anywhere.

#### Acceptance Criteria

1. WHEN a traveler saves a route, THE Web_App SHALL store its Routed_Path, instructions, Checkpoints and Provenance in IndexedDB with the snapshot.
2. THE Web_App SHALL NOT download map tiles in bulk.
3. WHILE the device has no network, THE Web_App SHALL let the traveler navigate the Adventure_Map without provider, AI or tile access.
4. WHILE the device has no network, THE Web_App SHALL show an offline state on search, routing and landmark lookup controls and disable them.
5. IF IndexedDB writes fail, THEN THE Web_App SHALL show a storage-failure message and SHALL NOT report the route as saved.

### Requirement 10: Demo journey

**User Story:** As a beginner, I want to try a sample journey, so that I can learn the app safely.

#### Acceptance Criteria

1. WHEN a user activates "Try a demo", THE Web_App SHALL start the Demo_Journey from local synthetic fixtures with a visible "Synthetic demo" label.
2. THE Demo_Journey SHALL exercise checkpoint confirmation, one clarification question, an uncertainty and recovery step, and a landmark report.
3. WHEN the user submits a report in the Demo_Journey, THE Web_App SHALL keep it in local memory and show "Demo: not sent".
4. WHILE the Demo_Journey is active, THE Web_App SHALL make no Geo_Proxy, AI_Compiler or other server request that writes data.
5. WHEN the user completes or exits the Demo_Journey, THE Web_App SHALL present a visible option to start a real route and SHALL wait for the user to activate it before navigating.

### Requirement 11: Author credential recovery and publish safety

**User Story:** As an author, I want a replayed publish to be safe, so that I never publish a route I cannot edit.

#### Acceptance Criteria

1. WHEN the client publishes, THE Web_App SHALL generate an Author_Secret with at least 256 bits of randomness, and send only its Author_Secret_Hash bound to the Idempotency_Key.
2. WHEN the Worker_API receives a replay with the same Idempotency_Key and the same Author_Secret_Hash, THE Worker_API SHALL re-confirm the existing route and SHALL NOT create a new Route Version.
3. IF a replay uses the same Idempotency_Key with a different Author_Secret_Hash, THEN THE Worker_API SHALL respond with HTTP 403 and the non-revealing message.
4. THE Worker_API SHALL NOT store or log the Author_Secret plaintext.
5. WHEN the publish response arrives, THE Web_App SHALL verify that the SHA-256 of its held Author_Secret matches the confirmed hash before reporting success.
6. IF the client does not hold the matching Author_Secret, THEN THE Web_App SHALL report the publication as not accessible and SHALL NOT report success.
7. WHERE a client sends no Author_Secret_Hash, THE Worker_API SHALL generate and return a server-side author Capability Token as before.
8. WHEN two publish or sync requests with the same Idempotency_Key arrive concurrently, THE Worker_API SHALL create exactly one Route Version.
9. WHERE a client sends no Author_Secret_Hash, THE Worker_API SHALL keep the existing replay behavior (HTTP 409 naming the route and version, no tokens), and every response to such a client SHALL keep its current shape, including the server-minted `token`.

### Requirement 12: Hardening

**User Story:** As a maintainer, I want the new surface to be abuse-resistant and correct, so that existing guarantees are not weakened.

#### Acceptance Criteria

1. THE Worker_API SHALL run the full server-side clarification and publication validation for every publish, including Geo_Drafts, and SHALL reject a publish with unresolved clarification questions.
2. WHERE a route contains anchors with Provenance `ai-extracted` or `unresolved`, THE Worker_API SHALL require the matching clarification record before accepting publication.
3. WHEN a coordinate crosses the provider boundary, THE Web_App and Worker_API SHALL convert between Coordinate `{lat, lng}` and Provider_Coordinate `[lon, lat]` in one shared core function.
4. THE Worker_API SHALL validate every Geo_Proxy parameter with Zod, cap query text at 200 characters, and reject latitude outside -90..90 and longitude outside -180..180 with HTTP 422.
5. THE Geo_Proxy SHALL call only fixed allow-listed Geo_Provider hosts and SHALL NOT build a request host or path from user input.
6. THE Worker_API SHALL rate-limit Geo_Proxy endpoints per IP.
7. THE Worker_API SHALL increment the Quota_Counter per provider call and reject provider calls with HTTP 429 and error code `QUOTA_EXHAUSTED` once the global daily limit is reached, and SHALL still serve cached responses without spending quota. THE Worker_API SHALL also enforce a per-IP daily credit sub-cap (default `GEO_DAILY_CAP_PER_IP` = 300, environment-configurable), keyed by the existing hashed IP and never the raw IP, and SHALL reject provider calls beyond it with HTTP 429, error code `QUOTA_EXHAUSTED` and a message that it is this device's daily limit. Neither cap SHALL be exceeded under concurrent requests.
8. IF the Geo_Proxy responds with HTTP 429 and error code `QUOTA_EXHAUSTED`, THEN THE Web_App SHALL treat it as the quota-exhausted state, distinct from the generic `RATE_LIMITED` response, and SHALL show "Search and routing are unavailable today", serve cached results, and offer map pin and manual coordinate entry with Schematic_Connectors labelled "not roads".
9. IF `GEOAPIFY_API_KEY` is missing, THEN THE Worker_API SHALL return the same unavailable state for Geo_Proxy endpoints only, and every non-geo endpoint SHALL remain fully functional with no degradation in behavior or response shape.
10. THE Web_App bundle SHALL NOT contain `GEOAPIFY_API_KEY`, and THE `check:secrets` script SHALL fail the build if it does.
11. THE Worker_API SHALL NOT log or persist user or device query coordinates (a consented device position, a map-pin query point or route waypoints sent by the user), query text or Geo_Provider keys. Place coordinates returned by the Geo_Provider MAY be cached for at most 24 hours under Requirement 14.
12. WHEN a user opens a new route by deep link, refreshes, uses back, or enters the URL directly, THE Web_App SHALL render the matching screen.
13. IF a saved route is expired or revoked, THEN THE Web_App SHALL block start and resume with the existing message.
14. THE Web_App SHALL meet WCAG 2.1 AA, 44 x 44 px touch targets, and convey every status by icon or label as well as color on the new screens.
15. THE Web_App SHALL display Attribution wherever Geo_Provider or OpenFreeMap data is shown.
16. THE Worker_API SHALL provide no endpoint that lists or searches routes.
17. THE project SHALL configure `GEOAPIFY_API_KEY` as a Worker secret for deployment and in the root `.env.local` for local development, and THE Geo_Proxy SHALL be the only component that reads it.

### Requirement 13: Privacy

**User Story:** As a traveler, I want my position to stay on my device, so that I am not tracked.

#### Acceptance Criteria

1. THE Web_App SHALL send a device position to the Geo_Proxy only in direct response to a user action that followed Location_Consent.
2. THE Worker_API SHALL NOT retain a traveler coordinate after the request completes.
3. IF a Geo_Proxy query contains a consented device position, THEN THE Worker_API SHALL skip caching for that query. THE Worker_API SHALL also skip caching for reverse lookups of a map-pin query point.
4. THE Web_App SHALL NOT include traveler coordinates in a report body, URL, log or analytics event.
5. THE Worker_API SHALL NOT expose private or unshared routes through any discovery mechanism.

### Requirement 14: Caching of provider responses

**User Story:** As a maintainer, I want repeated queries cached, so that the daily quota lasts.

#### Acceptance Criteria

1. WHEN an identical query that is not position-bound (not a consented device position and not a map-pin reverse lookup) repeats within the cache lifetime, THE Geo_Proxy SHALL serve the cached response without incrementing the Quota_Counter.
2. THE Geo_Proxy SHALL expire cached entries after at most 24 hours.
3. THE Geo_Proxy SHALL cache only responses with a successful provider status.

### Requirement 15: Additive data and deployment shape

**User Story:** As a maintainer, I want safe schema changes, so that old data and clients keep working.

#### Acceptance Criteria

1. THE Worker_API SHALL add new tables and columns only through additive migrations, mirrored in D1 and SQLite.
2. THE Worker_API SHALL keep all existing endpoints, request shapes and response shapes valid for existing clients.
3. THE Express API and Worker_API SHALL call the same handlers for the Geo_Proxy.

### Requirement 16: Verification and release

**User Story:** As the owner, I want evidence for each claim, so that release status is honest.

#### Acceptance Criteria

1. THE project SHALL include a regression test for each new behavior in Requirements 1 to 15.
2. THE project SHALL implement new correctness properties numbered from Property 42, each with `numRuns` of at least 100.
3. THE project SHALL include a property that Coordinate to Provider_Coordinate conversion round-trips and never swaps lat and lng.
4. THE project SHALL include Playwright end-to-end tests with a mocked Geo_Provider that run in CI.
5. WHEN production is verified, THE release process SHALL use Playwright MCP to perform these 12 steps: fresh visitor sees map; search a real Nigerian location; select and confirm; see a genuine routed path; turn it into an editable journey; add an informal landmark without an invented location; publish and open in a separate browser; navigate offline after saving; report, sync and correct; traveler receives the corrected version; use the app when APIs and GPS fail; a beginner completes the demo. THE release process SHALL block the release until all 12 steps pass.
6. THE release notes SHALL NOT claim physical field testing.
7. THE existing 41 properties SHALL continue to pass.
8. THE release process SHALL deploy the Worker_API and the Vercel web app, update documentation, and push to a private repository.
9. THE release process SHALL include live integration verification of the Geo_Proxy against the real Geo_Provider, using the configured `GEOAPIFY_API_KEY`.

### Requirement 17: Steering and documentation updates

**User Story:** As a maintainer, I want steering to match the product, so that future work is not blocked by outdated rules.

#### Acceptance Criteria

1. WHEN geo-discovery is implemented, THE project SHALL update `.kiro/steering/product-vision.md` to allow provider geocoding, routing and tile maps when labelled with Provenance and Attribution.
2. THE updated steering SHALL keep the prohibition on fabricated geography, silent ambiguity resolution and AI-supplied coordinates.
3. THE project SHALL list `GEOAPIFY_API_KEY` in `.env.example` and in the security steering as backend-only.
4. THE project SHALL record the steering change as a cross-document item in the task plan for user review.
