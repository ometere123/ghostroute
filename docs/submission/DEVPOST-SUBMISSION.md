# Devpost submission draft: GhostRoute

Draft text for the Kiroween 2026 submission form. Items marked **PENDING** (the video) are not available yet and must be filled in by the owner.

## Project name

GhostRoute

## Tagline

Turn "turn left at the blue gate" into a route you can follow offline, and fix it when the gate disappears.

## Category

**Frankenstein.** Bonus categories: none claimed in this draft (see RELEASE-CHECKLIST.md for optional ones).

## Links

| Field | Value |
|---|---|
| Application URL | https://ghostroute-kiro.vercel.app (live on Vercel; production checks in DEPLOYMENT-STATUS.md) |
| API (live) | https://ghostroute-api.delealufejoel.workers.dev (Cloudflare Worker; `GET /api/health` returns `db: ok`) |
| Repository URL | https://github.com/ometere123/ghostroute. **Currently private.** It must be made public with a detectable open-source license before submission. This is an outstanding owner action. |
| Video URL | **PENDING.** Must be public on YouTube and under 3 minutes. |
| Testing instructions / credentials | No login. Open the app, choose Create, paste the synthetic sample directions from DEMO-SCRIPT.md. |

## Inspiration

Directions in many Nigerian communities, and places like them, are given by landmark rather than by street name. They are ambiguous, they skip steps, and they go stale when a landmark is repainted, moved or removed. Map apps cannot follow them, and a chat message cannot be followed safely when the signal drops.

## What it does

1. **Compile.** An author pastes directions. A rules compiler (always available) or an optional AI-assisted compiler produces a draft route of checkpoints and landmark cues.
2. **Clarify.** Every low-confidence landmark, duplicate description, gap or contradiction becomes a question. Only the author's own answer resolves it. Publishing is blocked until none remain.
3. **Author.** The author edits checkpoints, adds recovery instructions, optionally attaches GPS anchors, previews, and publishes. The author gets a one-time author link and a recipient share link (256-bit capability tokens, hashed at rest, rotatable and revocable).
4. **Execute.** A traveler opens the link, saves the route to the device and follows it one checkpoint at a time, offline. Progress advances only when the traveler taps "I'm here". If location is allowed, a GPS hint shows accuracy-aware proximity and a straight-line distance. GPS never confirms a checkpoint.
5. **Recover.** "I can't find it" shows only the author's recovery text, or a fixed message if there is none. Nothing is suggested by the system.
6. **Repair.** Travelers report a missing, changed or blocked landmark, even offline (queued and synced on reconnect). Duplicates collapse into one report with a count. The author corrects the route and publishes a new immutable version. Travelers with the old version see "Route Updated".

Three map views share one journey state: Adventure (schematic, works offline), Geographic (MapLibre + OpenFreeMap, online only) and Hybrid. Connectors are straight lines labelled as not roads.

## How we built it

- TypeScript monorepo: `packages/core` (Zod schemas, compiler, graph validator, navigation state machine, geo math; no I/O), `apps/api` (Express + SQLite for local dev and tests, plus the shared framework-agnostic handlers), `apps/worker` (Hono on Cloudflare Workers + D1 calling the same handlers), `apps/web` (React, Vite, Tailwind, Workbox, idb).
- The AI compiler calls the OpenAI Responses API with structured output. Items without a verbatim source span from the author's text are dropped, the result is converted to a route draft, and the same validator and clarification generator re-run. A usage ledger reserves, settles and releases spend atomically with a daily cap and total budget.
- Built with Kiro spec-driven development: requirements, a design with 41 correctness properties, and a 62-task plan, plus steering docs and hooks. Details in KIRO-USAGE.md.

## Challenges

- Keeping AI useful without letting it invent geography. The answer was grounding (verbatim spans), the same clarification gate, and no AI during navigation.
- Making the D1 and SQLite paths behave identically. A differential property test (Property 41) compares them on random operation sequences.
- Offline publishing without duplicates. Queued publication uses idempotency keys, and a replay that gets 409 is treated as already created.
- Keeping budget enforcement atomic on D1, which has no interactive transactions. Reservation is a single conditional INSERT.

## Accomplishments

- 41 correctness properties as fast-check tests (at least 100 runs each).
- The Worker is live on Cloudflare with D1, and a 22-check production smoke test passed. A live OpenAI compile through the Worker returned source-grounded landmarks and settled a ledger row of 539 input and 158 output tokens, 0.000176 USD.
- The product refuses to guess: no invented distances, no silent ambiguity resolution, no GPS auto-confirm.

## What we learned

Writing the product's non-negotiables as steering documents and as properties kept both the agent and the tests honest. Several defects were found by the tests rather than by reading code (listed in TEST-REPORT.md and KIRO-USAGE.md).

## What's next

Field validation on real routes with real travelers, a real author-notification channel, upgrading the remaining dependency majors, and verifying and merging the review fixes held on branch `wip/review-fixes`.

## Built with

TypeScript, React, Vite, Tailwind CSS, Workbox, idb (IndexedDB), Zod, Express, better-sqlite3, Hono, Cloudflare Workers, Cloudflare D1, Vercel, OpenAI API (optional), MapLibre GL JS, OpenFreeMap, Vitest, fast-check, Playwright, axe-core, Kiro.

## Third-party services and data

OpenAI API (optional AI compile), OpenFreeMap tiles with OpenMapTiles and OpenStreetMap attribution (shown in the app), Cloudflare and Vercel hosting. All demo data is synthetic.

## Kiro write-up

See [KIRO-USAGE.md](KIRO-USAGE.md), which separates what ran from what is only configured.

- **Executed:** spec-driven development in the Kiro IDE (29 requirements, 41 correctness properties, 62 tasks in 9 workstreams, grown additively from 19 requirements and 31 properties); spec task execution in 38 dependency waves with parallel subagents; 38 Kiro-recorded property-test results, all passed; six steering docs whose rules shaped code (token redaction, GPS never confirms, fixed recovery text, no traveler coordinates in requests); one observed run of the typecheck-on-save hook.
- **Custom agents:** `route-guardian` and `map-ux-inspector` each ran a read-only review (route-guardian: 0 blockers, 6 should-fix, 6 notes; map-ux-inspector, on 6 of 74 screenshots: 1 blocker for stale home screenshots, plus should-fix items). Fixes were started but interrupted; they are unverified and sit on branch `wip/review-fixes`, not on main and not deployed. `offline-sentinel` and `release-guardian` are configured but were not run.
- **Configured, not shown running:** the post-task property-suite hook, and MCP (`.kiro/settings/mcp.json` with Playwright MCP and Context7, committed; not used for verification, so no MCP-assisted workflow is claimed).
- **Not used:** Kiro powers (none installed), Kiro CLI, Kiro Web.
- The optional AI compiler in the product uses the OpenAI API at runtime. Kiro was used only to build the project.

## Honest limitations

No physical field validation. GPS is simulated in tests. No road routing. AI is optional and budget-capped. The Geographic map depends on the public OpenFreeMap instance. Review fixes on `wip/review-fixes` are unverified and not deployed. The `home-*` screenshots are stale. The repository is private until the owner publishes it.
