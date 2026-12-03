---
inclusion: always
---

# Design System

The look is a **colorful, illustrated adventure map**. This palette is mandatory (Requirement 17.1). Do not substitute, desaturate or add off-palette brand colors.

## Palette

| Token | Name | Hex | Typical use |
|---|---|---|---|
| `leafGreen` | Leaf green | `#80A83E` | Confirmed checkpoints, success, primary progress |
| `tangerine` | Tangerine | `#FF9635` | Primary actions, highlights |
| `oceanBlue` | Ocean blue | `#08C5DF` | Links, info, current checkpoint |
| `sunshine` | Sunshine | `#FFD83D` | Attention, badges such as "Route Updated" |
| `ghostPurple` | Ghost purple | `#9061D9` | Ghost checkpoints: uncertain, missing, stale |
| `coral` | Coral | `#FF6B6B` | Errors, blocked path, blocking validation issues |
| `warmCream` | Warm cream | `#FFF8E7` | Page background, `theme_color` in the manifest |
| `inkCharcoal` | Ink charcoal | `#263238` | Body text, outlines |

Define them once as design tokens (`tokens.color` and CSS custom properties) and in `tailwind.config.ts`. Components reference tokens, never raw hex.

## Mode

Light mode is the default (Requirement 17.2). Dark mode is not required. If added later it must not be the default.

## Ghost checkpoints

Render the `GhostCheckpoint` ghost illustration for any checkpoint where a landmark is uncertain, missing or stale, or where a report has been filed (Requirement 17.6).

- Use Ghost purple plus a distinct shape (the ghost glyph) and a text label such as "Uncertain landmark". Never rely on color alone.
- Ghosts are friendly, not alarming. They mean "this part may have changed", not "error".
- Ghosts never show invented directions. Show only author-written recovery text or the fixed fallback message.

## Accessibility (WCAG 2.1 AA)

- Text and interactive elements meet AA contrast. Palette colors that fail as text on Warm cream (Sunshine, Ocean blue, Tangerine, Leaf green at small sizes) must not carry text. Put Ink charcoal text on them, or use them for fills and borders only. Check each pairing, don't assume.
- Every non-decorative image, icon and ghost illustration has a text alternative. Decorative ones use `alt=""` or `aria-hidden`.
- All actions work by keyboard with visible focus rings. Touch targets are at least 44 x 44 px.
- Status (confirmed, uncertain, blocked, stale) is conveyed by icon or label as well as color.
- Respect `prefers-reduced-motion`: ghost and compass animations must be disableable.
- Blocking validation issues appear in a top summary and inline next to the offending field, announced to screen readers.

## Outdoor readability and mobile-first

Travelers use the app outside in bright sun, often one-handed.

- Primary flows work from 320 px to 1440 px wide with no horizontal scroll or clipping (Requirement 17.3).
- Journey screen: large instruction text (at least 18 px), high contrast Ink charcoal on Warm cream, one checkpoint at a time, a large "I'm here" button, and a report action within 2 taps.
- Avoid thin type and low-contrast decorative text. Keep illustrations from reducing text legibility.
- Keep animation light, as devices are low-end and battery matters.

## Components

`GhostCheckpoint`, `RouteMap` (schematic, not geographic), `IllustratedLandmark`, `AdventureCard`, `CompassRose` (decorative), `ValidationGatePanel`, `ClarificationQuestionCard`. They live in `apps/web/src/components/` and follow the rules above.
