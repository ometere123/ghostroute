import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { buildPreviewSteps } from "./preview";
import {
  addCheckpoint,
  moveCheckpointDown,
  moveCheckpointUp,
  removeCheckpoint,
  updateCheckpoint,
} from "./checkpointEditor";
import type { Checkpoint } from "../types/index";

const text = fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim().length > 0);

const cueArb = fc.record({ id: fc.uuid(), description: text });
const checkpointArb: fc.Arbitrary<Checkpoint> = fc.oneof(
  fc.record({
    id: fc.uuid(),
    instruction: text,
    landmarkCues: fc.array(cueArb, { minLength: 1, maxLength: 4 }),
  }),
  fc.record({
    id: fc.uuid(),
    instruction: text,
    landmarkCues: fc.array(cueArb, { minLength: 1, maxLength: 4 }),
    recoveryInstructions: fc.string({ maxLength: 40 }),
  }),
);
const listArb = fc.array(checkpointArb, { minLength: 2, maxLength: 12 });

type Op =
  | { kind: "add"; cp: Checkpoint; at: number }
  | { kind: "remove"; i: number }
  | { kind: "up"; i: number }
  | { kind: "down"; i: number }
  | { kind: "update"; i: number; instruction: string; recovery: string | undefined };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant("add" as const), cp: checkpointArb, at: fc.nat(15) }),
  fc.record({ kind: fc.constant("remove" as const), i: fc.nat(15) }),
  fc.record({ kind: fc.constant("up" as const), i: fc.nat(15) }),
  fc.record({ kind: fc.constant("down" as const), i: fc.nat(15) }),
  fc.record({
    kind: fc.constant("update" as const),
    i: fc.nat(15),
    instruction: text,
    recovery: fc.option(fc.string({ maxLength: 40 }), { nil: undefined }),
  }),
);

function apply(list: Checkpoint[], op: Op): Checkpoint[] {
  const r =
    op.kind === "add"
      ? addCheckpoint(list, op.cp, op.at)
      : op.kind === "remove"
        ? removeCheckpoint(list, op.i)
        : op.kind === "up"
          ? moveCheckpointUp(list, op.i)
          : op.kind === "down"
            ? moveCheckpointDown(list, op.i)
            : updateCheckpoint(list, op.i, {
                instruction: op.instruction,
                recoveryInstructions: op.recovery,
              });
  return r.checkpoints;
}

function expectFaithful(list: Checkpoint[]): void {
  const steps = buildPreviewSteps(list);
  expect(steps).toHaveLength(list.length);
  steps.forEach((s, i) => {
    const cp = list[i]!;
    expect(s.index).toBe(i);
    expect(s.id).toBe(cp.id);
    expect(s.instruction).toBe(cp.instruction);
    expect(s.landmarkCues).toEqual(cp.landmarkCues);
    expect(s.recoveryInstructions).toBe(cp.recoveryInstructions);
    expect("recoveryInstructions" in s).toBe(cp.recoveryInstructions !== undefined);
  });
}

describe("buildPreviewSteps", () => {
  it("returns steps in order with contents unmodified", () => {
    const list: Checkpoint[] = [
      { id: "a", instruction: "Turn left", landmarkCues: [{ id: "c1", description: "Blue gate" }] },
      {
        id: "b",
        instruction: "Go on",
        landmarkCues: [{ id: "c2", description: "Kiosk" }],
        recoveryInstructions: "Ask at the kiosk",
      },
    ];
    expect(buildPreviewSteps(list)).toEqual([
      { index: 0, id: "a", instruction: "Turn left", landmarkCues: [{ id: "c1", description: "Blue gate" }] },
      {
        index: 1,
        id: "b",
        instruction: "Go on",
        landmarkCues: [{ id: "c2", description: "Kiosk" }],
        recoveryInstructions: "Ask at the kiosk",
      },
    ]);
  });

  it("does not inject fallback text when recovery is absent", () => {
    const [s] = buildPreviewSteps([
      { id: "a", instruction: "x", landmarkCues: [{ id: "c", description: "y" }] },
    ]);
    expect(s).not.toHaveProperty("recoveryInstructions");
  });

  // Property 9: Preview checkpoint ordering
  // **Validates: Requirements 4.6**
  it("Property 9: preview follows array order with identical contents", () => {
    fc.assert(
      fc.property(listArb, (list) => {
        expectFaithful(list);
      }),
      { numRuns: 100 },
    );
  });

  // Property 9: Preview checkpoint ordering (after arbitrary editor operations)
  // **Validates: Requirements 4.6**
  it("Property 9: ordering and contents hold after arbitrary editor operations", () => {
    fc.assert(
      fc.property(listArb, fc.array(opArb, { maxLength: 20 }), (initial, ops) => {
        let list = initial;
        for (const op of ops) list = apply(list, op);
        expectFaithful(list);
      }),
      { numRuns: 100 },
    );
  });
});
