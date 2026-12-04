# Implementation report: requirements traceability

Requirements are in `.kiro/specs/ghostroute/requirements.md` (1 to 19 original, 20 to 29 approved additions). Properties are numbered as in `design.md`. "Recorded result" means the result is in [TEST-REPORT.md](TEST-REPORT.md). Paths are relative to the repo root.

Status values: **Implemented** (code exists and tests tagged to it exist), **Partial** (some part open, see Limitations), **Documented** (satisfied by documentation).

A clause-by-clause audit was not done here. The mapping is by requirement title and by the `_Requirements_` lines in `tasks.md`.

| Req | Title | Components and files | Tests and properties | Status | Limitations |
|---|---|---|---|---|---|
| 1 | Natural-language direction input | `apps/web/src/flows/create/TextInputScreen.tsx`, `CompileButton.tsx`, `packages/core/src/utils/compileGate.ts`, `POST /api/compile` | Property 1 (`compileGate.test.ts`), unit tests for the gating message, `compile.test.ts` | Implemented | Input capped at 10,000 characters |
| 2 | Landmark extraction and ambiguity detection | `packages/core/src/compiler/{tokenizer,landmarkExtractor,instructionParser,ambiguityDetector}.ts` | Properties 2, 3, 4 | Implemented | Rules compiler is pattern-based. Quality on Pidgin or unusual phrasing is not measured |
| 3 | Author clarification and ambiguity resolution | `compiler/clarificationGenerator.ts`, `apps/web/src/flows/create/AmbiguityReviewScreen.tsx`, `components/ClarificationQuestionCard.tsx` | Properties 4, 6 | Implemented | None known |
| 4 | Checkpoint authoring and route graph | `packages/core/src/utils/{checkpointEditor,preview}.ts`, `packages/core/src/graph/validator.ts`, `apps/web/src/flows/editor/*` | Properties 7, 8, 9, unit tests for editor constraints | Implemented | None known |
| 5 | Validation gate and publication | `utils/publishGate.ts`, `flows/create/ValidationGatePanel.tsx`, API re-check in handlers | Property 5, Property 30 (`validationGate.property.test.ts`) | Implemented | None known |
| 6 | Route ownership and capability tokens | `apps/api/src/services/token.service.ts`, `db/tokens.ts`, `middleware/capability.ts`, rotate and revoke handlers | Properties 12, 13, 14, `auth.test.ts`, `multi-context.spec.ts` | Implemented | No end-user accounts by design |
| 7 | Cross-device route sharing | `GET /api/routes/:routeId`, `flows/publish/PublishSuccessPage.tsx`, `flows/home/shareUrl.ts`, `flows/navigate/sessionToken.ts` | Property 11, `lifecycle.spec.ts` | Implemented | |
| 8 | PWA installation and app shell caching | `apps/web/vite.config.ts` (vite-plugin-pwa), `src/service-worker/sw.ts`, `public/manifest.webmanifest`, icons | `offline.spec.ts`, `service-worker/precache.test.ts` | Implemented | Install prompt behavior on real devices not tested |
| 9 | Offline route storage and journey persistence | `apps/web/src/idb/{db,routes,journeys}.ts` | Properties 15, 17 | Implemented | |
| 10 | Sequential checkpoint navigation | `packages/core/src/state-machine/index.ts`, `flows/navigate/JourneyScreen.tsx`, `ProgressIndicator.tsx`, `JourneyCompleteScreen.tsx` | Properties 16, 18, 19 | Implemented | |
| 11 | Uncertainty-aware recovery | `state-machine` (`RECOVERY_FALLBACK_MESSAGE`), `flows/navigate/RecoveryView.tsx` | Properties 20, 21 | Implemented | |
| 12 | Landmark reporting | `flows/navigate/ReportModal.tsx`, `idb/pendingReports.ts`, `idb/syncManager.ts`, `POST /api/routes/:routeId/reports` | Properties 22, 23, `offline.spec.ts` | Implemented | Reports carry only an opaque reporter id |
| 13 | Report dedup and author notification | `apps/api/src/db/reports.ts`, `handlers/reports.ts` | Properties 24, 25 | Partial | Notification at the third occurrence is logged by the server. No email, push or in-app channel exists |
| 14 | Route correction and versioned republication | `handlers/routes.ts` (publish), `flows/author/{AuthorRouteManager,CorrectionEditor,ReportsPanel}.tsx`, immutability triggers in migrations | Properties 10, 26, `repair-lifecycle.test.tsx`, `lifecycle.spec.ts` | Implemented | |
| 15 | Stale route warnings and notifications | `flows/saved/{SavedRoutesPage,VersionUpdateBanner}.tsx`, `savedRouteModel.ts` | Property 27 | Implemented | The service-worker "Reload to update" banner has no recorded real-update test beyond unit tests |
| 16 | Saved routes management | `flows/saved/*`, `idb/routes.ts` (`deleteRoute`) | Properties 27, 28, 29 | Implemented | |
| 17 | Visual design and accessibility | `apps/web/src/tokens.ts`, `styles/`, `components/ui`, `components/illustrated`, `tailwind.config.ts` | `styles/contrast.test.ts`, `a11y.spec.ts` (axe), `responsive.spec.ts` (320 and 1440 px) | Partial | Automated checks only. No manual screen-reader or real-device outdoor-readability testing |
| 18 | API data validation | `apps/api/src/middleware/validate.ts`, `handlers/http.ts`, Worker `validated()` | Properties 30, 31, `api.integration.test.ts` | Implemented | |
| 19 | Monorepo and shared core | `packages/core`, `apps/api`, `apps/web`, `apps/worker` (npm workspaces) | `typecheck` in every package | Implemented | A fourth package (`apps/worker`) was added by Requirement 20 |
| 20 | Free-tier deployment | `apps/worker/*`, `apps/worker/wrangler.toml`, `vercel.json`, `.env.example`, `apps/worker/migrations/*.sql` | Property 41, `worker.handlers.test.ts`, production smoke 22/22 | Partial | Worker and D1 live. **Vercel web deployment pending.** Rate limiter bindings are approximate per location |
| 21 | Optional geographic anchors | `GeographicAnchorSchema` in core, `flows/editor/AnchorEditor.tsx`, `components/maps/AnchorPickerMap.tsx` | Anchor persistence unit tests, smoke check (anchor round-trip) | Implemented | Compiler never sets anchors (by design). Pin picker map depends on OpenFreeMap |
| 22 | Supporting GPS assistance | `packages/core/src/geo/*`, `apps/web/src/geo/geolocationService.ts`, `flows/navigate/GpsAssistPanel.tsx` | Properties 32, 33, 34, 39, geolocation state unit tests | Implemented | GPS simulated in tests. Property 39 has no recorded run |
| 23 | Adventure map and optional geographic map | `components/maps/{RouteMapPanel,GeographicMap,loadMapLibre,MapAttribution}.tsx`, `components/illustrated/RouteMapNode` | Property 38, `RouteMapPanel` tests, `visual-geo.spec.ts` | Partial | Property 38 has no result in the raw file. Tile rendering is not evidenced in a recorded run. Tiles are never cached |
| 24 | AI-assisted compilation | `apps/api/src/services/ai/{openaiCompiler,aiConvert,config,pricing}.ts` | Property 35, `openaiCompiler.test.ts`, live production check (4 verbatim landmarks) | Implemented | Quality varies with model output. Only English, Nigerian English and Pidgin are in the prompt, and only one live example was checked |
| 25 | Dual compiler selection | `handlers/compile.ts`, `apps/web/src/api/compileStrategy.ts`, `flows/create/CompilerSourceBadge.tsx` | Property 37, `compile.test.ts` | Implemented | |
| 26 | AI cost control | `services/ai/ledger.ts`, `db/migrations.ts` (`ai_usage`, `ai_cache`), per-IP limiter in `handlers/compile.ts` | Property 36, `ledger.test.ts`, live ledger row (0.000176 USD) | Documented and Implemented | The budget covers only this app's calls (stated here and in DEPLOYMENT.md). Provider-side limit recommended |
| 27 | Offline drafts and queued publication | `idb/{drafts,publishQueue}.ts`, `idb/syncManager.ts`, `flows/publish/QueuedPublishBanner.tsx`, `flows/create/SavedDrafts.tsx`, status indicator | Property 40, `tests/integration/*`, `visual-geo.spec.ts` offline case | Implemented | No recorded Playwright pass count for the offline-draft case |
| 28 | Visual identity for new features | `flows/home/HomePage.tsx`, GPS, map and AI components, design tokens | Visual capture spec, contrast unit tests | Implemented | Subjective polish not measured |
| 29 | Verification of additions | `tests/e2e/visual-geo.spec.ts`, property and unit tests, `scripts/check-bundle-secrets.mjs` | See TEST-REPORT.md | Partial | Task 61 (Playwright for GPS, maps and offline drafts) and 61.2 (bundle secret check) are not complete in `tasks.md`. No recorded results for web unit tests and Playwright after Workstream 9 |

## Task status at time of writing

From `tasks.md`: 62 top-level tasks. Not complete: 48 (root scripts, in progress by another step; `package.json` already has the scripts), 49 (this documentation), 50 (final checkpoint), 61 and its sub-tasks, 62. Task 53.2 shows unchecked in `tasks.md`, but its test exists and `tasks.meta.json` records it as passed.

## Invention boundaries check

| Boundary (product-vision.md) | Where enforced | Test |
|---|---|---|
| No fabricated geography or distances | AI grounding to verbatim spans, compiler never sets anchors, distance labelled straight-line | Property 35, geo properties |
| Ambiguity never silently resolved | Clarification gate, answers of at least 3 characters | Properties 4, 5, 6 |
| Unresolved ambiguity never reaches a traveler | Publish gate in core, re-checked in the API | Properties 5, 30 |
| Uncertainty shown, not hidden | Author recovery text or the fixed fallback message | Property 20 |
| Traveler confirms, system does not infer | `CONFIRM` is the only advancing action. GPS is display only | Properties 16, 18, 32 |
| Published versions immutable | Database triggers | Properties 10, 26 and repository tests |
