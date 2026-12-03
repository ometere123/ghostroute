import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { confirmedCount, createInitialState, tryTransition } from "../state-machine/index";
import type { NavigationAction, NavigationState } from "../types/index";
import { gpsAssist } from "./gpsAssist";
import type { ProximityVerdict } from "./proximity";

const verdictArb: fc.Arbitrary<ProximityVerdict> = fc.record({
  kind: fc.constantFrom("near" as const, "not-near" as const, "uncertain" as const, "no-anchor" as const),
  distanceM: fc.option(fc.double({ min: 0, max: 20_000_000, noNaN: true }), { nil: null }),
  reason: fc.constantFrom(
    "NO_ANCHOR" as const,
    "INVALID_FIX" as const,
    "POOR_ACCURACY" as const,
    "STALE_FIX" as const,
    "WITHIN_THRESHOLD" as const,
    "BEYOND_THRESHOLD" as const,
    "BORDERLINE" as const,
  ),
});

const actionArb: fc.Arbitrary<NavigationAction> = fc.constantFrom(
  { type: "START" as const },
  { type: "CONFIRM" as const },
  { type: "REPORT_UNCERTAIN" as const },
  { type: "ADVANCE" as const },
  { type: "BACK" as const },
);

/** Either an action to apply or a GPS verdict arriving between actions. */
const eventArb = fc.oneof(
  actionArb.map((action) => ({ kind: "action" as const, action })),
  verdictArb.map((verdict) => ({ kind: "gps" as const, verdict })),
);

describe("GPS assistance properties", () => {
  // Property 32: GPS proximity never confirms a checkpoint
  // **Validates: Requirements 22.2, 22.5**
  it("Property 32: GPS proximity never confirms a checkpoint", () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 8 }), fc.array(eventArb, { maxLength: 40 }), (n, events) => {
        let state: NavigationState = createInitialState(n);
        for (const ev of events) {
          if (ev.kind === "gps") {
            const snapshot = structuredClone(state);
            const hint = gpsAssist(state, ev.verdict);
            expect(state).toEqual(snapshot);
            // The hint is a plain hint object, not a navigation state.
            expect(hint).not.toHaveProperty("status");
            expect(hint).not.toHaveProperty("currentCheckpointIndex");
            continue;
          }
          const beforeIndex = state.currentCheckpointIndex;
          const beforeConfirmed = confirmedCount(state);
          const result = tryTransition(state, ev.action);
          if (!result.ok) {
            expect(state.currentCheckpointIndex).toBe(beforeIndex);
            continue;
          }
          state = result.state;
          if (ev.action.type !== "CONFIRM" && ev.action.type !== "ADVANCE") {
            expect(state.currentCheckpointIndex).toBe(beforeIndex);
            expect(confirmedCount(state)).toBe(beforeConfirmed);
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});
