# How Kiro was used

Everything below can be checked in the repository or in Kiro's local logs. Each item is labelled **Executed** (output or a log proves it ran), **Configured** (files exist, nothing shows them running) or **Not used**. Where the repo cannot show something, this document says so. The git history has 9 commits that each bundle large pieces of work, so it does not record the order in which individual defects were found.

## Summary

| Capability | Status | Evidence |
|---|---|---|
| Kiro IDE (chat, spec workflow, task execution) | Executed | `.kiro/specs/ghostroute/tasks.meta.json` (312 execution records), Kiro logs under `~/.kiro/logs` |
| Spec: clarify, requirements, design, tasks, review | Executed | `.config.kiro`, `requirements.md`, `design.md`, `tasks.md` |
| Spec task execution with parallel subagents | Executed | Wave graph in `tasks.md`, timestamps in `tasks.meta.json` |
| Property-based test statuses recorded by Kiro | Executed | 38 `pbtResults`, all `passed` in `tasks.meta.json` |
| Steering (6 files) | Executed (always-included files); 1 manual file is configured | `.kiro/steering/*.md`, code that follows them |
| Hook: typecheck on save | Executed once, on purpose (see Hooks) | `.kiro/hooks/hook-runs.log` line written by the hook |
| Hook: core property suite after a task | Configured; no evidence of running (the PostTaskExec hook) | `.kiro/hooks/vitest-after-task.json`; no run observed |
| Custom agents (4) | 3 executed (`route-guardian`, `map-ux-inspector`, `release-guardian`); `offline-sentinel` configured but not exposed as an invokable agent in this session, so not run | `.kiro/agents/*.md`; see "Custom agent runs". Review fixes are merged to main in 39066fc, verified and deployed |
| MCP servers | Playwright MCP: executed (live-site session, see "MCP-assisted verification"). Context7: configured, tools not loaded in this session, not used | `.kiro/settings/mcp.json` (committed) |
| Kiro powers | Not installed, not used | `~/.kiro/powers` has no installed powers |
| Kiro CLI, Kiro Web, Kiro Crew | Not used | Nothing in the repo or logs shows them |

## Audit of what exists (taken while writing this file)

Workspace `.kiro/`:

- `specs/ghostroute/`: `.config.kiro`, `requirements.md`, `design.md`, `tasks.md`, `tasks.meta.json`
- `steering/`: `product-vision.md`, `architecture.md`, `security.md`, `design-system.md`, `testing-standards.md` (all `inclusion: always`), and `release-verification.md` (`inclusion: manual`, added later)
- `hooks/`: `typecheck-on-save.json`, `vitest-after-task.json`, `scripts/typecheck-changed.mjs`
- `agents/`: `route-guardian.md`, `offline-sentinel.md`, `map-ux-inspector.md`, `release-guardian.md`
- `settings/`: `mcp.json` (committed; see MCP)

User-level `~/.kiro/` (contents only, no values read from secret files): `argv.json`, `settings/` with only state files (`cli.json`, `feed_state.json`, `survey_state.json`, `approve_for_me_offer_state.json`), `powers/registries` (empty), `logs/`, `sessions/`, `identities/`. There is **no** user-level `settings/mcp.json`, **no** `agents/`, **no** `steering/`, and **no installed powers**.

## Kiro IDE

The project was built in the Kiro IDE. The spec file `.config.kiro` records `workflowType: fast-task`, `specType: feature`. All 312 task execution records in `tasks.meta.json` carry one chat session id (`sess_47870072-...`), so the tasks were driven from one long orchestrating session that dispatched spec-task-execution subagents.

## Quick Spec flow

Fast-task workflow: clarify, requirements, design, tasks, review. The artifacts are `requirements.md` (29 requirements, EARS-style acceptance criteria), `design.md` (components, data model, API contract, 41 correctness properties) and `tasks.md` (62 top-level tasks, 130 checkbox items with sub-tasks, 11 marked optional). The chat transcript of the clarify and review steps is not stored in the repo, so only the resulting files are claimed.

How the chain drove the code: Task 2 turned the data shapes into Zod schemas in `packages/core`, which every other package imports (Requirements 19.2 to 19.4). Task 12 turned navigation Requirements 10.1 to 10.3 and 11.3 into the pure `transition(state, action)`, tested by Properties 16 and 18. Task 13.7 turned publication Requirements 5.1 to 5.3 into `evaluatePublishGate`, which both the web editor and the API re-check (Properties 5 and 30). Property numbers appear in test comments, so a reader can go from requirement to property to test.

No controlled comparison with vibe coding exists, so none is claimed.

## Requirements and design evolution

| | Original | After the additive update |
|---|---|---|
| Requirements | 19 | 29 (Requirements 20 to 29) |
| Correctness properties | 31 | 41 (Properties 32 to 41) |
| Tasks | 50 | 62 |
| Workstreams | 8 | 9 (Workstream 9: approved additions) |

The update was additive, not a rewrite. Commit `9b42405` shows it: `requirements.md` +152 lines (free-tier deployment, optional geographic anchors, supporting GPS, adventure and geographic maps, AI-assisted compilation, dual compiler selection, AI cost control, offline drafts and queued publication, visual identity, verification of additions), `design.md` +95 lines, `tasks.md` +221 lines. The Workstream 9 tasks (51 to 62) were approved after tasks 1 to 46 were done. The dependency graph runs them before tasks 47 to 50. Each task keeps the invention boundaries from `product-vision.md`; the GPS requirement is explicitly "supporting" and never confirms.

While writing this document the stale overview text in `tasks.md` ("eight workstreams", "31 properties") and the steering references ("31 correctness properties", "exactly three packages") were updated to the current numbers. Checkboxes were not touched.

## Task execution, waves and parallel subagents

`tasks.md` ends with a JSON dependency graph of **38 waves** (id 0 to 37). Independent tasks share a wave, for example wave 5 holds property tests 12.1, 12.2 and 13.1 to 13.7, wave 23 holds 51.1, 52.1 and 53.1, and wave 28 holds 55.1, 56.1, 57.1, 58 and 59.1.

`tasks.meta.json` holds 130 execution-history entries (312 records) and 38 PBT results, all `passed`. Timestamps are consistent with parallel subagents: PBT sub-tasks 12.1, 13.1 and 13.6 all record 10:53 on 3 Dec 2026, 32.1, 32.2, 33.1 and 33.2 record 13:46, and 51.2, 51.4 and 53.2 record 16:03 (local time of the machine that read the file). Kiro's log also records handoffs to the `spec-task-execution` subagent (for example `spec.preTaskExecHandoff.notReady` for task "59.2 Style the GPS, map and AI UI" in `~/.kiro/logs/20261203T221816898-8584/kiro.log`). That line shows a handoff was attempted and was not ready at that moment; it is not proof of completion.

The task counts in `tasks.md` change as the final documentation and release tasks finish, so this file does not freeze them.

## Steering strategy

Steering files are written as hard prohibitions an agent can check its own output against. Rules that changed code:

| Rule (file) | What it changed |
|---|---|
| Fixed recovery fallback text (`product-vision.md` boundary 4) | `RECOVERY_FALLBACK_MESSAGE` in `packages/core/src/state-machine/index.ts`, tested by Property 20. The state machine never suggests a direction |
| GPS never confirms (`product-vision.md` boundary 5, Requirement 22.5) | Proximity verdict is advisory; `packages/core/src/geo/gpsAssist.property.test.ts` (Property 32) |
| Coordinate privacy (`security.md`, Requirement 22.7) | No traveler coordinates in request bodies, URLs or reports; `apps/web/src/flows/navigate/noCoordinates.property.test.tsx` (Property 39) |
| Token redaction (`security.md`) | `redactString` in `apps/api/src/logger.ts`, used by the Worker request log. Zod messages go through the same redactor in `apps/api/src/handlers/http.ts` |
| Uniform 403 for invalid, expired or revoked tokens (`security.md`) | Single `FORBIDDEN_MESSAGE` ("This link or token is not valid.") in `middleware/capability.ts` and the handlers, covered by `apps/api/src/routes/auth.test.ts` and the e2e authorization matrix |
| Hash-only token storage (`security.md`) | `apps/api/src/db/tokens.ts`, `token.service.ts` |
| AI grounding (`product-vision.md` boundary 8, Requirement 24.4 to 24.5) | Items without a verbatim source span are dropped; `aiGrounding.property.test.ts` (Property 35) |
| Immutable versions (`product-vision.md` boundary 6) | SQLite and D1 triggers `trg_route_versions_immutable` and `trg_route_versions_no_delete` |
| Palette and contrast (`design-system.md`) | `apps/web/src/styles/contrast.test.ts`, axe checks in `tests/e2e/a11y.spec.ts` |
| Honesty about results (`testing-standards.md`) | Raw results kept in `TEST-RESULTS-RAW.md` instead of summaries |

Limits: the steering files do not prove the agent obeyed them on every edit. They are the stated rules; the tests above are what enforce them.

## Hooks

### Before

`.kiro/hooks/` contained two files, `eslint-fix-on-save.json` and `vitest-after-task.json`. I first assumed they were written in a guessed or outdated format. The current docs ([hooks overview](https://kiro.dev/docs/hooks/), [triggers](https://kiro.dev/docs/hooks/types/)) show the format is the same standalone `.kiro/hooks/*.json` with `version: "v1"`, `trigger` (PascalCase), optional `matcher` (a regex on the file path for file triggers) and `action: {type, command|prompt}`. So the trigger names and structure were already valid. One detail was wrong: `timeout` belongs on the hook, not inside `action`.

Log evidence on whether they ever ran (`~/.kiro/logs/*/kiro.log`):

- Session started 3 Dec 09:16: `hooks.reload.loaded {"read":0,"registered":0}`. The hooks were created by the `createHook` tool at about 10:07 in the same session, and Kiro logs "hooks load at session start". So in that session they were not registered, and could not fire during the task executions that ran there.
- Session resumed 3 Dec 22:18: `hooks.reload.loaded {"read":2,"registered":2}`. Both files were registered from then on, so the format was accepted.
- No log line or output in any session shows either hook running. ESLint is not installed, so the ESLint hook could not have produced a fix.

### After

| File | Trigger | Action |
|---|---|---|
| `typecheck-on-save.json` | `PostFileSave`, matcher `(packages/core|apps/(api|web|worker))/src/**/*.ts(x)` | `node .kiro/hooks/scripts/typecheck-changed.mjs`: reads the event from STDIN, finds the package, runs `tsc --noEmit -p <package>` with the repo's own TypeScript. No new dependency. Appends a line to `.kiro/hooks/hook-runs.log` per run |
| `vitest-after-task.json` | `PostTaskExec` | `npm run test -w @ghostroute/core -- property` (core property suite only, not the monorepo) |
| Release verification | none (manual steering file) | `.kiro/steering/release-verification.md`, `inclusion: manual`, run as `/release-verification`. The docs say new manual hooks can no longer be created in the IDE and recommend manual steering instead, so the requested `userTriggered` hook was not written |

The ESLint hook was deleted.

### Execution evidence for the save hook

Test performed: deleted `.kiro/hooks/hook-runs.log`, then re-saved `packages/core/src/geo/index.ts` through the agent's file-write tool with identical content (SHA-256 unchanged, `git status` clean for that file).

Result: within 20 seconds `.kiro/hooks/hook-runs.log` existed with the line
`2026-12-04T00:40:41.679Z typecheck-changed pkg=packages/core exit=0 ms=7636`.
Nothing else wrote that file after deletion (the script's earlier manual run had been wiped before the test), so the `PostFileSave` hook executed and `tsc --noEmit -p packages/core` exited 0. This is one observed run. The hook's output did not appear in the chat, so the log file is the evidence. Kiro's own log has `ContextualHookInvoked` events at the same instant, but that event type also appears hundreds of times in sessions with no hooks registered, so it is not used as proof.

Not observed: any run of `vitest-after-task.json` (`PostTaskExec`).

## Custom agents

**Configured, four agents** in `.kiro/agents/` (Markdown with YAML front matter, the current format per the [configuration reference](https://kiro.dev/docs/custom-agents/configuration-reference/)):

| Agent | Responsibility | Tools and permissions |
|---|---|---|
| `route-guardian` | Reviews code for the six invention boundaries plus the GPS (7) and AI (8) boundaries | `read` only; writes and shell denied; `.env*` denied |
| `offline-sentinel` | Reviews offline-first rules: IndexedDB before render, no network to advance, report back-off, service worker, queued publishing | `read` only; writes and shell denied; `.env*` denied |
| `map-ux-inspector` | Palette, WCAG, 320 px, schematic map not shown as geography, status never color-only | `read` only; writes and shell denied; `.env*` denied |
| `release-guardian` | Typecheck, scoped tests, web build and secret scan; reports real exit codes | `read` and `shell`; shell allow-list for typecheck, scoped vitest, build, `check:secrets`, read-only git; deny for install, deploy, wrangler, vercel, push, reset, delete, reading env files; writes denied |

Each prompt cites the steering files it enforces. Whether these files load and behave as intended is not proven by their existence. Kiro's log shows a `custom_agent.tool_selection` count change (32 to 35) when the files were written, which suggests they were picked up, but that is an inference.

### Custom agent runs

Three of the four agents were run. `route-guardian` and `map-ux-inspector` are read-only reviewers. `release-guardian` runs the release verification steps.

| Agent | Run | Findings |
|---|---|---|
| `route-guardian` | Read-only review of the code | 0 blockers, 6 should-fix, 6 notes. Main items: the server publish gate does not receive clarification questions; AI step order, landmark spans and recovery spans were not constrained to their step; the prompt delimiter could be closed by user text; decorative map icons could look like landmarks |
| `map-ux-inspector` | Review of 6 of the 74 screenshots (not all) | 1 blocker: stale home screenshots still saying "It has no GPS" (the live code is already correct). Should-fix: recovery intro shown together with the fallback text, the 44 px report button, the cropped demo map on mobile, the empty geographic pane in screenshots, the "You are here" label, Hybrid captions and decorative icons |

**Status:** the review fixes are merged to `main` (HEAD 39066fc), verified and deployed. Branch `wip/review-fixes` is superseded and contains nothing extra.

`offline-sentinel` is configured in `.kiro/agents` but is not exposed as an invokable agent in this Kiro session, so it was **not run**.

## MCP-assisted verification (executed)

Playwright MCP (Microsoft `@playwright/mcp`, configured in `.kiro/settings/mcp.json`) was used to drive a browser against the **live site**, https://ghostroute-kiro.vercel.app, with the synthetic route "Synthetic demo walk (test data)". Findings:

- The share-link token was stripped from the address bar.
- Hybrid is the default view for an anchored route.
- Only visited checkpoints were shown (no future preview).
- Progress stayed "1 of 3 confirmed" across the view switch.
- 0 console errors. 7 warnings, all from the OpenFreeMap style (shield filters, missing "gate" sprite), none from GhostRoute code.

| | |
|---|---|
| ![Hybrid view on the live site](screenshots/prod-mcp-hybrid-1280.png) **Hybrid:** real OpenFreeMap tiles plus the schematic map | ![Geographic view on the live site](screenshots/prod-mcp-geographic-1280.png) **Geographic:** real tiles, a dashed straight connector between anchored checkpoints 1 and 2, the legend "Dashed lines are straight lines between points, not roads or walking paths", and attribution |

**Playwright library vs Playwright MCP.** The e2e suite in `tests/e2e/` uses the `@playwright/test` library through `npm run test:e2e`. That is ordinary test code and does not involve Kiro MCP. Playwright MCP is what the Kiro agent used for the live session above.

**Context7 MCP** is configured in the same file, but its tools were not loaded in this session, so it was **not used**. Powers: none installed, none used.

## MCP configuration

`.kiro/settings/mcp.json` is committed with Playwright MCP and Context7. (The agent could not write that path itself because of a Kiro permission rule; an earlier copy of the content is in `docs/submission/mcp.workspace.json.example`.)

It lists two trusted servers using the documented schema ([MCP configuration](https://kiro.dev/docs/mcp/configuration/)): Microsoft's Playwright MCP (`npx @playwright/mcp@latest`) and Upstash Context7 (`npx -y @upstash/context7-mcp`). No secrets, no env values, `autoApprove` limited to read-only tools (snapshot, screenshot, console and network reads; library lookup). No Cloudflare servers. Both are fetched by `npx` at first start, which needs network access.



## Powers

**Not installed, not used.** `kiro_powers list` returned none, and `~/.kiro/powers` has only an empty `registries` folder. Installing is a Kiro IDE action. To try one: open the Powers panel in the Kiro sidebar, search for "Context7" (or another power such as one for Cloudflare or Playwright if listed), choose Install, then mention a matching keyword in chat so Kiro activates it ([powers docs](https://kiro.dev/docs/powers/)). Nothing in this project depends on a power.

## Property-based testing

41 properties (Property 1 to 41 in `design.md`), implemented with fast-check inside Vitest, at least 100 runs each (some use 200 or 300). Tests carry tags such as `// Property 12: ...` and `**Validates: Requirements 6.1, 6.2**`. The complete property-to-file table is in [TEST-REPORT.md](TEST-REPORT.md). Files named `*.property.test.ts` live in:

- `packages/core/src/{compiler,geo,state-machine,utils}/` (answer gate, GPS assist, Haversine, proximity, single checkpoint, reorder round trip)
- `apps/api/src/{handlers,routes,services/ai}/` (compile fallback, reports, response conformance, validation gate, AI grounding, ledger)
- `apps/web/src/idb/` (offline store, sync manager) and `apps/web/src/flows/navigate/noCoordinates.property.test.tsx` (Property 39)
- `apps/worker/test/adapters.property.test.ts` (D1 vs SQLite differential, Property 41)
- `tests/integration/queuedPublication.property.test.ts`

Other properties sit in co-located `*.test.ts` files; see TEST-REPORT.md for each. Kiro recorded 38 PBT results, all `passed` (`tasks.meta.json`).

The Property 41 coverage guard failed twice because random sequences did not reach the "denied" and "dedup" paths. That was a weakness in the test, fixed with a fixed example sequence while keeping 100 random runs (`TEST-RESULTS-RAW.md`).

## Real defects found and fixed

Commit is the first commit that contains the file; the git history does not say which commit introduced each fix.

| Defect | Evidence | First commit with the file |
|---|---|---|
| Test harness exhausted Windows ephemeral ports (`EADDRINUSE`) | `apps/api/src/routes/testkit.ts` comment; one listening server per test process; root `test` script runs suites sequentially | `15bac2f` |
| D1 binding name mismatch (`ghostroute_db` vs `env.DB`) | `DEPLOYMENT-STATUS.md`; `apps/worker/wrangler.toml` comment | `9b42405` |
| Whitespace-only landmark cue passed the publish gate | `blankCue` generator and named test in `publishGate.test.ts` | not traced (file moved) |
| Zod error messages echoed submitted values, so a token in the wrong field could come back in a 422 | `apps/api/src/handlers/http.ts` redacts per-field messages (`security.md` rule) | `15bac2f` |
| `routes.pending_reports` went stale | `buildSyncPendingReportsStatement` in `apps/api/src/db/reports.ts`; asserted in `api.integration.test.ts` and `reports.test.ts` | `15bac2f` |
| 409 on publish carried the route id only in the message text | parsed in `apps/web/src/flows/publish/publishRoute.ts` and `syncManager.ts`; queued replay treats 409 as already created | `9b42405` |
| Queued reports lost the recipient credential after reload | IndexedDB v2 `recipientCredentials`; `syncManager.ts` keeps the report queued (Property 29) | `9b42405` |
| e2e specs and Worker tests had no type-check project | `tests/e2e/tsconfig.json`, `apps/worker/test/tsconfig.json` | `479fe8c`, `c4f3ce5` |

## What Kiro did not do

- No Kiro CLI, Kiro Web or Kiro Crew runs are claimed.
- No power has produced a result in this project, and Context7 MCP was not used. The custom agents run were oute-guardian, map-ux-inspector and elease-guardian; offline-sentinel was not run.
- The `vitest-after-task` hook has never been observed running.
- The clarify and review chat steps of the spec flow are not stored in the repo.
- Time saved per task, and which defects Kiro would have missed, are not measured.

## Development-time Kiro versus runtime OpenAI

These are separate. Kiro (the IDE agent, specs, steering, subagents) was used while building GhostRoute. The shipped product's optional AI compiler calls the OpenAI Responses API from the server (`apps/api/src/services/ai/`), reads `OPENAI_API_KEY` and `OPENAI_MODEL` from the environment, is capped by a usage ledger, and is never called during navigation. The product works with the rules compiler alone. Kiro is not part of the running application.
