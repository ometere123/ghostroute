# GhostRoute

GhostRoute turns informal, landmark-based directions ("turn left at the blue gate, then Mr Tunde's kiosk") into a validated, shareable route that a traveler follows offline, one checkpoint at a time. When a landmark changes, travelers report it and the author publishes a corrected version.

Built with [Kiro](https://kiro.dev) for the Kiroween 2026 hackathon, **Frankenstein** category. Licensed under the [MIT License](LICENSE).

> All route text, names and coordinates in the screenshots, tests and demo are synthetic. Nothing here has been validated on a physical route (see [Known limitations](#known-limitations)).

## The problem

In many Nigerian communities, and in similar places where formal map data does not describe local routes well, people give directions by landmark: a blue gate, a kiosk, a mango tree. Those directions are ambiguous ("the yellow church" may exist twice), have gaps between steps, and go stale when a landmark disappears. A generic map app cannot follow them, and a chat message cannot be followed safely one step at a time without a signal.

## The core idea: compile, clarify, execute, repair

1. **Compile.** Natural-language directions become a draft route graph of checkpoints and landmark cues. The deterministic rules compiler always works. An optional AI compiler (OpenAI) can produce a better first draft, but every landmark it returns must be a verbatim span of the author's own text, and it passes through the same validator as the rules compiler.
2. **Clarify.** Low-confidence landmarks, duplicate descriptions, gaps and contradictions each become a Clarification Question. Only the author's explicit answer resolves one. A route with an open question cannot be published.
3. **Execute.** The traveler sees one checkpoint at a time and advances only by tapping "I'm here". Progress is written to IndexedDB before the next checkpoint renders, so navigation works offline.
4. **Repair.** If a traveler cannot find a landmark, they see only the author's recovery text (or a fixed fallback message). They can report a missing, changed or blocked landmark. Reports are deduplicated, the author corrects the route, and a new immutable version is published. Travelers see a "Route Updated" badge.

Invention boundaries (from `.kiro/steering/product-vision.md`): the system never invents distances, street names, bearings, travel times or landmarks, never resolves ambiguity silently, never previews future checkpoints to travelers, and GPS never confirms a checkpoint.

## Features

- **Two compilers.** Deterministic rules compiler (runs on the device and on the server) and an optional AI-assisted compiler with source-grounded output, a deterministic merge and automatic fallback. The UI says which one produced the draft ("AI-assisted", "Compiled on this device", or "Compiled by GhostRoute server (rules)"). The author can switch AI off.
- **Clarification gate.** Answers need at least 3 characters or a chosen suggestion. Publishing is blocked until every question is resolved, every checkpoint has an instruction and at least one landmark cue (whitespace-only cues do not count).
- **Checkpoint editor.** Add, edit, reorder, remove (blocked at 2 checkpoints), recovery instructions, read-only preview.
- **Optional GPS anchors.** Authors may attach coordinates to the start, checkpoints and destination ("Use my location", manual entry, or a map pin). The compiler never sets anchors.
- **GPS assist that never confirms.** If the traveler allows location, the journey screen shows an accuracy-aware hint and a distance labelled "straight-line, not walking distance". Only the "I'm here" button advances. Coordinates are never sent to the server. If permission is denied or unavailable, the journey continues without GPS.
- **Three map views.** Adventure (schematic, always works, works offline), Geographic (MapLibre GL with OpenFreeMap tiles, loaded lazily, online only) and Hybrid. Connectors are straight lines between anchors and are labelled as not roads. If the real map cannot load, the app falls back to the Adventure map. Tiles are never cached.
- **Offline-first PWA.** Installable, app shell precached by Workbox, saved routes, journey progress and queued reports in IndexedDB. Offline reports sync in order on reconnect with 3 retries (1 s, 2 s, 4 s), then show as failed.
- **Offline drafts and queued publishing.** Authors can create and edit drafts offline. A gated draft can be queued and is published on reconnect using idempotency keys, so a replay creates no duplicate route. A version conflict is shown and the draft is kept.
- **Reports, dedup, correction, versioning.** Duplicate reports (same route, version, checkpoint, type within 48 hours) increment a counter. The third occurrence notifies the author once. Publishing a new version supersedes older versions and their open reports. Published versions cannot be edited or deleted (enforced by triggers in both the SQLite and D1 schemas).
- **Capability-token sharing.** 256-bit tokens (43 base64url characters), only the SHA-256 hash is stored. The author can rotate the recipient link or revoke the route. Unknown, expired and revoked tokens all get the same 403.
- **Usage controls for AI.** Per-IP rate limit, daily cap, total budget (default 4 USD) and a text-hash cache. The budget covers only this app's own calls.

## Screenshots

All captured by the Playwright spec `tests/e2e/visual-geo.spec.ts` (run with `E2E_SCREENSHOTS=1`) against synthetic data. Two things to know: the "AI-assisted" badge in the AI screenshot comes from a mocked `/api/ai/status` and a relabelled `compiler: "ai"` response in that spec, not from a live OpenAI call (the live check is recorded in [TEST-REPORT.md](docs/submission/TEST-REPORT.md)); and the Geographic capture below shows the map pane without tile imagery. The rendered OpenFreeMap view is shown in the production evidence section.

| | |
|---|---|
| ![Create](docs/submission/screenshots/create-1440.png) **Create: paste directions** | |
| ![AI-assisted review with a clarification question](docs/submission/screenshots/ai-compile-1440.png) **Review: AI-assisted badge, one unresolved question, publish blocked** | ![Review](docs/submission/screenshots/review-1440.png) **Review (rules compiler)** |
| ![Checkpoint editor with GPS anchor](docs/submission/screenshots/anchor-editor-1440.png) **Editor with an anchor** | ![Adventure map](docs/submission/screenshots/map-adventure-1440.png) **Adventure map** |
| ![Hybrid map](docs/submission/screenshots/map-hybrid-1440.png) **Hybrid map** | ![Geographic map pane](docs/submission/screenshots/map-geographic-1440.png) **Geographic view (real OpenFreeMap tiles)** |
| ![GPS assist](docs/submission/screenshots/gps-assist-1440.png) **GPS assist (hint only)** | ![Uncertain landmark](docs/submission/screenshots/journey-uncertain-1440.png) **"I can't find it": author recovery only** |
| ![Report](docs/submission/screenshots/journey-report-1440.png) **Report a landmark** | ![Journey complete](docs/submission/screenshots/journey-complete-1440.png) **Journey complete** |
| ![Saved routes](docs/submission/screenshots/saved-1440.png) **Saved routes** | ![Author route manager](docs/submission/screenshots/author-route-1440.png) **Author route manager** |
| ![Queued drafts](docs/submission/screenshots/drafts-queued-1440.png) **Draft waiting to publish (offline)** | |

390 px (mobile) versions of every capture sit next to these files, named `*-390.png`. All screenshots in `docs/submission/screenshots/`, including the `home-*` captures (current GPS copy), were refreshed at commit 39066fc.

### Production evidence (Playwright MCP, live site)

Captured with Playwright MCP (Microsoft `@playwright/mcp`, configured in `.kiro/settings/mcp.json`) against https://ghostroute-kiro.vercel.app, using the synthetic route "Synthetic demo walk (test data)". These are separate from the Playwright library e2e suite. Details in [KIRO-USAGE.md](docs/submission/KIRO-USAGE.md).

| | |
|---|---|
| ![Hybrid view on the live site: real OpenFreeMap tiles plus the schematic map](docs/submission/screenshots/prod-mcp-hybrid-1280.png) **Hybrid (live): OpenFreeMap tiles plus the schematic map** | ![Geographic view on the live site: real tiles, dashed straight connector, legend and attribution](docs/submission/screenshots/prod-mcp-geographic-1280.png) **Geographic (live): dashed lines are straight lines between points, not roads or walking paths** |

## Architecture

```mermaid
flowchart LR
  subgraph Device["Traveler or author device (PWA)"]
    UI["React + Vite UI"]
    SW["Service worker (Workbox)"]
    IDB[("IndexedDB: savedRoutes, journeyProgress,<br/>pendingReports, recipientCredentials,<br/>drafts, publishQueue")]
    UI <--> IDB
    UI --- SW
  end
  UI -- "HTTPS, capability token" --> W["Cloudflare Worker (Hono)"]
  W --> H["Shared handlers<br/>apps/api/src/handlers"]
  H --> D1[("D1 (SQLite)")]
  H -- "AI compile only" --> OAI["OpenAI Responses API"]
  H --> CORE["@ghostroute/core<br/>schemas, compiler, graph validator,<br/>state machine, geo"]
  UI --> CORE
  UI -. "lazy, online only" .-> TILES["OpenFreeMap tiles"]
  V["Vercel (static web app)"] --> UI
  EX["Express + SQLite (local dev and tests)"] --> H
```

Details, data-flow diagrams, the schema and the API table are in [docs/submission/ARCHITECTURE.md](docs/submission/ARCHITECTURE.md).

Monorepo (npm workspaces): `packages/core` (Zod schemas, compiler, graph validator, state machine, geo; no I/O), `apps/api` (Express + better-sqlite3, shared handlers), `apps/worker` (Hono on Cloudflare Workers + D1), `apps/web` (React, Vite, Tailwind, Workbox, idb), `tests/` (integration and Playwright).

## Quick start

Requires Node 20 or newer (`.nvmrc` says 20; the recorded test runs used Node 22.23.3).

```bash
npm ci
npm run dev            # Express API on :3000 and the Vite dev server (default port 5173, proxies /api to :3000)
```

Optional: copy `.env.example` to `.env.local` (git-ignored) and set `OPENAI_API_KEY` to try the AI compiler locally. Without it the deterministic compiler is used.

| Script | What it does |
|---|---|
| `npm run dev` | API (tsx watch) and Vite dev server together |
| `npm run dev:worker` | `wrangler dev --local` for the Worker |
| `npm run build` | Builds web, then type-checks the API and builds the Worker (dry run) |
| `npm run start` | Serves the built web app from the Express API (run `npm run build` first) |
| `npm test` | Vitest across core, api, worker, web, then integration |
| `npm run test:integration` | Integration tests only |
| `npm run test:e2e` | Playwright (Chromium) |
| `npm run typecheck` | `tsc --noEmit` in every package and `tests/e2e` |
| `npm run migrate` | SQLite migrations for the Express API |
| `npm run migrate:d1` | D1 migrations, local |
| `npm run migrate:d1:remote` | D1 migrations, remote |
| `npm run deploy:worker` | `wrangler deploy` |
| `npm run check:secrets` | Scans the built web bundle for secrets |

## Testing

See [docs/submission/TEST-REPORT.md](docs/submission/TEST-REPORT.md) for the recorded results only. In short: 41 correctness properties are implemented as fast-check property tests (at least 100 runs each), plus unit, integration, Worker handler and Playwright tests. The report lists what was run, when, and what was not re-run after later changes.

## Deployment

| Part | Where | Status |
|---|---|---|
| API | Cloudflare Worker + D1, https://ghostroute-api.delealufejoel.workers.dev | **Live.** Current version `0d96c6f3-87c0-4e61-a9a7-9b49c0b2abda`, D1 `ghostroute-db`. Production smoke after the latest redeploy: SMOKE OK (see TEST-REPORT). |
| Web | Vercel, https://ghostroute-kiro.vercel.app | **Live.** Auto-deployed from `main` via Vercel Git (main HEAD 39066fc). Production checks (routes, service worker, manifest, CSP, CORS to the Worker) are in [DEPLOYMENT-STATUS.md](docs/submission/DEPLOYMENT-STATUS.md). |

**Live app:** https://ghostroute-kiro.vercel.app. **API:** https://ghostroute-api.delealufejoel.workers.dev.

Steps are in [docs/submission/DEPLOYMENT.md](docs/submission/DEPLOYMENT.md). Submission readiness is tracked in [docs/submission/RELEASE-CHECKLIST.md](docs/submission/RELEASE-CHECKLIST.md). Dependency audit: [docs/submission/SECURITY-AUDIT.md](docs/submission/SECURITY-AUDIT.md).

## How Kiro was used

Spec-driven development (requirements, design with 41 correctness properties, a 62-task plan), five steering documents, two hooks, three executed custom-agent reviews, Playwright MCP for a live-site verification session, and parallel spec-task execution. See [docs/submission/KIRO-USAGE.md](docs/submission/KIRO-USAGE.md). The `.kiro/` directory is committed.

## Category: Frankenstein

GhostRoute stitches together parts that do not normally belong in one app: a natural-language compiler, a validated directed route graph, an offline navigation state machine, a community repair loop with versioning, an optional AI interpreter held to source-grounding rules, and optional GPS and real maps, all on a free-tier edge stack (Vercel, Workers, D1) that shares one set of handlers with a local Express/SQLite stack.

## Known limitations

- **No physical field validation.** No one has walked a real route with GhostRoute.
- **GPS is simulated in tests** (Playwright geolocation override and unit tests). Real device GPS behavior was not tested.
- **No road routing.** Distances are straight-line only, and map connectors are not roads.
- **AI is optional and budget-capped.** Output depends on the model, and the app falls back to the rules compiler on any AI failure.
- **OpenFreeMap public instance.** The Geographic map depends on a public tile service with no guarantee from this project. Tiles are online only. Real tile rendering is shown in the Geographic screenshot and the production MCP screenshots above.
- **Review fixes merged.** The findings of the `route-guardian` and `map-ux-inspector` reviews were fixed on `main` in commit 39066fc, verified and deployed. Branch `wip/review-fixes` is superseded and contains nothing extra.
- **Repository is private** until the user makes it public.
- Author notification on the third duplicate report is logged by the server; no email or push channel exists.
- Dependencies were upgraded to `react-router` 7.18.7 and `zod` 4.6.7. `npm audit --omit=dev` reports 0 vulnerabilities. The full audit still reports 13 (6 moderate, 5 high, 2 critical), all in dev or build-time tools; see [SECURITY-AUDIT.md](docs/submission/SECURITY-AUDIT.md).

## License

MIT. See [LICENSE](LICENSE).
