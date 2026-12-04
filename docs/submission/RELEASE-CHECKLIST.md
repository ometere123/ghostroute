# Release checklist

## Source of the requirements

Fetched from https://kiroween.devpost.com/rules (Kiroween 2026 Official Rules, "Updated November 16, 2026"). The overview page (https://kiroween.devpost.com/) returned HTTP 403 to the fetch tool, so the overview was not read. Everything below comes from the rules page. Rules can change, so re-read the page before submitting.

Key dates (Pacific Time, from section 1): Submission Period October 30, 2026 9:00 am to **December 4, 2026 2:00 pm**. "No extensions will be granted. Late Submissions will not be accepted." Judging December 16, 2026 to January 29, 2027. Winners about February 3, 2027.

Status legend: **Done** (verifiable in the repo or records), **Draft** (text ready, not submitted), **OWNER ACTION** (only the owner can do it), **Open**.

## Requirements mapped to status

| # | Official requirement | Status | Evidence or what remains |
|---|---|---|---|
| 1 | Working software application built using Kiro (IDE, CLI, Web and/or Crew). "Insufficient use of Kiro will result in disqualification" | Done | `.kiro/` specs, steering, hooks. See KIRO-USAGE.md |
| 2 | Enter one category: Resurrection, **Frankenstein**, Skeleton Crew or Costume Contest. Frankenstein is "stitch together a chimera of technologies into one app" | Draft | Frankenstein chosen. Select it in the form. Justification is in DEVPOST-SUBMISSION.md |
| 3 | New project: created after the Submission Period start (Oct 30, 2026). Disclose any other pre-existing code | Done | First commit `25d2f7d` is dated 2026-12-03 12:06 (+01:00). No pre-existing project code is known. Standard frameworks and libraries only. Owner to confirm nothing was copied from an earlier project |
| 4 | URL to a functional application. Judges may test. Project must be free to access, with no restriction, until the Judging Period ends (Jan 29, 2027) | **OWNER ACTION** | API is live: https://ghostroute-api.delealufejoel.workers.dev. The web app is **not deployed**: Vercel dashboard deploy pending (DEPLOYMENT.md). Without the web URL there is no application URL to submit. Keep both deployments up and free through Jan 29, 2027 |
| 5 | Text description of features and functionality | Draft | DEVPOST-SUBMISSION.md |
| 6 | Demo video: **less than 3 minutes**, shows the project working on its device, **uploaded and public on YouTube**, no third-party trademarks or copyrighted music without permission | **OWNER ACTION** | Script (target 2:50) is in DEMO-SCRIPT.md. Video is not recorded. Record, keep under 3:00, upload as Public, add the link |
| 7 | **Public** URL of a **GitHub** repository (not GitLab or Bitbucket) | **OWNER ACTION** | Repo is https://github.com/ometere123/ghostroute and is currently **private**. The owner said to keep it private until they authorize. It must be made public before submitting. Not changed by this work |
| 8 | Repo must contain all source, assets and instructions to be functional | Done | Monorepo with root README quick start and `.env.example`. Owner should verify a fresh clone with `npm ci` and `npm run dev` after publishing |
| 9 | Repo must be **open source with a license file**, detectable and visible in the repo's About section | Open | `LICENSE` (MIT) is tracked. Its copyright line reads "Copyright (c) 2025 GhostRoute contributors"; owner to confirm that is the intended notice. After making the repo public, check GitHub shows "MIT license" in About. Not verifiable while private |
| 10 | `/.kiro` directory at the repo root, **not** in `.gitignore` | Done | `.gitignore` has no `.kiro` entry. `git ls-files .kiro` lists 12 tracked files. Latest edits to `.kiro/specs/ghostroute/tasks.md` and `tasks.meta.json` were uncommitted when this was written, so commit and push them |
| 11 | Identify category and any bonus category | **OWNER ACTION** | Category: Frankenstein. Bonus categories are optional (rows 17 to 20) |
| 12 | Write-up on how Kiro was used (IDE/CLI/Web/Crew, custom agents, hooks, spec-driven, steering, MCP, PBT, powers) | Draft | KIRO-USAGE.md. It states plainly that custom agents, MCP and powers were not used |
| 13 | Submission materials in English | Done | All docs are in English |
| 14 | Third-party integrations: entrant must be authorized under each tool's terms | Open | OpenAI API (own key), OpenFreeMap with OpenMapTiles and OpenStreetMap attribution (shown in the app), Cloudflare, Vercel. Owner to confirm terms are met, in particular use of the public OpenFreeMap instance |
| 15 | Original work, no IP violations; synthetic data only | Done | All fixtures and screenshots are synthetic. Owner to confirm ownership and that the screenshots and video contain no third-party marks |
| 16 | Eligibility: age of majority, team of at most 3, one appointed Representative, region restrictions on the owner's residence, Kiro regional restrictions | **OWNER ACTION** | Owner confirms eligibility under section 3 and section 4 of the rules |
| 17 | Optional: Social Blitz bonus. Post starting with `#KiroweenHackathon26` during the Submission Period, link in the form | Open (optional) | Not done |
| 18 | Optional: Bonus Blog. Public blog post about Kiro and the build, mentioning Kiroween 2026, published during the Submission Period | Open (optional) | Not done |
| 19 | Optional: Best Student, Best Startup, Ghost of Kiroween Past, Kiro Crew | Not claimed | No evidence in the repo to support these |
| 20 | Kiro credits: request by Dec 1, 2026 12:00 pm PT, redeem by Dec 4 | Not tracked | Informational only. Nothing in the repo shows whether credits were requested |

## Judging criteria (Stage Two, five equal criteria, 20% each) and where the evidence is

| Criterion | What the submission shows | Where |
|---|---|---|
| Potential Impact | Landmark-based directions in Nigerian and similar communities. Honest that no field validation was done | README, DEVPOST-SUBMISSION.md |
| Technological Implementation | Kiro use (specs, steering, hooks, 41 properties), shared handlers on Workers and Express, ledger atomicity | KIRO-USAGE.md, ARCHITECTURE.md |
| Design | Illustrated adventure-map design system, AA contrast checks, 44 px targets, 320 px viewport tests | Screenshots, `design-system.md` |
| Innovation | Compile, clarify, execute, repair loop. GPS that never confirms. AI limited to author's own words | README |
| Presentation | Video clearly showing the end-to-end flow | DEMO-SCRIPT.md (video not yet recorded) |

Stage One is pass/fail on theme fit and "reasonably applies the required tools".

## Engineering readiness (Task 50 items)

| Item | Status |
|---|---|
| Typecheck clean in all packages | Recorded clean for core, api, worker (task 54) and web, e2e (task 45). Re-run `npm run typecheck` after the dependency upgrades |
| Tests pass | See TEST-REPORT.md. Web unit and Playwright suites were last recorded before Workstream 9. Re-run `npm test` and `npm run test:e2e` and update the report |
| Production build of web and worker | Run `npm run build` and record the result. Not recorded in the raw files |
| Bundle secret scan | Run `npm run build` then `npm run check:secrets`. No result recorded |
| Worker deployed and healthy | Done (22 of 22 smoke checks) |
| Web deployed | **OWNER ACTION** (Vercel dashboard) |
| `WEB_ORIGIN` and `ALLOWED_ORIGINS` match the final Vercel domain | Set to `https://ghostroute-kiro.vercel.app`. Confirm the Vercel project gets exactly that domain |
| Dependency audit | Done. `npm audit --omit=dev`: 0 vulnerabilities after `react-router` 7.18.7 and `zod` 4.6.7. Full audit: 13 dev or build-time findings (6 moderate, 5 high, 2 critical). History scan: 0 matches. See [SECURITY-AUDIT.md](SECURITY-AUDIT.md). **Redeploy the Worker and rebuild the web app** because server dependencies changed |
| Secrets not in the repo | `.env*` and `.dev.vars` are git-ignored. `git ls-files` shows only `.env.example`. `OPENAI_API_KEY` is a Worker secret |
| Commit and push to the private repo | Open. Local changes were uncommitted when this was written |
| Make repo public | **OWNER ACTION**, only when the owner authorizes |
| Cap AI exposure before going public | The Worker is public and can spend the 4 USD total budget. A per-IP limit, daily cap (0.5 USD) and total budget are set. Set a provider-side limit on the OpenAI key too, since the ledger sees only this app's calls |

## Owner action list (in order)

1. Deploy the web app on Vercel (DEPLOYMENT.md) and confirm the domain is `ghostroute-kiro.vercel.app`.
2. Record the video (under 3:00), upload to YouTube as Public.
3. Commit and push all local changes.
4. When ready, make the GitHub repository public. Confirm the About section shows the MIT license and that `.kiro/` is visible.
5. Fill in the Devpost form from DEVPOST-SUBMISSION.md and KIRO-USAGE.md. Select category Frankenstein.
6. Submit before **December 4, 2026, 2:00 pm Pacific Time**.
7. Keep the app and Worker online and free to use until January 29, 2027.
