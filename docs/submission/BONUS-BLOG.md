# Bonus blog draft: Building GhostRoute with Kiro

Status: **draft, not published.** The Bonus Blog must be public and published during the Submission Period (RELEASE-CHECKLIST.md row 18). Add the Kiroween 2026 mention and the final link before publishing. Facts in this draft come from the repository records (KIRO-USAGE.md, TEST-REPORT.md).

---

## Directions by landmark, followed offline

In many Nigerian communities, and in places like them, people give directions by landmark: "turn left at the blue gate, then Mr Tunde's kiosk." Those directions are ambiguous, skip steps, and go stale when a landmark changes. GhostRoute (https://ghostroute-kiro.vercel.app) compiles such text into a route of checkpoints. The author resolves every ambiguity before publishing, and a traveler follows the route one checkpoint at a time, offline, confirming "I'm here" at each step.

I built it for Kiroween 2026 in the Frankenstein category, using Kiro throughout.

## Specs first

The project started as a Kiro spec: requirements, a design with correctness properties, and a task plan. It grew from 19 requirements and 31 properties to 29 requirements, 41 properties and 62 tasks. Tasks ran in dependency waves with parallel subagents. Kiro recorded 38 property-test results in the task metadata, all passed. A few properties (6, 7 and 39, possibly 34) have no entry there, but their tests ran and passed in the final regression.

## Steering as the product's rules

The non-negotiables went into steering files: never invent geography or distances, never silently resolve ambiguity, only the traveler's confirmation advances a journey, published versions are immutable, secrets and tokens are never logged. Because these were written down, both the agent and the tests had something concrete to check against.

## Property-based tests

Each correctness property became a fast-check test with at least 100 runs. The tests found real defects that reading code had missed, and they are recorded in TEST-REPORT.md. One example: a coverage guard in the adapter-equivalence property depended on rare random paths, so the fix was a deterministic example added to the run, without lowering the run count.

## Hooks

One hook ran a typecheck when source files were saved, and it left a log entry. A second hook, meant to run the core property suite after a task, has no evidence of running, so I do not claim it.

## Custom agents

Three custom agents ran against the project:

- **route-guardian** reviewed the invention boundaries. It found 0 blockers and 6 should-fix items, including the server publish gate not receiving clarification questions, and AI step order and spans not tied to their step.
- **map-ux-inspector** reviewed the palette, accessibility and mobile rules. It found 1 blocker (stale screenshots) plus items such as the recovery intro, a 44 px report button and a mobile demo map.
- **release-guardian** reviewed the release. It found that `.playwright-mcp/` was not git-ignored and that some documentation lines were stale.

The findings were fixed on main and verified, then deployed. A fourth agent, offline-sentinel, is configured but was not exposed as an invokable agent in my session, so it did not run.

## Playwright MCP on the live site

The end-to-end suite uses the Playwright library. Separately, I used Playwright MCP to drive the live site. The share-link token was stripped from the address bar, Hybrid was the default map view for an anchored route, only visited checkpoints appeared, progress stayed at "1 of 3 confirmed" when switching views, and there were 0 console errors. The 7 warnings came from the OpenFreeMap style, not from GhostRoute code. I did not use Context7 MCP or any Kiro powers.

## What is still unproven

No one has walked a real route with GhostRoute, and GPS was only simulated in tests. The Geographic map depends on the public OpenFreeMap instance, and it shows straight dashed lines, not roads.
