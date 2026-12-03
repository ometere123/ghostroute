import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateGraph } from "./index";
import type { Checkpoint } from "../types/index";

const uuid = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const cp = (n: number, over: Partial<Checkpoint> = {}): Checkpoint => ({
  id: uuid(n),
  instruction: `Walk to stop ${n}`,
  landmarkCues: [{ id: uuid(1000 + n), description: `Synthetic landmark ${n}` }],
  ...over,
});

const chain = (len: number): Checkpoint[] => Array.from({ length: len }, (_, i) => cp(i + 1));
const codes = (cps: Checkpoint[]): string[] => validateGraph(cps).errors.map((e) => e.code);

describe("validateGraph (unit)", () => {
  it("accepts exactly 2 checkpoints", () => {
    expect(validateGraph(chain(2))).toEqual({ valid: true, errors: [] });
  });

  it("rejects empty and single-checkpoint routes", () => {
    expect(codes([])).toContain("TOO_FEW_CHECKPOINTS");
    expect(codes(chain(1))).toContain("TOO_FEW_CHECKPOINTS");
  });

  it("rejects empty and whitespace-only instructions with the checkpoint index", () => {
    const cps = chain(3);
    cps[1] = cp(2, { instruction: "   " });
    const r = validateGraph(cps);
    expect(r.valid).toBe(false);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ code: "EMPTY_INSTRUCTION", checkpointIndex: 1, checkpointId: uuid(2) });
    expect(r.errors[0]!.message).toContain("Checkpoint 2");
  });

  it("rejects a checkpoint with no landmark cue", () => {
    const cps = chain(3);
    cps[2] = cp(3, { landmarkCues: [] });
    expect(validateGraph(cps).errors).toMatchObject([{ code: "NO_LANDMARK_CUE", checkpointIndex: 2 }]);
  });

  it("rejects a blank (whitespace-only) landmark cue with checkpoint and cue index", () => {
    const cps = chain(3);
    cps[1] = cp(2, {
      landmarkCues: [
        { id: uuid(2001), description: "blue gate" },
        { id: uuid(2002), description: " \t " },
      ],
    });
    const r = validateGraph(cps);
    expect(r.valid).toBe(false);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ code: "EMPTY_LANDMARK_CUE", checkpointIndex: 1, checkpointId: uuid(2), cueIndex: 1 });
    expect(r.errors[0]!.message).toContain("Checkpoint 2");
  });

  it("detects a cycle when an earlier id reappears", () => {
    const cps = [cp(1), cp(2), cp(3), cp(2)];
    const r = validateGraph(cps);
    expect(r.valid).toBe(false);
    const cycle = r.errors.find((e) => e.code === "CYCLE")!;
    expect(cycle.checkpointIds).toEqual([uuid(2), uuid(3)]);
    expect(codes(cps)).toContain("DUPLICATE_ID");
  });

  it("detects a self loop", () => {
    expect(codes([cp(1), cp(1)])).toContain("CYCLE");
  });

  it("reports each independent problem separately, ordered by checkpoint", () => {
    const cps = chain(3);
    cps[0] = cp(1, { instruction: "" });
    cps[2] = cp(3, { landmarkCues: [] });
    const r = validateGraph(cps);
    expect(r.errors.map((e) => [e.code, e.checkpointIndex])).toEqual([
      ["EMPTY_INSTRUCTION", 0],
      ["NO_LANDMARK_CUE", 2],
    ]);
  });
});

// Generators stay inside the valid input space: unique UUIDs, non-empty text, N >= 2.
const idsArb = (min: number, max: number) =>
  fc.uniqueArray(fc.uuid(), { minLength: min, maxLength: max });
const textArb = fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim().length > 0);
const cueArb = fc.record({ id: fc.uuid(), description: textArb });
const checkpointsFrom = (ids: string[]) =>
  fc.tuple(
    ...ids.map((id) =>
      fc.record({
        id: fc.constant(id),
        instruction: textArb,
        landmarkCues: fc.array(cueArb, { minLength: 1, maxLength: 3 }),
      }),
    ),
  );
const validRouteArb = idsArb(2, 12).chain((ids) => checkpointsFrom(ids));

describe("validateGraph (properties)", () => {
  // Graph validator invariants for Requirements 4.3, 5.1
  it("accepts every valid linear route with N >= 2 checkpoints", () => {
    fc.assert(
      fc.property(validRouteArb, (cps) => {
        const r = validateGraph(cps);
        expect(r.errors).toEqual([]);
        expect(r.valid).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("rejects any route with fewer than 2 checkpoints", () => {
    fc.assert(
      fc.property(validRouteArb, fc.integer({ min: 0, max: 1 }), (cps, keep) => {
        const r = validateGraph(cps.slice(0, keep));
        expect(r.valid).toBe(false);
        expect(r.errors.map((e) => e.code)).toContain("TOO_FEW_CHECKPOINTS");
      }),
      { numRuns: 100 },
    );
  });

  it("rejects any route where a later checkpoint repeats an earlier id (cycle)", () => {
    fc.assert(
      fc.property(
        validRouteArb,
        fc.nat(),
        fc.nat(),
        (cps, a, b) => {
          const from = a % cps.length;
          const loop = [...cps, { ...cps[b % cps.length]!, id: cps[from]!.id }];
          const r = validateGraph(loop);
          expect(r.valid).toBe(false);
          expect(r.errors.map((e) => e.code)).toContain("CYCLE");
        },
      ),
      { numRuns: 100 },
    );
  });

  it("rejects a route with a blank instruction or no cue, naming that checkpoint", () => {
    fc.assert(
      fc.property(
        validRouteArb,
        fc.nat(),
        fc.boolean(),
        fc.constantFrom("", " ", "\t\n  "),
        (cps, at, breakCue, blank) => {
          const i = at % cps.length;
          const bad = cps.map((c, j) =>
            j !== i ? c : breakCue ? { ...c, landmarkCues: [] } : { ...c, instruction: blank },
          );
          const r = validateGraph(bad);
          expect(r.valid).toBe(false);
          const e = r.errors.find((x) => x.checkpointIndex === i)!;
          expect(e.code).toBe(breakCue ? "NO_LANDMARK_CUE" : "EMPTY_INSTRUCTION");
          expect(e.checkpointId).toBe(cps[i]!.id);
        },
      ),
      { numRuns: 100 },
    );
  });
});
