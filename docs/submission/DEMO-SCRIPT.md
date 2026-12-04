# Demo script (target 2:50, hard limit under 3:00)

The official rules say the video should be less than 3 minutes, show the project working on its target device, be public on YouTube, and not contain third-party trademarks or copyrighted music without permission. Judges need not watch past 3 minutes. See RELEASE-CHECKLIST.md.

**Not yet recorded.** The video URL is pending. Record against the live app, https://ghostroute-kiro.vercel.app (or `npm run dev` on localhost). The `home-*` screenshots were refreshed at 39066fc and show the current GPS copy.

## Synthetic sample route (label on screen: "Synthetic example route")

Paste this text. It is invented, not a real place:

> Start at the blue gate. Turn left at the big mango tree. Walk past the yellow kiosk, then stop at the green water tank.

This text produces the "no direction between the kiosk and the water tank" clarification question (as in `screenshots/ai-compile-1440.png`). The tank answer is typed live by the author: use "Turn right at the red pole, the tank is on your left." Everything is made up. Put a small caption "Synthetic data" on the first and last shots.

## Recording setup

- Chrome (or Chromium), 1440 px wide window for the author, a second Chrome **profile** (or an Incognito window) for the traveler. Two profiles keep IndexedDB separate.
- Traveler window: open DevTools (F12) and keep it docked so the Network tab's **Offline** toggle is reachable. To show a GPS hint, open DevTools, More tools, **Sensors**, and set a custom Location (a synthetic latitude/longitude close to the anchor you gave the checkpoint) and use "Use my location" in the author window the same way.
- Be signed in to nothing. Turn off notifications. Use a clean profile with no real bookmarks.
- For the AI badge: the live Worker was verified with AI available (`compiler: ai`, see TEST-REPORT). If you record locally without `OPENAI_API_KEY`, the badge reads "Compiled by GhostRoute server (rules)". Say which one is on screen and do not claim AI if it is not.
- No music, or royalty-free music you have rights to. Narrate live or record a voice track.
- Export under 3:00. Upload to YouTube as Public.

## Shot list

| Time | On screen | Narration |
|---|---|---|
| 0:00 to 0:10 | Home page, caption "Synthetic example route" | "Directions in many communities are given by landmark: the blue gate, the kiosk, the mango tree. GhostRoute makes those directions followable offline, without inventing anything." |
| 0:10 to 0:22 | Create page, paste the directions, click Compile | "An author pastes directions. A rules compiler always works. When AI is available, an AI-assisted compiler gives a better first draft, but it may only use the author's own words." |
| 0:22 to 0:34 | Review screen with the compiler badge and the yellow-highlighted text, one unresolved question | "The badge says which compiler ran. The system found a gap between the kiosk and the tank. It will not guess. Publish is blocked until the author answers." |
| 0:34 to 0:44 | Type the answer, Save answer, Continue | "Only the author's own answer resolves it." |
| 0:44 to 0:58 | Checkpoint editor; add a recovery instruction; click "Use my location" on one checkpoint (Sensors location set) | "The author edits checkpoints, adds recovery text, and can attach optional GPS anchors. The compiler never sets anchors." |
| 0:58 to 1:06 | Adventure map | "The Adventure map is a schematic. It works offline and never draws roads." |
| 1:06 to 1:16 | Preview and publish, show the share link page | "Publishing creates a secret share link. Only a hash is stored, and the author can rotate or revoke it." |
| 1:16 to 1:26 | Traveler profile: open the link, save the route; switch Hybrid then Geographic | "A second browser opens the link and saves the route to the device. Hybrid and Geographic views share one journey. Lines are straight, not roads." (If tiles do not render, say so and show the automatic fallback.) |
| 1:26 to 1:34 | Journey screen with the GPS hint | "Optional GPS gives a hint and a straight-line distance. It never confirms a checkpoint. Only 'I'm here' does." |
| 1:34 to 1:44 | DevTools Network, Offline; reload; tap "I'm here" | "Now offline. The page reloads from the service worker and the journey continues from the device." |
| 1:44 to 1:54 | Tap "I can't find it": recovery text; open the report modal, submit | "If the traveler cannot find a landmark, only the author's recovery text appears. The report is queued on the device." |
| 1:54 to 2:02 | Turn Offline off; saved list or banner shows the report synced | "Back online, the queued report syncs." |
| 2:02 to 2:20 | Author dashboard: report with count, correct the checkpoint, publish version 2 | "The author sees the deduplicated report, fixes the checkpoint and publishes version 2. Version 1 stays, marked superseded." |
| 2:20 to 2:30 | Traveler saved list: "Route Updated" badge; restart | "The traveler sees Route Updated and restarts on the new version." |
| 2:30 to 2:35 | Journey complete screen | "Journey complete." |
| 2:35 to 2:50 | Kiro evidence: `.kiro/specs/ghostroute/` (requirements, design, tasks), steering folder, hooks folder with the one `hook-runs.log` entry from typecheck-on-save, agents folder with the two real reviews (route-guardian and map-ux-inspector; the other two agents were not run, say so), terminal showing a property test run | "Built with Kiro: a spec with 41 correctness properties, a 62-task plan run in parallel waves, six steering documents, a typecheck hook that ran once, two read-only agent reviews, and property-based tests. All data here is synthetic and nothing has been field-tested yet." |

Total 2:50. Keep a 10 second margin; cut the map switch or the restart first if running long.

## What not to say

- Do not say the app was tested on a real route, or on a real phone's GPS.
- Do not show or read any token. The author link and recipient link contain secrets; blur them or use a throwaway route and revoke it afterwards.
- The review fixes (route-guardian, map-ux-inspector) are merged to main in 39066fc, verified and deployed, so they may be mentioned as shipped.
- Do not say "AI" over a shot whose badge says rules.

## Pre-flight check

1. https://ghostroute-kiro.vercel.app (or `npm run dev`) loads.
2. Both profiles start with an empty Saved list.
3. Offline toggle works and the app shell reloads from the service worker (Playwright test `offline.spec.ts` covers this behavior in Chromium).
4. Time a full run-through with a stopwatch before recording.
