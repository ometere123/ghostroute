---
inclusion: manual
---

# Release verification (on demand)

Invoke with `/release-verification` or `#release-verification` in chat. Kiro's current docs do not allow creating new "manual" hooks, so on-demand workflows are manually included steering files.

Run in order and report real exit codes and counts. Do not claim a step passed unless you saw it pass.

1. `npm run typecheck` (core, api, worker, web, e2e project).
2. `npm run build -w @ghostroute/web`, then `npm run check:secrets` (scans `apps/web/dist`, never prints matched values).
3. Report anything not run, with the reason.

Boundaries: do not deploy, do not read `.env.local`, do not install packages.
See `testing-standards.md` for the definition of done and `security.md` for redaction rules.
