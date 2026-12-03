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

## What GhostRoute is not

- Not a generic map app. It has no tile maps, geocoding, GPS routing or turn-by-turn from map data.
- Not a chatbot. There is no free-form conversational assistant that answers navigation questions.
- Not a source of geography. The `RouteMap` component is a schematic of checkpoint order and status, not a geographic drawing.

## Invention boundaries (non-negotiable)

1. **No fabricated geography or distances.** The system never invents distances, street names, compass bearings, travel times or landmarks. Only information the author wrote or explicitly confirmed may appear in a route.
2. **Ambiguity is never silently resolved.** Low-confidence landmarks, duplicate descriptions, gaps and contradictions each produce a Clarification Question. An unresolved question blocks publication. The compiler may propose answers, but only the author's explicit selection or free text (at least 3 characters) resolves a question.
3. **Unresolved ambiguity never becomes confirmed navigation.** A route with open questions, a checkpoint without an instruction, or a checkpoint without a landmark cue cannot be published, so a traveler never sees it.
4. **Uncertainty is shown, not hidden.** When a traveler cannot find a landmark, show only the author's recovery instructions. If none exist, show the fixed fallback message: "The author has not provided recovery instructions for this step. Consider contacting the person who shared this route." Never suggest a direction.
5. **The traveler confirms, the system does not infer.** Progress advances only on an explicit "I'm here" confirmation. Only the current checkpoint is shown, and future checkpoints are never previewed to travelers.
6. **Published versions are immutable.** Corrections create a new version. Old versions are marked superseded and kept.

## Principles

- Offline is the normal case, not an edge case. Navigation must never need the network.
- Authors own their routes. Sharing is by unguessable capability token, and authors can rotate or revoke it.
- Playful but honest. The look is a colorful illustrated adventure map. Ghost characters mark uncertain, missing or stale landmarks. See `design-system.md`.

## Source of truth

Requirements and design live in `.kiro/specs/ghostroute/requirements.md` and `design.md`. If a change conflicts with them or with this document, ask the user before proceeding.
