import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  InvalidTransitionError,
  RECOVERY_FALLBACK_MESSAGE,
  availableActions,
  confirmedCount,
  createInitialState,
  getRecoveryText,
  transition,
  tryTransition,
  visibleCheckpointIndex,
} from "./index";
import type { NavigationState } from "../types/index";

const st = (
  status: NavigationState["status"],
  currentCheckpointIndex: number,
  totalCheckpoints: number,
): NavigationState => ({ status, currentCheckpointIndex, totalCheckpoints, recoveryEvents: [] });

const CTX = {
  routeId: "11111111-1111-4111-8111-111111111111",
  routeVersion: 1,
  now: "2024-01-01T00:00:00.000Z",
};

describe("transition: defined edges", () => {
  it("IDLE -> ACTIVE on START", () => {
    expect(transition(createInitialState(3), { type: "START" }).status).toBe("ACTIVE");
  });
  it("ACTIVE -> CHECKPOINT_CONFIRMED on CONFIRM", () => {
    expect(transition(st("ACTIVE", 1, 3), { type: "CONFIRM" }).status).toBe("CHECKPOINT_CONFIRMED");
  });
  it("ACTIVE -> UNCERTAIN records a recovery event when context is given", () => {
    const next = transition(st("ACTIVE", 1, 3), { type: "REPORT_UNCERTAIN" }, CTX);
    expect(next.status).toBe("UNCERTAIN");
    expect(next.recoveryEvents).toEqual([
      { routeId: CTX.routeId, routeVersion: 1, checkpointIndex: 1, timestamp: CTX.now },
    ]);
  });
  it("CHECKPOINT_CONFIRMED -> ACTIVE (not last) advances by one", () => {
    const next = transition(st("CHECKPOINT_CONFIRMED", 0, 2), { type: "ADVANCE" });
    expect(next).toMatchObject({ status: "ACTIVE", currentCheckpointIndex: 1 });
  });
  it("CHECKPOINT_CONFIRMED -> COMPLETE (last)", () => {
    const next = transition(st("CHECKPOINT_CONFIRMED", 1, 2), { type: "ADVANCE" });
    expect(next).toMatchObject({ status: "COMPLETE", currentCheckpointIndex: 1 });
  });
  it("UNCERTAIN -> CHECKPOINT_CONFIRMED on CONFIRM", () => {
    expect(transition(st("UNCERTAIN", 0, 2), { type: "CONFIRM" }).status).toBe("CHECKPOINT_CONFIRMED");
  });
  it("UNCERTAIN -> ACTIVE on BACK keeps the same index", () => {
    expect(transition(st("UNCERTAIN", 1, 3), { type: "BACK" })).toMatchObject({
      status: "ACTIVE",
      currentCheckpointIndex: 1,
    });
  });
  it("does not mutate its input", () => {
    const s = st("ACTIVE", 0, 2);
    transition(s, { type: "CONFIRM" });
    expect(s).toEqual(st("ACTIVE", 0, 2));
  });
});

describe("transition: invalid transitions", () => {
  const types = ["START", "CONFIRM", "REPORT_UNCERTAIN", "ADVANCE", "BACK"] as const;

  it("every action on COMPLETE throws", () => {
    for (const type of types) {
      expect(() => transition(st("COMPLETE", 1, 2), { type })).toThrow(InvalidTransitionError);
    }
  });
  it("ADVANCE cannot skip the confirm step", () => {
    expect(() => transition(st("ACTIVE", 0, 3), { type: "ADVANCE" })).toThrow(InvalidTransitionError);
  });
  it("ADVANCE from UNCERTAIN is rejected", () => {
    expect(() => transition(st("UNCERTAIN", 0, 3), { type: "ADVANCE" })).toThrow(InvalidTransitionError);
  });
  it("START is rejected unless IDLE", () => {
    expect(() => transition(st("ACTIVE", 0, 3), { type: "START" })).toThrow(InvalidTransitionError);
  });
  it("BACK is rejected from ACTIVE and CHECKPOINT_CONFIRMED", () => {
    expect(() => transition(st("ACTIVE", 1, 3), { type: "BACK" })).toThrow(InvalidTransitionError);
    expect(() => transition(st("CHECKPOINT_CONFIRMED", 1, 3), { type: "BACK" })).toThrow(
      InvalidTransitionError,
    );
  });
  it("rejects out-of-range index and empty route", () => {
    expect(() => transition(st("ACTIVE", 3, 3), { type: "CONFIRM" })).toThrow(InvalidTransitionError);
    expect(() => transition(st("IDLE", 0, 0), { type: "START" })).toThrow(InvalidTransitionError);
  });
  it("rejects malformed actions", () => {
    expect(() => transition(st("IDLE", 0, 2), { type: "JUMP" } as never)).toThrow();
  });
  it("tryTransition returns an error result instead of throwing", () => {
    const r = tryTransition(st("COMPLETE", 1, 2), { type: "CONFIRM" });
    expect(r.ok).toBe(false);
  });
});

describe("helpers", () => {
  it("UNCERTAIN always offers CONFIRM", () => {
    expect(availableActions(st("UNCERTAIN", 0, 2))).toContain("CONFIRM");
  });
  it("visibleCheckpointIndex is set only in ACTIVE and UNCERTAIN", () => {
    expect(visibleCheckpointIndex(st("ACTIVE", 1, 3))).toBe(1);
    expect(visibleCheckpointIndex(st("UNCERTAIN", 2, 3))).toBe(2);
    expect(visibleCheckpointIndex(st("IDLE", 0, 3))).toBeNull();
    expect(visibleCheckpointIndex(st("COMPLETE", 2, 3))).toBeNull();
  });
  it("confirmedCount tracks progress", () => {
    expect(confirmedCount(st("ACTIVE", 2, 4))).toBe(2);
    expect(confirmedCount(st("CHECKPOINT_CONFIRMED", 2, 4))).toBe(3);
    expect(confirmedCount(st("COMPLETE", 3, 4))).toBe(4);
  });
  it("getRecoveryText returns author text or the fixed fallback only", () => {
    expect(getRecoveryText({ recoveryInstructions: "Ask at the kiosk" })).toBe("Ask at the kiosk");
    expect(getRecoveryText({})).toBe(RECOVERY_FALLBACK_MESSAGE);
    expect(getRecoveryText({ recoveryInstructions: "   " })).toBe(RECOVERY_FALLBACK_MESSAGE);
  });
});

// Property 16: Journey checkpoint advancement
// **Validates: Requirements 9.3, 10.3**
describe("Property 16: Journey checkpoint advancement", () => {
  const scenario = fc
    .integer({ min: 2, max: 50 })
    .chain((n) => fc.tuple(fc.constant(n), fc.integer({ min: 0, max: n - 1 })))
    .chain(([n, i]) =>
      fc.tuple(fc.constant(n), fc.constant(i), fc.constantFrom("ACTIVE", "UNCERTAIN") as fc.Arbitrary<
        "ACTIVE" | "UNCERTAIN"
      >),
    );

  it("confirming at index i then advancing moves to i+1, or COMPLETE at the final index", () => {
    fc.assert(
      fc.property(scenario, ([n, i, from]) => {
        const confirmed = transition(st(from, i, n), { type: "CONFIRM" });
        expect(confirmed.status).toBe("CHECKPOINT_CONFIRMED");
        expect(confirmed.currentCheckpointIndex).toBe(i);

        const next = transition(confirmed, { type: "ADVANCE" });
        if (i < n - 1) {
          expect(next.status).toBe("ACTIVE");
          expect(next.currentCheckpointIndex).toBe(i + 1);
        } else {
          expect(next.status).toBe("COMPLETE");
        }
      }),
      { numRuns: 200 },
    );
  });

  it("a full journey visits every index in order and completes", () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 50 }), (n) => {
        let s = transition(createInitialState(n), { type: "START" });
        for (let i = 0; i < n; i++) {
          expect(s.status).toBe("ACTIVE");
          expect(s.currentCheckpointIndex).toBe(i);
          s = transition(transition(s, { type: "CONFIRM" }), { type: "ADVANCE" });
        }
        expect(s.status).toBe("COMPLETE");
      }),
      { numRuns: 100 },
    );
  });
});
