---
inclusion: always
---

# Product Vision

GhostRoute turns informal, landmark-based human directions ("turn left at the blue gate, then Mr Tunde's kiosk") into structured, shareable routes that travelers can follow offline, one checkpoint at a time. It targets communities, such as Nigerian communities, where formal map data does not describe local routes well.

## What GhostRoute is

- A compiler from natural-language directions to a validated route graph of checkpoints and landmark cues.
- An authoring tool where the author resolves every ambiguity before publishing.
- An offline-first PWA for sequential, confirm-as-you-go navigation with author-written recovery instructions.
- A community repair loop: travelers report missing, changed or blocked landmarks, and authors publish corrected versions.
- A geo-discovery layer (author-side) with three workflows. A: plan a route between confirmed places and "Turn into a GhostRoute". B: look up landmark places during create and review, with explicit author acceptance. C: shared-route entry from the home map. A local-only, synthetic Demo_Journey lets a beginner try the flow without any network write.

## What GhostRoute is not

- Not a generic map app. It has no turn-by-turn navigation and never invents geography. Provider-supplied geocoding and routing from Geoapify, reached only through the Worker Geo_Proxy, are allowed when every result carries Provenance and Attribution (geo-discovery, Requirements 12 and 17). Optional GPS hints and an optional MapLibre map are supporting only; see boundaries 7 to 10.
- Not a chatbot. There is no free-form conversational assistant that answers navigation questions.
- Not a source of geography. The `RouteMap` component is a schematic of checkpoint order and status, not a geographic drawing.

## Invention boundaries (non-negotiable)

1. **No fabricated geography or distances.** The system never invents distances, street names, compass bearings, travel times or landmarks. Only information the author wrote or explicitly confirmed may appear in a route.
2. **Ambiguity is never silently resolved.** Low-confidence landmarks, duplicate descriptions, gaps and contradictions each produce a Clarification Question. An unresolved question blocks publication. The compiler may propose answers, but only the author's explicit selection or free text (at least 3 characters) resolves a question.
3. **Unresolved ambiguity never becomes confirmed navigation.** A route with open questions, a checkpoint without an instruction, or a checkpoint without a landmark cue cannot be published, so a traveler never sees it.
4. **Uncertainty is shown, not hidden.** When a traveler cannot find a landmark, show only the author's recovery instructions. If none exist, show the fixed fallback message: "The author has not provided recovery instructions for this step. Consider contacting the person who shared this route." Never suggest a direction.
5. **The traveler confirms, the system does not infer.** Progress advances only on an explicit "I'm here" confirmation. Only the current checkpoint is shown, and future checkpoints are never previewed to travelers.
6. **Published versions are immutable.** Corrections create a new version. Old versions are marked superseded and kept.
7. **GPS and maps only assist (Requirements 21 to 23).** A Proximity_Verdict never advances a journey; only "I'm here" does. Every distance is labelled "straight-line, not walking distance". Traveler coordinates are never sent in a request body, URL or report. The compiler never sets a Geographic_Anchor. Map tiles are never prefetched or cached by the service worker, and the schematic Adventure_Map works offline from saved data.
8. **AI only drafts, on the server, before publishing (Requirements 24 to 26).** An AI-proposed item survives only with a verbatim source span from the author's text. AI output goes through the same Publish Gate as the deterministic compiler. AI is never called during navigation. The key (`OPENAI_API_KEY`) never reaches the client bundle, logs, responses or repo, and spend is capped by the Usage_Ledger.
9. **Deployment shape (Requirement 20).** Web on Vercel, API on Cloudflare Workers with D1, local dev and tests on Express and SQLite. Both API runtimes call the same handlers.
10. **Provider geography is allowed only when labelled (geo-discovery, Requirements 12 and 17).** Geoapify geocoding and routing are reached only through the Worker; the key is backend-only. Provider data carries Provenance and Attribution. A routed path is labelled "Route path from Geoapify, saved by the route author", never as verified, and is shown only when non-stale; otherwise dashed connectors labelled "not roads" are used. Fabricating geography, distances, roads or routes is still forbidden. AI never supplies coordinates. GPS never confirms a checkpoint; only "I'm here" does. The Demo_Journey is local-only: it performs no network writes and touches no real saved routes, journeys or reports.

## Principles

- Offline is the normal case, not an edge case. Navigation must never need the network.
- Authors own their routes. Sharing is by unguessable capability token, and authors can rotate or revoke it.
- Playful but honest. The look is a colorful illustrated adventure map. Ghost characters mark uncertain, missing or stale landmarks. See `design-system.md`.

## Source of truth

Requirements (29) and design (41 correctness properties) live in `.kiro/specs/ghostroute/requirements.md` and `design.md`. The task plan has 62 tasks in 9 workstreams in `tasks.md`. If a change conflicts with them or with this document, ask the user before proceeding.
