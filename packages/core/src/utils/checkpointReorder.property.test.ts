import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { moveCheckpointDown, moveCheckpointUp } from "./checkpointEditor";
import type { Checkpoint } from "../types/index";

const checkpointArb: fc.Arbitrary<Checkpoint> = fc.record({
  id: fc.uuid(),
  instruction: fc.string({ minLength: 1, maxLength: 50 }),
  landmarkCues: fc.array(
    fc.record({ id: fc.uuid(), description: fc.string({ minLength: 1, maxLength: 30 }) }),
    { minLength: 1, maxLength: 3 },
  ),
});

// N >= 2 checkpoints, plus an index i in [0, N-2].
const listAndIndexArb = fc
  .array(checkpointArb, { minLength: 2, maxLength: 15 })
  .chain((list) => fc.tuple(fc.constant(list), fc.integer({ min: 0, max: list.length - 2 })));

describe("checkpoint reorder", () => {
  // Property 8: Checkpoint reorder round-trip
  // **Validates: Requirements 4.2**
  it("Property 8: move down then up (and up then down) restores the original order and contents", () => {
    fc.assert(
      fc.property(listAndIndexArb, ([list, i]) => {
        const snapshot = structuredClone(list);

        const down = moveCheckpointDown(list, i);
        expect(down.ok).toBe(true);
        if (!down.ok) return;
        expect(down.checkpoints[i + 1]).toEqual(snapshot[i]);
        expect(down.checkpoints[i]).toEqual(snapshot[i + 1]);
        const back = moveCheckpointUp(down.checkpoints, i + 1);
        expect(back.ok).toBe(true);
        if (!back.ok) return;
        expect(back.checkpoints).toEqual(snapshot);

        const up = moveCheckpointUp(list, i + 1);
        expect(up.ok).toBe(true);
        if (!up.ok) return;
        const back2 = moveCheckpointDown(up.checkpoints, i);
        expect(back2.ok).toBe(true);
        if (!back2.ok) return;
        expect(back2.checkpoints).toEqual(snapshot);

        // Input never mutated.
        expect(list).toEqual(snapshot);
      }),
      { numRuns: 100 },
    );
  });

  // Property 8: Checkpoint reorder round-trip (boundary moves)
  // **Validates: Requirements 4.2**
  it("Property 8: boundary moves return an error and leave the list unchanged", () => {
    fc.assert(
      fc.property(fc.array(checkpointArb, { minLength: 2, maxLength: 15 }), (list) => {
        const snapshot = structuredClone(list);

        const up = moveCheckpointUp(list, 0);
        expect(up.ok).toBe(false);
        expect(up.checkpoints).toEqual(snapshot);

        const down = moveCheckpointDown(list, list.length - 1);
        expect(down.ok).toBe(false);
        expect(down.checkpoints).toEqual(snapshot);

        expect(list).toEqual(snapshot);
      }),
      { numRuns: 100 },
    );
  });
});
