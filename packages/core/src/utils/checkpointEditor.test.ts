import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  addCheckpoint,
  moveCheckpointDown,
  moveCheckpointUp,
  removeCheckpoint,
  updateCheckpoint,
} from "./checkpointEditor";
import type { Checkpoint } from "../types/index";

const checkpointArb: fc.Arbitrary<Checkpoint> = fc.record({
  id: fc.uuid(),
  instruction: fc.string({ minLength: 1, maxLength: 50 }),
  landmarkCues: fc.array(
    fc.record({ id: fc.uuid(), description: fc.string({ minLength: 1, maxLength: 30 }) }),
    { minLength: 1, maxLength: 3 },
  ),
});

const listArb = (min: number, max: number) => fc.array(checkpointArb, { minLength: min, maxLength: max });

const cp = (n: number): Checkpoint => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  instruction: `step ${n}`,
  landmarkCues: [{ id: `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`, description: `cue ${n}` }],
});

describe("checkpointEditor properties", () => {
  // Property 7: Checkpoint count invariant on add and remove
  // **Validates: Requirements 4.1, 4.3**
  it("Property 7: add gives N+1 at index; remove gives N-1 when N>2; remove blocked at N=2", () => {
    fc.assert(
      fc.property(
        listArb(2, 12),
        checkpointArb,
        fc.nat(),
        fc.nat(),
        (list, extra, a, r) => {
          const n = list.length;
          const at = a % (n + 1);
          const added = addCheckpoint(list, extra, at);
          expect(added.ok).toBe(true);
          expect(added.checkpoints).toHaveLength(n + 1);
          expect(added.checkpoints[at]).toEqual(extra);

          const idx = r % n;
          const removed = removeCheckpoint(list, idx);
          if (n > 2) {
            expect(removed.ok).toBe(true);
            expect(removed.checkpoints).toHaveLength(n - 1);
            expect(removed.checkpoints.some((c) => c === list[idx])).toBe(false);
          } else {
            expect(removed.ok).toBe(false);
            expect(removed.checkpoints).toEqual(list);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe("checkpointEditor unit tests", () => {
  const two = [cp(1), cp(2)];
  const three = [cp(1), cp(2), cp(3)];

  it("blocks remove at exactly 2 checkpoints", () => {
    const r = removeCheckpoint(two, 0);
    expect(r).toMatchObject({ ok: false, error: "MIN_CHECKPOINTS" });
    expect(r.checkpoints).toEqual(two);
  });

  it("removes at N=3 leaving 2", () => {
    const r = removeCheckpoint(three, 1);
    expect(r.ok).toBe(true);
    expect(r.checkpoints.map((c) => c.instruction)).toEqual(["step 1", "step 3"]);
  });

  it("adds at start, middle and end; does not mutate input", () => {
    const snapshot = [...two];
    expect(addCheckpoint(two, cp(9), 0).checkpoints[0]).toEqual(cp(9));
    expect(addCheckpoint(two, cp(9), 1).checkpoints[1]).toEqual(cp(9));
    expect(addCheckpoint(two, cp(9)).checkpoints[2]).toEqual(cp(9));
    expect(two).toEqual(snapshot);
  });

  it("rejects out-of-range indices", () => {
    expect(addCheckpoint(two, cp(9), 3)).toMatchObject({ ok: false, error: "INDEX_OUT_OF_RANGE" });
    expect(addCheckpoint(two, cp(9), -1)).toMatchObject({ ok: false, error: "INDEX_OUT_OF_RANGE" });
    expect(removeCheckpoint(three, 3)).toMatchObject({ ok: false, error: "INDEX_OUT_OF_RANGE" });
  });

  it("blocks add at the 100 checkpoint cap", () => {
    const full = Array.from({ length: 100 }, (_, i) => cp(i));
    expect(addCheckpoint(full, cp(200))).toMatchObject({ ok: false, error: "MAX_CHECKPOINTS" });
  });

  it("moves up/down and errors at boundaries", () => {
    expect(moveCheckpointUp(three, 0)).toMatchObject({ ok: false, error: "AT_BOUNDARY" });
    expect(moveCheckpointDown(three, 2)).toMatchObject({ ok: false, error: "AT_BOUNDARY" });
    expect(moveCheckpointDown(three, 0).checkpoints.map((c) => c.instruction)).toEqual([
      "step 2",
      "step 1",
      "step 3",
    ]);
    expect(moveCheckpointUp(three, 2).checkpoints.map((c) => c.instruction)).toEqual([
      "step 1",
      "step 3",
      "step 2",
    ]);
  });

  it("updates a checkpoint without changing its id or other entries", () => {
    const r = updateCheckpoint(three, 1, { instruction: "new" });
    expect(r.ok).toBe(true);
    expect(r.checkpoints[1]).toMatchObject({ id: three[1]!.id, instruction: "new" });
    expect(r.checkpoints[0]).toBe(three[0]);
    expect(updateCheckpoint(three, 5, { instruction: "x" })).toMatchObject({ ok: false });
  });
});
