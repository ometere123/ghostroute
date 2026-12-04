# GhostRoute submission documents

GhostRoute compiles informal landmark directions into a validated route, lets a traveler follow it offline one checkpoint at a time, and turns traveler reports into new immutable route versions. The project overview, screenshots, quick start and limitations are in the [root README](../../README.md). This file indexes the submission documents.

| Document | Purpose |
|---|---|
| [DEVPOST-SUBMISSION.md](DEVPOST-SUBMISSION.md) | Draft text for the Devpost form |
| [KIRO-USAGE.md](KIRO-USAGE.md) | Evidence of how Kiro was used (specs, steering, hooks, PBT) |
| [DEMO-SCRIPT.md](DEMO-SCRIPT.md) | Timed script for the under-3-minute video |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Components, diagrams, schema, API table, decisions |
| [TEST-REPORT.md](TEST-REPORT.md) | Executed test results only |
| [RELEASE-CHECKLIST.md](RELEASE-CHECKLIST.md) | Official rules mapped to status and open user actions |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Cloudflare and Vercel steps, env vars, backups |
| [IMPLEMENTATION-REPORT.md](IMPLEMENTATION-REPORT.md) | Requirements 1 to 29 traceability matrix |
| [SECURITY-AUDIT.md](SECURITY-AUDIT.md) | Dependency audit (written by a separate step; may not exist yet) |
| [TEST-RESULTS-RAW.md](TEST-RESULTS-RAW.md), [DEPLOYMENT-STATUS.md](DEPLOYMENT-STATUS.md) | Raw records the report and checklist draw from |
| [screenshots/](screenshots/) | 1440 px and 390 px captures |

## Quick start

```bash
npm ci
npm run dev        # API on :3000, web on Vite's default port 5173
npm test           # core, api, worker, web, integration
npm run test:e2e   # Playwright, Chromium
```

## Feature highlights

- Deterministic compiler that always works, plus an optional AI-assisted compiler whose output must quote the author's own words, runs through the same clarification gate, and falls back to the rules compiler on any failure.
- Optional GPS anchors and a GPS hint on the journey screen. GPS never confirms a checkpoint, coordinates never leave the device, and distances are labelled straight-line.
- Adventure (schematic, offline), Geographic (MapLibre + OpenFreeMap, online only) and Hybrid map views, with automatic fallback to the Adventure map.
- Offline-first PWA, offline drafts and queued publishing with idempotent replay.
- AI usage controls: per-IP rate limit, daily cap, total budget (default 4 USD), text-hash cache. The budget covers only this app's own calls.

## Limitations

GPS optional and simulated in tests, straight-line distance only, no road routing, AI optional, no physical field validation. The full list is in the root README.
