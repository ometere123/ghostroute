import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import {
  availableActions,
  createInitialState,
  tryTransition,
  visibleCheckpointIndex,
} from "./index";
import type { NavigationAction } from "../types/index";

const ACTIONS: NavigationAction["type"][] = ["START", "CONFIRM", "REPORT_UNCERTAIN", "ADVANCE", "BACK"];

describe("navigation single-checkpoint display", () => {
  // Property 18: Navigation single-checkpoint display
  // **Validates: Requirements 10.1, 10.2**
  it("shows exactly one in-range checkpoint in ACTIVE/UNCERTAIN, none otherwise", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 12 }),
        fc.array(fc.constantFrom(...ACTIONS), { minLength: 0, maxLength: 80 }),
        (n, actions) => {
          let state = createInitialState(n);
          let prevMax = 0;
          const check = () => {
            const visible = visibleCheckpointIndex(state);
            if (state.status === "ACTIVE" || state.status === "UNCERTAIN") {
              expect(visible).not.toBeNull();
              expect(Number.isInteger(visible)).toBe(true);
              expect(visible!).toBeGreaterThanOrEqual(0);
              expect(visible!).toBeLessThan(n);
              expect(visible).toBe(state.currentCheckpointIndex);
              // never beyond the furthest checkpoint reached so far
              expect(visible!).toBeLessThanOrEqual(prevMax);
            } else {
              expect(visible).toBeNull();
            }
          };
          check();
          for (const type of actions) {
            const r = tryTransition(state, { type } as NavigationAction);
            if (!r.ok) continue;
            state = r.state;
            prevMax = Math.max(prevMax, state.currentCheckpointIndex);
            check();
            // the offered actions are always valid transitions
            for (const t of availableActions(state)) {
              expect(tryTransition(state, { type: t } as NavigationAction).ok).toBe(true);
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
