---
inclusion: always
---

# Testing Standards

## Tools

| Purpose | Tool |
|---|---|
| Unit and integration | Vitest (run with `vitest --run`, never watch mode in automation) |
| Property-based | fast-check, used inside Vitest |
| End-to-end and offline | Playwright (`tests/e2e/`) |
| API | Vitest with supertest against an in-memory SQLite database |

## Property-based tests

- The 41 correctness properties (Properties 1 to 41) in `.kiro/specs/ghostroute/design.md` are the PBT contract. Implement only the named properties. Propose new ones to the user before adding them.
- Run at least **100 runs** per property: `fc.assert(prop, { numRuns: 100 })` or more. Never lower it to make a test pass.
- Tag each test with its property and requirements, for example `// Property 12: Capability token uniqueness and format` and `**Validates: Requirements 6.1, 6.2**`.
- Write generators that stay inside the valid input space (valid UUIDs, non-empty strings, N >= 2 checkpoints) instead of filtering heavily.
- Core logic (compiler, graph validator, state machine, schemas) is tested without mocks. Core has no I/O, so it needs none.
- A failing property gives a counterexample. Decide whether the test is wrong, the code is wrong, or the spec is odd. Never edit acceptance criteria without asking the user.

## Unit tests

- Co-locate as `*.test.ts(x)` next to the source.
- Cover specific examples and edge cases: empty and 9-character input, exactly 2 checkpoints, a token at its expiry boundary, the 3rd duplicate report.
- Use synthetic fixtures from `tests/fixtures/`. Keep tests minimal and focused.
- Do not use mocks or fake data to force a pass. Test real behavior. Use fake timers only for time-dependent logic such as back-off and expiry.

## End-to-end

Playwright covers the critical flows: author compile, resolve, publish, share. Traveler save, go offline, navigate, recover, report. Reconnect and sync. Include a 320 px viewport check and an offline run with the service worker active.

## Honesty about results

- **Never claim a test passed unless it was run and you saw it pass.** If tests were not run, say so. If only some were run, say which.
- Report real counts and failures. Do not summarize a failing run as passing.
- When a PBT fails, record the counterexample. Do not quietly change the test or code to hide it.
- If a command could not run (missing dependency, environment limit), state that plainly.

## Definition of done

- `npx tsc --noEmit` is clean in all three packages.
- `vitest --run` passes for the affected packages.
- New behavior has a test, or an explanation of why not.
